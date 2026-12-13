use std::collections::HashMap;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::actions;
use crate::ai::PrivacyMode;
use crate::atomic::write_json;
use crate::error::{DesktopError, DesktopResult};
use crate::jobs::{dependencies_failed, dependencies_satisfied, Job, JobState};
use crate::project::{new_id, now_iso, Project, VersionEntry};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContextSnapshot {
    pub project_id: String,
    pub owner_id: String,
    pub privacy_mode: PrivacyMode,
    pub media_ids: Vec<String>,
    pub moment_count: usize,
}

pub fn capture_context(project: &Project) -> ContextSnapshot {
    ContextSnapshot {
        project_id: project.project_id.clone(),
        owner_id: project.owner_id.clone(),
        privacy_mode: project.tippy_context.privacy_mode,
        media_ids: project
            .media
            .iter()
            .map(|media| media.media_id.clone())
            .collect(),
        moment_count: project.moments.len(),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskNode {
    pub key: String,
    pub action_id: String,
    pub agent: String,
    pub depends_on: Vec<String>,
    pub subject_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlanError {
    NotConnected,
}

/// Soft complexity gate for *automatic* discovery only. Not an eligibility ban —
/// creators can still resume manually after Tippy Guard admits the work.
pub const AUTO_DISCOVERY_MAX_DURATION_MS: u64 = 30 * 60 * 1000;

/// Milestone 1 default: metadata + thumbnail only. No AI / discovery enqueue.
pub fn plan_import_media_only() -> Vec<TaskNode> {
    vec![
        node("probe", "probe_media", "media_analyst", vec![]),
        node("thumb", "create_thumbnail", "media_analyst", vec!["probe"]),
    ]
}

/// Explicit analysis plan (Scout). Never auto-started by media-only import.
pub fn plan_import() -> Vec<TaskNode> {
    vec![
        node("probe", "probe_media", "media_analyst", vec![]),
        node("thumb", "create_thumbnail", "media_analyst", vec!["probe"]),
        node("audio", "extract_audio", "media_analyst", vec!["probe"]),
        node("silence", "detect_silence", "media_analyst", vec!["audio"]),
        node("scenes", "detect_scenes", "media_analyst", vec!["probe"]),
        node(
            "transcript",
            "transcribe_media",
            "transcript_agent",
            vec!["audio"],
        ),
        node(
            "moments",
            "scout_moments",
            "moment_scout",
            vec!["transcript", "scenes", "silence"],
        ),
    ]
}

/// Explicit canonical analysis. Probe+thumb may already exist from media-only import.
pub fn plan_import_canonical() -> Vec<TaskNode> {
    vec![
        node("probe", "probe_media", "media_analyst", vec![]),
        node("thumb", "create_thumbnail", "media_analyst", vec!["probe"]),
        node(
            "canonical",
            "canonical_vod_job",
            "vod_intelligence",
            vec!["probe"],
        ),
    ]
}

/// Bounded preview window (not full-length proxy). Default window length is applied in the job handler.
/// On-demand bounded preview length. Kept short so stream-copy prepares stay
/// in the low-second range (DF-87); was 120_000 when every window re-encoded.
pub const PREVIEW_WINDOW_MS: u64 = 30_000;

pub fn plan_preview_window_on_demand() -> Vec<TaskNode> {
    plan_preview_window_on_demand_at(0)
}

/// On-demand bounded preview; `subject_id` carries the aligned window start (ms).
pub fn plan_preview_window_on_demand_at(start_ms: u64) -> Vec<TaskNode> {
    vec![TaskNode {
        key: "preview_window".into(),
        action_id: "create_preview_window".into(),
        agent: "media_analyst".into(),
        depends_on: Vec::new(),
        subject_id: crate::preview_window_cache::subject_id_for_start(start_ms),
    }]
}

pub fn plan_has_scout(plan: &[TaskNode]) -> bool {
    plan.iter().any(|node| node.action_id == "scout_moments")
}

pub fn plan_has_canonical(plan: &[TaskNode]) -> bool {
    plan.iter()
        .any(|node| node.action_id == "canonical_vod_job")
}

/// On-demand full/compatible proxy — never part of default import for multi-hour VODs.
pub fn plan_proxy_on_demand() -> Vec<TaskNode> {
    vec![node(
        "proxy",
        "create_proxy",
        "media_analyst",
        vec![],
    )]
}

pub fn import_includes_full_proxy(plan: &[TaskNode]) -> bool {
    plan.iter().any(|node| node.action_id == "create_proxy")
}

pub fn is_intensive_discovery(action_id: &str) -> bool {
    matches!(
        action_id,
        "create_proxy"
            | "create_preview_window"
            | "extract_audio"
            | "detect_silence"
            | "detect_scenes"
            | "transcribe_media"
            | "scout_moments"
            | "canonical_vod_job"
            | "create_short"
            | "create_export"
            | "package_content"
    )
}

#[allow(dead_code)]
pub fn is_media_foundation_job(action_id: &str) -> bool {
    matches!(
        action_id,
        "probe_media" | "create_thumbnail" | "create_preview_window" | "create_proxy"
    )
}

/// Pause full-file discovery until Tippy Guard admits it (after probe + resource check).
pub fn pause_discovery_pending_admission(project: &mut Project) -> bool {
    let mut changed = false;
    for job in &mut project.jobs {
        if !is_intensive_discovery(&job.job_type) {
            continue;
        }
        if job.state.is_terminal() || job.state == JobState::Paused {
            continue;
        }
        job.state = JobState::Paused;
        job.error = None;
        job.message =
            "Tippy Guard is holding full-file discovery until a resource check passes after probe. Resume manually when the PC is ready."
                .into();
        changed = true;
    }
    changed
}

/// Pause every non-terminal import job (including probe) when commit headroom is insufficient.
pub fn pause_all_jobs_for_commit_headroom(project: &mut Project, reason: &str) -> bool {
    let mut changed = false;
    for job in &mut project.jobs {
        if job.state.is_terminal() || job.state == JobState::Paused {
            continue;
        }
        job.state = JobState::Paused;
        job.error = None;
        job.message = reason.to_string();
        changed = true;
    }
    changed
}

/// Decide whether automatic discovery may start. Duration is a complexity signal;
/// memory headroom and Guard state are the real gates. File size alone never bans.
pub fn admit_discovery_after_probe(
    project: &mut Project,
    duration_ms: u64,
    memory_percent: Option<f64>,
    guard_blocked: bool,
    profile: &str,
) -> bool {
    if guard_blocked {
        for job in &mut project.jobs {
            if is_intensive_discovery(&job.job_type) && !job.state.is_terminal() {
                job.state = JobState::Paused;
                job.message =
                    "Tippy Guard blocked intensive discovery (emergency or crash recovery). Resume manually."
                        .into();
            }
        }
        return false;
    }
    let memory_critical = memory_percent.map(|value| value >= 92.0).unwrap_or(false);
    let memory_elevated = memory_percent.map(|value| value >= 85.0).unwrap_or(false);
    let long_form = duration_ms > AUTO_DISCOVERY_MAX_DURATION_MS;
    let conservative = matches!(
        profile,
        "lightweight" | "streaming_safe" | "streaming-safe" | "automatic"
    );
    // Short clips may auto-start when memory is not critical. Long-form never
    // auto-starts under conservative profiles — creator resumes after Guard admits.
    let defer = memory_critical || (long_form && (conservative || memory_elevated || memory_percent.is_none()));
    if defer {
        let reason = if memory_critical {
            format!(
                "Tippy Guard deferred full-file discovery — memory at {:.0}%. Resume manually when headroom recovers.",
                memory_percent.unwrap_or(0.0)
            )
        } else {
            format!(
                "Tippy Guard deferred automatic full-file discovery for a {:.0}-minute recording. Probe/thumbnail stay available; resume discovery manually when ready.",
                duration_ms as f64 / 60_000.0
            )
        };
        for job in &mut project.jobs {
            if is_intensive_discovery(&job.job_type) && !job.state.is_terminal() {
                job.state = JobState::Paused;
                job.message = reason.clone();
            }
        }
        return false;
    }
    let mut released = false;
    for job in &mut project.jobs {
        if !is_intensive_discovery(&job.job_type) || job.state.is_terminal() {
            continue;
        }
        if job.state == JobState::Paused
            && (job.message.contains("Tippy Guard") || job.message.contains("resource check"))
        {
            job.state = if job.dependencies.is_empty() {
                JobState::Ready
            } else {
                JobState::WaitingForDependency
            };
            job.message = String::new();
            released = true;
        }
    }
    released
}

pub fn plan_export() -> Vec<TaskNode> {
    vec![node("export", "create_export", "media_analyst", vec![])]
}

pub fn plan_shorts(moment_ids: &[String]) -> Vec<TaskNode> {
    let mut nodes: Vec<TaskNode> = moment_ids
        .iter()
        .enumerate()
        .map(|(index, moment_id)| TaskNode {
            key: format!("short-{index}"),
            action_id: "create_short".into(),
            agent: "clip_editor".into(),
            depends_on: Vec::new(),
            subject_id: moment_id.clone(),
        })
        .collect();
    if nodes.is_empty() {
        return nodes;
    }
    let short_keys: Vec<String> = nodes.iter().map(|node| node.key.clone()).collect();
    nodes.push(TaskNode {
        key: "package".into(),
        action_id: "package_content".into(),
        agent: "packaging_agent".into(),
        depends_on: short_keys,
        subject_id: String::new(),
    });
    nodes.push(TaskNode {
        key: "qa".into(),
        action_id: "qa_content".into(),
        agent: "qa_agent".into(),
        depends_on: vec!["package".into()],
        subject_id: String::new(),
    });
    nodes
}

pub fn plan_short_followup(action_id: &str, sequence_id: &str) -> Vec<TaskNode> {
    vec![TaskNode {
        key: action_id.into(),
        action_id: action_id.into(),
        agent: "clip_editor".into(),
        depends_on: Vec::new(),
        subject_id: sequence_id.into(),
    }]
}

pub fn parallel_limit() -> usize {
    if let Ok(raw) = std::env::var("TIPPY_PARALLEL_LIMIT") {
        if let Ok(parsed) = raw.trim().parse::<usize>() {
            return parsed.clamp(1, 2);
        }
    }
    let profile = std::env::var("TIPPY_RESOURCE_PROFILE")
        .unwrap_or_default()
        .to_ascii_lowercase();
    let cap = match profile.as_str() {
        "lightweight" | "streaming_safe" | "streaming-safe" | "automatic" => 1,
        "high_performance" | "high-performance" => 2,
        _ => 2,
    };
    std::thread::available_parallelism()
        .map(|count| count.get())
        .unwrap_or(1)
        .clamp(1, cap)
}

pub fn runnable_batch(jobs: &[Job], limit: usize) -> Vec<usize> {
    let runnable: Vec<usize> = jobs
        .iter()
        .enumerate()
        .filter(|(_, job)| job.state.is_runnable() && dependencies_satisfied(jobs, job))
        .map(|(index, _)| index)
        .collect();
    let Some(first) = runnable.first().copied() else {
        return Vec::new();
    };
    if jobs[first].job_type != "create_short" {
        return vec![first];
    }
    let cap = limit.max(1);
    runnable
        .into_iter()
        .filter(|index| jobs[*index].job_type == "create_short")
        .take(cap)
        .collect()
}

pub fn plan_goal(_goal: &str) -> Result<Vec<TaskNode>, PlanError> {
    Err(PlanError::NotConnected)
}

fn node(key: &str, action_id: &str, agent: &str, depends_on: Vec<&str>) -> TaskNode {
    TaskNode {
        key: key.into(),
        action_id: action_id.into(),
        agent: agent.into(),
        depends_on: depends_on.into_iter().map(str::to_string).collect(),
        subject_id: String::new(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PermissionDecision {
    Allowed,
    NeedsApproval,
    Denied,
}

pub fn authorize(action_id: &str, privacy: PrivacyMode) -> (PermissionDecision, String) {
    let Some(action) = actions::find(action_id) else {
        return (
            PermissionDecision::Denied,
            format!("unknown action {action_id}"),
        );
    };
    if privacy == PrivacyMode::LocalFirst && !action.local_capable {
        return (
            PermissionDecision::Denied,
            "Local-only privacy mode refused a cloud action.".into(),
        );
    }
    if action.requires_approval {
        return (
            PermissionDecision::NeedsApproval,
            "This action waits for creator approval.".into(),
        );
    }
    (PermissionDecision::Allowed, String::new())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerDefinition {
    pub id: &'static str,
    pub role: &'static str,
    pub responsibility: &'static str,
}

pub const WORKERS: &[WorkerDefinition] = &[
    WorkerDefinition {
        id: "media_analyst",
        role: "Media Analyst",
        responsibility: "Metadata, proxies, audio levels, thumbnails",
    },
    WorkerDefinition {
        id: "transcript_agent",
        role: "Transcript Agent",
        responsibility: "Local speech-to-text, timestamps, and transcript search",
    },
    WorkerDefinition {
        id: "moment_scout",
        role: "Moment Scout",
        responsibility: "Local moment shortlist from the transcript, scenes, and silence",
    },
    WorkerDefinition {
        id: "clip_editor",
        role: "Clip Editor",
        responsibility: "Builds draft Shorts on this machine",
    },
    WorkerDefinition {
        id: "packaging_agent",
        role: "Packaging Agent",
        responsibility: "Writes a title and hook on this machine. Nothing is published.",
    },
    WorkerDefinition {
        id: "qa_agent",
        role: "QA Agent",
        responsibility: "Checks that a Short is vertical, captioned, and ready to review.",
    },
];

#[derive(Debug, Clone, Copy)]
pub struct ToolDefinition {
    pub id: &'static str,
    pub engine_method: &'static str,
    pub agent: &'static str,
}

pub fn tools() -> &'static [ToolDefinition] {
    &[
        ToolDefinition {
            id: "probe_media",
            engine_method: "probe",
            agent: "media_analyst",
        },
        ToolDefinition {
            id: "create_proxy",
            engine_method: "create_proxy",
            agent: "media_analyst",
        },
        ToolDefinition {
            id: "extract_audio",
            engine_method: "extract_audio",
            agent: "media_analyst",
        },
        ToolDefinition {
            id: "trim_clip",
            engine_method: "trim",
            agent: "clip_editor",
        },
        ToolDefinition {
            id: "render_sequence",
            engine_method: "render_sequence",
            agent: "clip_editor",
        },
        ToolDefinition {
            id: "create_thumbnail",
            engine_method: "create_thumbnail",
            agent: "media_analyst",
        },
        ToolDefinition {
            id: "create_export",
            engine_method: "export_video",
            agent: "media_analyst",
        },
        ToolDefinition {
            id: "detect_silence",
            engine_method: "detect_silence",
            agent: "media_analyst",
        },
        ToolDefinition {
            id: "detect_scenes",
            engine_method: "detect_scenes",
            agent: "media_analyst",
        },
        ToolDefinition {
            id: "transcribe_media",
            engine_method: "transcribe",
            agent: "transcript_agent",
        },
        ToolDefinition {
            id: "scout_moments",
            engine_method: "scout_moments",
            agent: "moment_scout",
        },
        ToolDefinition {
            id: "create_short",
            engine_method: "render_short",
            agent: "clip_editor",
        },
        ToolDefinition {
            id: "export_short",
            engine_method: "render_short",
            agent: "clip_editor",
        },
        ToolDefinition {
            id: "package_content",
            engine_method: "package_content",
            agent: "packaging_agent",
        },
        ToolDefinition {
            id: "qa_content",
            engine_method: "qa_content",
            agent: "qa_agent",
        },
    ]
}

pub fn record_version(project: &mut Project, label: &str) {
    project.tippy_context.versions.push(VersionEntry {
        version_id: new_id("ver"),
        label: label.into(),
        created_at: now_iso(),
    });
}

/// Close every non-terminal job so Tippy Activity never shows "working on your content"
/// after quit, crash, or force-kill relaunch (M1 production shutdown).
pub fn settle_interrupted(project: &mut Project) -> bool {
    let mut changed = false;
    for job in &mut project.jobs {
        if job.state.is_terminal() {
            continue;
        }
        job.state = JobState::Cancelled;
        job.error = None;
        job.completed_at = Some(now_iso());
        job.message = "Cancelled — Tippy closed.".into();
        changed = true;
    }
    changed
}

/// Cancel every non-terminal job across projects (clean quit / window close).
pub fn cancel_all_inflight_jobs(projects: &mut [Project]) -> usize {
    let mut count = 0;
    for project in projects.iter_mut() {
        if settle_interrupted(project) {
            count += 1;
            project.touch();
        }
    }
    count
}

fn job_message_forbids_import_restart(message: &str, error: &Option<String>) -> bool {
    let mut text = message.to_ascii_lowercase();
    if let Some(err) = error {
        text.push(' ');
        text.push_str(&err.to_ascii_lowercase());
    }
    text.contains("do not retry")
        || text.contains("forbidden oversized")
        || text.contains("too large to retry")
        || text.contains("too large to resume")
        || text.contains("will not reopen or process")
}

fn media_import_restart_forbidden(project: &Project, media_id: &str) -> bool {
    if project.jobs.iter().any(|job| {
        job.media_id == media_id && job_message_forbids_import_restart(&job.message, &job.error)
    }) {
        return true;
    }
    let Some(media) = project.media.iter().find(|item| item.media_id == media_id) else {
        return false;
    };
    let bytes = if media.source_bytes > 0 {
        media.source_bytes
    } else {
        std::fs::metadata(&media.original_path)
            .map(|meta| meta.len())
            .unwrap_or(0)
    };
    bytes >= crate::resources::HEAVY_MEDIA_BYTES
}

/// Re-queue benign cancelled/failed `probe_media` when metadata never landed.
/// Prevents a zero-duration assembly from looking like an empty playable timeline.
pub fn repair_cancelled_media_import(project: &mut Project) -> bool {
    let mut changed = false;
    let media_ids: Vec<String> = project.media.iter().map(|item| item.media_id.clone()).collect();
    for media_id in media_ids {
        let probe_missing = project
            .media
            .iter()
            .find(|item| item.media_id == media_id)
            .is_some_and(|media| media.probe.is_none());
        if !probe_missing || media_import_restart_forbidden(project, &media_id) {
            continue;
        }
        let probe_in_flight = project.jobs.iter().any(|job| {
            job.media_id == media_id
                && job.job_type == "probe_media"
                && !job.state.is_terminal()
        });
        if probe_in_flight {
            continue;
        }
        let Some(probe_index) = project.jobs.iter().rposition(|job| {
            job.media_id == media_id
                && job.job_type == "probe_media"
                && matches!(job.state, JobState::Cancelled | JobState::Failed)
                && !job_message_forbids_import_restart(&job.message, &job.error)
        }) else {
            continue;
        };
        if crate::team::mark_retried(&mut project.jobs[probe_index]) {
            changed = true;
        }
        for job in project.jobs.iter_mut() {
            if job.media_id != media_id || job.job_type != "create_thumbnail" {
                continue;
            }
            if !matches!(job.state, JobState::Cancelled | JobState::Failed) {
                continue;
            }
            if job_message_forbids_import_restart(&job.message, &job.error) {
                continue;
            }
            if crate::team::mark_retried(job) {
                changed = true;
            }
        }
    }
    if changed {
        refresh_dependency_states(&mut project.jobs);
        project.touch();
    }
    changed
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CostEntry {
    pub project_id: String,
    pub kind: String,
    pub amount: f64,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CostLedger {
    pub entries: Vec<CostEntry>,
}

pub struct CostMeter {
    path: std::path::PathBuf,
}

impl CostMeter {
    pub fn open(path: std::path::PathBuf) -> DesktopResult<Self> {
        if !path.exists() {
            write_json(&path, &CostLedger::default())?;
        }
        Ok(Self { path })
    }

    pub fn record(&self, entry: CostEntry) -> DesktopResult<()> {
        let mut ledger = self.load()?;
        ledger.entries.push(entry);
        write_json(&self.path, &ledger)?;
        Ok(())
    }

    pub fn total(&self, kind: &str) -> DesktopResult<f64> {
        let ledger = self.load()?;
        Ok(ledger
            .entries
            .iter()
            .filter(|entry| entry.kind == kind)
            .map(|entry| entry.amount)
            .sum())
    }

    fn load(&self) -> DesktopResult<CostLedger> {
        if !self.path.exists() {
            return Ok(CostLedger::default());
        }
        let bytes = fs::read(&self.path)?;
        serde_json::from_slice(&bytes)
            .map_err(|err| DesktopError::Message(format!("cost meter is invalid: {err}")))
    }
}

pub struct Orchestrator;

impl Orchestrator {
    pub fn enqueue(
        &self,
        project: &mut Project,
        media_id: &str,
        nodes: &[TaskNode],
    ) -> Vec<String> {
        let context = capture_context(project);
        let mut key_to_id: HashMap<String, String> = HashMap::new();
        for node in nodes {
            key_to_id.insert(node.key.clone(), new_id("job"));
        }
        let mut created = Vec::new();
        for node in nodes {
            let job_id = key_to_id[&node.key].clone();
            let dependencies: Vec<String> = node
                .depends_on
                .iter()
                .filter_map(|key| key_to_id.get(key).cloned())
                .collect();
            let (decision, reason) = authorize(&node.action_id, context.privacy_mode);
            let (state, error, message) = match decision {
                PermissionDecision::Allowed => {
                    let state = if dependencies.is_empty() {
                        JobState::Queued
                    } else {
                        JobState::WaitingForDependency
                    };
                    (state, None, String::new())
                }
                PermissionDecision::NeedsApproval => (JobState::WaitingForUser, None, reason),
                PermissionDecision::Denied => (JobState::Failed, Some(reason.clone()), reason),
            };
            project.jobs.push(Job {
                job_id: job_id.clone(),
                project_id: project.project_id.clone(),
                job_type: node.action_id.clone(),
                agent: node.agent.clone(),
                state,
                progress: 0.0,
                dependencies,
                created_at: now_iso(),
                started_at: None,
                completed_at: None,
                error,
                media_id: media_id.to_string(),
                message,
                subject_id: node.subject_id.clone(),
                explanation: crate::team::explanation_for(&node.action_id).into(),
            });
            created.push(job_id);
        }
        project.touch();
        let _ = context.owner_id;
        created
    }
}

pub fn refresh_dependency_states(jobs: &mut [Job]) -> bool {
    let snapshot = jobs.to_vec();
    let mut changed = false;
    for job in jobs.iter_mut() {
        if job.state != JobState::WaitingForDependency && !job.state.is_runnable() {
            continue;
        }
        if dependencies_failed(&snapshot, job) && !job.state.is_terminal() {
            job.state = JobState::Failed;
            job.error = Some("A required step failed.".into());
            job.completed_at = Some(now_iso());
            changed = true;
            continue;
        }
        if job.state == JobState::WaitingForDependency && dependencies_satisfied(&snapshot, job) {
            job.state = JobState::Ready;
            changed = true;
        }
    }
    changed
}

pub fn next_runnable(jobs: &[Job]) -> Option<usize> {
    jobs.iter()
        .position(|job| job.state.is_runnable() && dependencies_satisfied(jobs, job))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BusEvent {
    pub kind: String,
    pub project_id: String,
    pub job_id: Option<String>,
    pub state: Option<String>,
    pub progress: Option<f64>,
    pub message: String,
}

impl BusEvent {
    pub fn job(project_id: &str, job: &Job) -> Self {
        Self {
            kind: "job_updated".into(),
            project_id: project_id.into(),
            job_id: Some(job.job_id.clone()),
            state: Some(job.state.as_str().into()),
            progress: Some(job.progress),
            message: job.message.clone(),
        }
    }
}

pub fn event_is_small(event: &BusEvent) -> bool {
    serde_json::to_vec(event)
        .map(|bytes| bytes.len() < 800)
        .unwrap_or(false)
}

pub fn record_action(project: &mut Project, action: &str, payload: Value) {
    project.actions.push(crate::project::ActionRecord {
        action_id: new_id("act"),
        action: action.into(),
        project_id: project.project_id.clone(),
        created_at: now_iso(),
        payload,
        requires_approval: false,
    });
}

pub fn derived_dir(root: &Path, project_id: &str, media_id: &str) -> std::path::PathBuf {
    root.join("projects")
        .join(project_id)
        .join("derived")
        .join(media_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::PrivacyMode;
    use crate::project::Project;

    #[test]
    fn import_plan_runs_probe_before_derivatives() {
        let plan = plan_import();
        assert_eq!(plan[0].action_id, "probe_media");
        assert!(plan[1].depends_on.contains(&"probe".into()));
        let scout = plan
            .iter()
            .find(|node| node.action_id == "scout_moments")
            .unwrap();
        assert!(scout.depends_on.contains(&"transcript".into()));
        assert!(scout.depends_on.contains(&"scenes".into()));
        assert!(scout.depends_on.contains(&"silence".into()));
        assert!(plan_goal("make shorts").is_err());
        let (scouted, _) = authorize("scout_moments", PrivacyMode::LocalFirst);
        assert_eq!(scouted, PermissionDecision::Allowed);
    }

    #[test]
    fn canonical_import_excludes_scout_and_duplicate_asr() {
        let plan = plan_import_canonical();
        assert!(plan_has_canonical(&plan));
        assert!(!plan_has_scout(&plan));
        assert!(!plan
            .iter()
            .any(|node| node.action_id == "transcribe_media"));
        assert!(!plan.iter().any(|node| node.action_id == "extract_audio"));
        assert!(!import_includes_full_proxy(&plan));
        let scout = plan_import();
        assert!(plan_has_scout(&scout));
        assert!(!plan_has_canonical(&scout));
    }

    #[test]
    fn local_only_refuses_a_cloud_action() {
        let project = Project::create("Local", "owner_1");
        let (decision, _) = authorize("reframe_subject", project.tippy_context.privacy_mode);
        assert_eq!(decision, PermissionDecision::Denied);
        let (allowed, _) = authorize("create_proxy", PrivacyMode::LocalFirst);
        assert_eq!(allowed, PermissionDecision::Allowed);
        let (short, _) = authorize("create_short", PrivacyMode::LocalFirst);
        assert_eq!(short, PermissionDecision::Allowed);
    }

    #[test]
    fn short_jobs_batch_up_to_the_machine_cap() {
        fn queued(id: &str, job_type: &str) -> Job {
            Job {
                job_id: id.into(),
                project_id: "proj_1".into(),
                job_type: job_type.into(),
                agent: "clip_editor".into(),
                state: JobState::Queued,
                progress: 0.0,
                dependencies: Vec::new(),
                created_at: now_iso(),
                started_at: None,
                completed_at: None,
                error: None,
                media_id: "media_1".into(),
                message: String::new(),
                subject_id: id.into(),
                explanation: String::new(),
            }
        }
        let shorts: Vec<_> = (0..6)
            .map(|index| queued(&format!("s{index}"), "create_short"))
            .collect();
        assert_eq!(runnable_batch(&shorts, 4).len(), 4);
        assert_eq!(runnable_batch(&shorts, 2).len(), 2);
        let mut mixed = vec![queued("probe", "probe_media")];
        mixed.extend(shorts);
        assert_eq!(runnable_batch(&mixed, 4), vec![0]);
        assert!(parallel_limit() >= 1 && parallel_limit() <= 2);
        let plan = plan_shorts(&["moment_a".into(), "moment_b".into()]);
        assert_eq!(plan.len(), 4);
        assert!(plan[..2].iter().all(|node| node.depends_on.is_empty()));
        assert_eq!(plan[1].subject_id, "moment_b");
        assert_eq!(plan[2].action_id, "package_content");
        assert_eq!(plan[2].agent, "packaging_agent");
        assert_eq!(
            plan[2].depends_on,
            vec!["short-0".to_string(), "short-1".to_string()]
        );
        assert_eq!(plan[3].action_id, "qa_content");
        assert_eq!(plan[3].depends_on, vec!["package".to_string()]);
    }

    #[test]
    fn workers_are_data_records() {
        assert_eq!(WORKERS.len(), 6);
        assert!(tools()
            .iter()
            .any(|tool| tool.engine_method == "export_video"));
        let encoded = serde_json::to_string(&WORKERS[0]).unwrap();
        assert!(!encoded.contains("pid"));
    }

    #[test]
    fn default_import_excludes_full_proxy() {
        let plan = plan_import();
        assert!(!import_includes_full_proxy(&plan));
        assert!(plan.iter().any(|n| n.action_id == "probe_media"));
        assert!(plan.iter().any(|n| n.action_id == "extract_audio"));
        assert!(plan.iter().any(|n| n.action_id == "detect_scenes"));
        assert!(import_includes_full_proxy(&plan_proxy_on_demand()));
    }

    #[test]
    fn media_only_import_excludes_ai_and_proxy() {
        let plan = plan_import_media_only();
        assert_eq!(plan.len(), 2);
        assert!(plan.iter().any(|n| n.action_id == "probe_media"));
        assert!(plan.iter().any(|n| n.action_id == "create_thumbnail"));
        assert!(!plan_has_scout(&plan));
        assert!(!plan_has_canonical(&plan));
        assert!(!import_includes_full_proxy(&plan));
        assert!(!plan.iter().any(|n| n.action_id == "extract_audio"));
        assert!(!plan.iter().any(|n| n.action_id == "create_preview_window"));
        assert!(plan_preview_window_on_demand()
            .iter()
            .any(|n| n.action_id == "create_preview_window"));
    }

    #[test]
    fn desktop_engine_action_contract_registers_preview_window() {
        // ED-027: plan_preview_window_on_demand must authorize; missing registry →
        // "unknown action create_preview_window" and dead bounded preview (ED-001).
        for plan in [
            plan_import_media_only(),
            plan_preview_window_on_demand(),
            plan_proxy_on_demand(),
        ] {
            for node in plan {
                let (decision, reason) = authorize(&node.action_id, PrivacyMode::LocalFirst);
                assert!(
                    matches!(decision, PermissionDecision::Allowed | PermissionDecision::NeedsApproval),
                    "action {} denied: {reason}",
                    node.action_id
                );
                assert!(
                    !reason.contains("unknown action"),
                    "action {} missing from actions registry",
                    node.action_id
                );
            }
        }
        let (decision, reason) = authorize("create_preview_window", PrivacyMode::LocalFirst);
        assert_eq!(decision, PermissionDecision::Allowed);
        assert!(reason.is_empty());
    }

    #[test]
    fn enqueue_preview_window_does_not_fail_unknown_action() {
        let mut project = Project::create("Preview", "owner_1");
        Orchestrator.enqueue(
            &mut project,
            "media_1",
            &plan_preview_window_on_demand(),
        );
        let job = project
            .jobs
            .iter()
            .find(|job| job.job_type == "create_preview_window")
            .expect("preview window job");
        assert_ne!(job.state, JobState::Failed);
        assert!(job.error.as_deref().unwrap_or("").is_empty());
        assert_eq!(job.state, JobState::Queued);
        assert_eq!(job.subject_id, "0");
    }

    #[test]
    fn enqueue_preview_window_at_carries_start_subject() {
        let mut project = Project::create("Preview", "owner_1");
        Orchestrator.enqueue(
            &mut project,
            "media_1",
            &plan_preview_window_on_demand_at(180_476),
        );
        let job = project
            .jobs
            .iter()
            .find(|job| job.job_type == "create_preview_window")
            .expect("preview window job");
        assert_eq!(job.subject_id, "180476");
        assert_eq!(job.state, JobState::Queued);
    }

    #[test]
    fn commit_headroom_pauses_probe_too() {
        let mut project = Project::create("Huge", "owner_1");
        Orchestrator.enqueue(&mut project, "media_1", &plan_import());
        assert!(pause_all_jobs_for_commit_headroom(
            &mut project,
            "Tippy Guard deferred media work — need commit headroom",
        ));
        assert!(project.jobs.iter().all(|job| job.state == JobState::Paused));
        assert!(project
            .jobs
            .iter()
            .any(|job| job.job_type == "probe_media" && job.message.contains("commit headroom")));
    }

    #[test]
    fn long_form_stays_paused_until_manual_resume() {
        let mut project = Project::create("Long", "owner_1");
        Orchestrator.enqueue(&mut project, "media_1", &plan_import());
        assert!(pause_discovery_pending_admission(&mut project));
        assert!(!admit_discovery_after_probe(
            &mut project,
            AUTO_DISCOVERY_MAX_DURATION_MS + 1,
            Some(40.0),
            false,
            "automatic",
        ));
        let audio = project
            .jobs
            .iter()
            .find(|job| job.job_type == "extract_audio")
            .unwrap();
        assert_eq!(audio.state, JobState::Paused);
        assert!(audio.message.contains("Tippy Guard"));
        assert!(admit_discovery_after_probe(
            &mut project,
            2_000,
            Some(40.0),
            false,
            "balanced",
        ));
        let audio = project
            .jobs
            .iter()
            .find(|job| job.job_type == "extract_audio")
            .unwrap();
        assert_ne!(audio.state, JobState::Paused);
    }

    #[test]
    fn cancelled_probe_requeues_on_repair_without_playable_clips() {
        let mut project = Project::create("Probe cancel", "owner_1");
        let media_id = "media_1".to_string();
        project.media.push(crate::project::MediaAsset {
            media_id: media_id.clone(),
            original_path: "/tmp/clip.mp4".into(),
            file_name: "clip.mp4".into(),
            proxy_path: None,
            audio_path: None,
            thumbnail_path: None,
            preview_path: None,
            preview_window_start_ms: 0,
            preview_windows: Vec::new(),
            waveform: Vec::new(),
            probe: None,
            imported_at: now_iso(),
            source_bytes: 120,
            scenes: Vec::new(),
            silences: Vec::new(),
            webcam_geometry: None,
        });
        project.sequences.push(crate::project::Sequence {
            sequence_id: new_id("seq"),
            name: "Assembly".into(),
            clips: vec![crate::project::SequenceClip {
                media_id: media_id.clone(),
                start_ms: 0,
                end_ms: 0,
            }],
            moment_id: String::new(),
            variation: String::new(),
            aspect_ratio: String::new(),
            caption_theme: String::new(),
            export_preset: String::new(),
            captions: Vec::new(),
            changes: Vec::new(),
            preview_path: None,
            source_start_ms: 0,
            source_end_ms: 0,
            editor: crate::editor::seed_assembly(&media_id, 0),
            assembly_layout: None,
        });
        let probe_job_id = new_id("job");
        project.jobs.push(Job {
            job_id: probe_job_id.clone(),
            project_id: project.project_id.clone(),
            job_type: "probe_media".into(),
            agent: "media_analyst".into(),
            state: JobState::Cancelled,
            progress: 0.2,
            dependencies: Vec::new(),
            created_at: now_iso(),
            started_at: None,
            completed_at: Some(now_iso()),
            error: None,
            media_id: media_id.clone(),
            message: "Cancelled — Tippy closed.".into(),
            subject_id: String::new(),
            explanation: String::new(),
        });
        let thumb_job_id = new_id("job");
        project.jobs.push(Job {
            job_id: thumb_job_id,
            project_id: project.project_id.clone(),
            job_type: "create_thumbnail".into(),
            agent: "media_analyst".into(),
            state: JobState::Cancelled,
            progress: 0.0,
            dependencies: vec![probe_job_id.clone()],
            created_at: now_iso(),
            started_at: None,
            completed_at: Some(now_iso()),
            error: None,
            media_id: media_id.clone(),
            message: "Cancelled — Tippy closed.".into(),
            subject_id: String::new(),
            explanation: String::new(),
        });
        assert!(project.media[0].probe.is_none());
        assert!(project.sequences[0]
            .editor
            .clips
            .iter()
            .all(|clip| clip.source_out_ms == 0));
        assert!(repair_cancelled_media_import(&mut project));
        let probe = project
            .jobs
            .iter()
            .find(|job| job.job_id == probe_job_id)
            .expect("probe job");
        assert_eq!(probe.state, JobState::Retrying);
        assert!(project.media[0].probe.is_none());
        assert!(project.sequences[0]
            .editor
            .clips
            .iter()
            .all(|clip| clip.source_out_ms == 0));
    }

    #[test]
    fn checkpoint_only_moves_running_jobs() {
        let mut project = Project::create("Crash", "owner_1");
        let queued = Job {
            job_id: "job_q".into(),
            project_id: project.project_id.clone(),
            job_type: "probe_media".into(),
            agent: "media_analyst".into(),
            state: JobState::Queued,
            progress: 0.0,
            dependencies: Vec::new(),
            created_at: now_iso(),
            started_at: None,
            completed_at: None,
            error: None,
            media_id: "media_1".into(),
            message: String::new(),
            subject_id: String::new(),
            explanation: String::new(),
        };
        let mut running = queued.clone();
        running.job_id = "job_r".into();
        running.state = JobState::Running;
        project.jobs = vec![queued, running];
        assert!(settle_interrupted(&mut project));
        assert_eq!(project.jobs[0].state, JobState::Cancelled);
        assert_eq!(project.jobs[1].state, JobState::Cancelled);
        assert!(project.jobs[1].message.contains("Tippy closed"));
    }

    #[test]
    fn cancel_all_inflight_clears_preview_and_activity_jobs() {
        let mut a = Project::create("A", "owner_1");
        let mut b = Project::create("B", "owner_1");
        a.jobs.push(Job {
            job_id: "j1".into(),
            project_id: a.project_id.clone(),
            job_type: "create_preview_window".into(),
            agent: "media_analyst".into(),
            state: JobState::Running,
            progress: 0.2,
            dependencies: Vec::new(),
            created_at: now_iso(),
            started_at: None,
            completed_at: None,
            error: None,
            media_id: "m1".into(),
            message: String::new(),
            subject_id: String::new(),
            explanation: String::new(),
        });
        b.jobs.push(Job {
            job_id: "j2".into(),
            project_id: b.project_id.clone(),
            job_type: "probe_media".into(),
            agent: "media_analyst".into(),
            state: JobState::Queued,
            progress: 0.0,
            dependencies: Vec::new(),
            created_at: now_iso(),
            started_at: None,
            completed_at: None,
            error: None,
            media_id: "m2".into(),
            message: String::new(),
            subject_id: String::new(),
            explanation: String::new(),
        });
        let mut projects = vec![a, b];
        assert_eq!(cancel_all_inflight_jobs(&mut projects), 2);
        assert!(projects
            .iter()
            .flat_map(|p| p.jobs.iter())
            .all(|j| j.state == JobState::Cancelled));
    }

    #[test]
    fn events_stay_small() {
        let project = Project::create("Events", "owner_1");
        let job = Job {
            job_id: "job_1".into(),
            project_id: project.project_id.clone(),
            job_type: "create_proxy".into(),
            agent: "media_analyst".into(),
            state: JobState::Running,
            progress: 0.25,
            dependencies: Vec::new(),
            created_at: now_iso(),
            started_at: None,
            completed_at: None,
            error: None,
            media_id: "media_1".into(),
            message: "Writing proxy".into(),
            subject_id: String::new(),
            explanation: String::new(),
        };
        assert!(event_is_small(&BusEvent::job(&project.project_id, &job)));
    }

    #[test]
    fn cost_meter_records_local_work() {
        let dir =
            std::env::temp_dir().join(format!("tippy-cost-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let meter = CostMeter::open(dir.join("cost-meter.json")).unwrap();
        meter
            .record(CostEntry {
                project_id: "proj_1".into(),
                kind: "local_process_ms".into(),
                amount: 12.0,
                at: now_iso(),
            })
            .unwrap();
        assert_eq!(meter.total("local_process_ms").unwrap(), 12.0);
        let _ = fs::remove_dir_all(dir);
    }
}
