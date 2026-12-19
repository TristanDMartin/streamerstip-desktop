use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use serde::Serialize;
use serde_json::json;

use crate::account::{self, LocalAccount};
use crate::editor::TimelineEdit;
use crate::error::{DesktopError, DesktopResult};
use crate::flags::{self, FeatureFlags};
use crate::jobs::{Job, JobState};
use crate::library::{LibrarySnapshot, LibraryStore};
use crate::log::log_line;
use crate::media::{waveform_peaks, EngineStatus, MediaEngine, ProbeInfo};
use crate::project::{
    new_id, now_iso, ExportRecord, MediaAsset, Project, ProjectCard, ProjectStore, Sequence,
    SequenceClip, WebcamGeometry,
};
use crate::runtime::{
    cancel_all_inflight_jobs, derived_dir, record_action, record_version, refresh_dependency_states,
    BusEvent, CostEntry, CostMeter, Orchestrator, TaskNode,
};
use crate::sidecar::{self, ProcessKillResult};
use crate::speech::SpeechEngine;

pub struct AppState {
    pub store: Mutex<ProjectStore>,
    pub library: Mutex<LibraryStore>,
    pub engine: Box<dyn MediaEngine>,
    pub meter: Mutex<CostMeter>,
    pub flags: FeatureFlags,
    pub account: LocalAccount,
    pub log_path: PathBuf,
    pub cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub pauses: Mutex<HashSet<String>>,
    pub preview_origin: String,
    pub speech: Box<dyn SpeechEngine>,
    /// Cached ffmpeg/ffprobe probe so startup/app_meta does not re-spawn binaries.
    engine_status_cache: OnceLock<EngineStatus>,
}

impl AppState {
    pub fn open(
        root: PathBuf,
        engine: Box<dyn MediaEngine>,
        speech: Box<dyn SpeechEngine>,
    ) -> DesktopResult<Self> {
        std::fs::create_dir_all(&root)?;
        #[cfg(test)]
        {
            let _lock = crate::guard::canonical_session_test_lock();
            crate::guard::reset_canonical_session_for_test();
        }
        crate::guard::set_runtime_data_dir(root.clone());
        let store = ProjectStore::new(root.clone())?;
        let library = LibraryStore::open(&root)?;
        let account = account::load_or_create(&root.join("account.json"))?;
        let flags = flags::load_or_create(&root.join("flags.json"))?;
        let meter = CostMeter::open(root.join("cost-meter.json"))?;
        let log_path = root.join("logs").join("tippy.log");
        let router = crate::ai::ModelRouter::new();
        let cloud_route = router.route(&crate::ai::RouteRequest {
            class: crate::ai::ModelClass::ReasoningPremium,
            privacy: crate::ai::PrivacyMode::LocalFirst,
            prefer_cloud: true,
            cloud_cost_is_lower: true,
        });
        log_line(
            &log_path,
            "info",
            &format!(
                "data directory ready owner={} workers={} tools={} actions={} local_only_premium={cloud_route:?}",
                account.owner_id,
                crate::runtime::WORKERS.len(),
                crate::runtime::tools().len(),
                crate::actions::registry().len(),
            ),
        );
        let _ = crate::runtime::plan_goal("not connected");
        let _ = flags.desktop_multi_agent;
        log_line(&log_path, "info", &speech.status());
        Ok(Self {
            store: Mutex::new(store),
            library: Mutex::new(library),
            engine,
            meter: Mutex::new(meter),
            flags,
            account,
            log_path,
            cancels: Mutex::new(HashMap::new()),
            pauses: Mutex::new(HashSet::new()),
            preview_origin: String::new(),
            speech,
            engine_status_cache: OnceLock::new(),
        })
    }

    pub fn engine_status(&self) -> EngineStatus {
        self.engine_status_cache
            .get_or_init(|| self.engine.availability())
            .clone()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobListItem {
    pub job_id: String,
    pub project_id: String,
    pub project_name: String,
    pub job_type: String,
    pub state: JobState,
    pub progress: f64,
    pub error: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub projects: Vec<ProjectCard>,
    pub jobs: Vec<JobListItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShutdownCancelReport {
    pub projects_settled: usize,
    pub kills: Vec<ProcessKillResult>,
    pub workers_alive_after: bool,
}

/// Production quit/close: flip cancel flags, SIGTERM/Job-Object-kill children, Cancel every
/// in-flight job so Tippy Activity cannot show "working on your content" after relaunch.
pub fn shutdown_cancel_all_work(state: &AppState) -> DesktopResult<ShutdownCancelReport> {
    #[cfg(test)]
    let _kill_lock = crate::sidecar::kill_test_lock();
    if let Ok(cancels) = state.cancels.lock() {
        for flag in cancels.values() {
            flag.store(true, Ordering::Relaxed);
        }
    }
    let kills = sidecar::emergency_stop_all();
    let ids = lock(&state.store).list_ids()?;
    let mut projects = Vec::new();
    for id in &ids {
        if let Ok(project) = lock(&state.store).load_project(id) {
            projects.push(project);
        }
    }
    let projects_settled = cancel_all_inflight_jobs(&mut projects);
    {
        let store = lock(&state.store);
        let root = store.root().to_path_buf();
        for project in &projects {
            store.save_project(project, true)?;
            for media in &project.media {
                let work = crate::canonical::scanner_work_dir(
                    &root,
                    &project.project_id,
                    &media.media_id,
                );
                if work.is_dir() {
                    crate::sidecar::mark_scanner_job_user_cancelled(&work);
                }
            }
        }
    }
    let workers_alive_after = sidecar::any_worker_alive();
    log_line(
        &state.log_path,
        "info",
        &format!(
            "shutdown_cancel_all_work projects={projects_settled} kills={} workers_alive={workers_alive_after}",
            kills.len()
        ),
    );
    Ok(ShutdownCancelReport {
        projects_settled,
        kills,
        workers_alive_after,
    })
}

pub fn recover_all(state: &AppState) -> Vec<String> {
    let ids = match lock(&state.store).list_ids() {
        Ok(ids) => ids,
        Err(err) => {
            log_line(&state.log_path, "error", &err.to_string());
            return Vec::new();
        }
    };
    let mut recovered = Vec::new();
    for id in ids {
        match lock(&state.store).recover_on_launch(&id) {
            Ok((project, settled)) if settled => {
                log_line(
                    &state.log_path,
                    "info",
                    &format!("recovered {} ({})", project.name, project.project_id),
                );
                recovered.push(id);
            }
            Ok(_) => {}
            Err(err) => log_line(&state.log_path, "error", &format!("{id}: {err}")),
        }
    }
    recovered
}

pub fn workspace(state: &AppState) -> DesktopResult<Workspace> {
    let store = lock(&state.store);
    let mut projects = Vec::new();
    let mut jobs = Vec::new();
    for id in store.list_ids()? {
        match store.load_project(&id) {
            Ok(project) => {
                for job in &project.jobs {
                    jobs.push(JobListItem {
                        job_id: job.job_id.clone(),
                        project_id: project.project_id.clone(),
                        project_name: project.name.clone(),
                        job_type: job.job_type.clone(),
                        state: job.state,
                        progress: job.progress,
                        error: job.error.clone(),
                        message: job.message.clone(),
                    });
                }
                projects.push(ProjectCard {
                    project_id: project.project_id,
                    name: project.name,
                    updated_at: project.updated_at,
                    media_count: project.media.len(),
                    error: None,
                });
            }
            Err(err) => projects.push(ProjectCard {
                project_id: id,
                name: "Unreadable project".into(),
                updated_at: String::new(),
                media_count: 0,
                error: Some(err.to_string()),
            }),
        }
    }
    projects.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    jobs.sort_by(|left, right| {
        let rank = |job: &JobListItem| {
            if !job.state.is_terminal() {
                0
            } else if matches!(
                job.job_type.as_str(),
                "create_short" | "refresh_short" | "export_short"
            ) {
                1
            } else {
                2
            }
        };
        rank(left)
            .cmp(&rank(right))
            .then_with(|| right.job_id.cmp(&left.job_id))
    });
    Ok(Workspace { projects, jobs })
}

pub fn create_project(state: &AppState, name: &str) -> DesktopResult<Project> {
    let project = lock(&state.store).create_project(name, &state.account.owner_id)?;
    log_line(
        &state.log_path,
        "info",
        &format!("created project {} {}", project.project_id, project.name),
    );
    Ok(project)
}

pub fn open_project(state: &AppState, project_id: &str) -> DesktopResult<Project> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let mut dirty = crate::runtime::repair_cancelled_media_import(&mut project);
    if crate::canonical::recover_canonical_highlights_from_project_media(&mut project, store.root())
    {
        dirty = true;
    }
    if hydrate_webcam_geometry_from_scanner(&mut project, store.root()) {
        dirty = true;
    }
    drop(store);
    if hydrate_webcam_geometry_from_library(state, &mut project) {
        dirty = true;
    }
    if dirty {
        lock(&state.store).save_project(&project, true)?;
    }
    Ok(project)
}

fn hydrate_webcam_geometry_from_library(
    state: &AppState,
    project: &mut crate::project::Project,
) -> bool {
    let catalog = lock(&state.library).snapshot();
    let mut changed = false;
    for media in &mut project.media {
        if media.webcam_geometry.is_some() {
            continue;
        }
        let Some(geometry) = catalog.items.iter().find_map(|item| {
            if item.kind != "original" || item.trashed_at.is_some() {
                return None;
            }
            if item.source_path != media.original_path
                && item.source_path.replace('\\', "/") != media.original_path.replace('\\', "/")
            {
                return None;
            }
            item.webcam_geometry.clone()
        }) else {
            continue;
        };
        media.webcam_geometry = Some(geometry);
        changed = true;
    }
    changed
}

fn hydrate_webcam_geometry_from_scanner(
    project: &mut crate::project::Project,
    project_root: &Path,
) -> bool {
    let mut changed = false;
    for media in &mut project.media {
        if media.webcam_geometry.is_some() {
            continue;
        }
        let jobs = crate::canonical::scanner_work_dir(project_root, &project.project_id, &media.media_id)
            .join("jobs");
        let Ok(entries) = std::fs::read_dir(&jobs) else {
            continue;
        };
        for entry in entries.flatten() {
            if let Some(geometry) =
                crate::library::webcam_geometry_from_detection_file(&entry.path())
            {
                media.webcam_geometry = Some(geometry);
                changed = true;
                break;
            }
        }
    }
    changed
}

pub fn import_video(state: &AppState, project_id: &str, source: &Path) -> DesktopResult<Project> {
    if !source.is_file() {
        return Err(DesktopError::Message(format!(
            "video file was not found: {}",
            source.display()
        )));
    }
    let source_bytes = std::fs::metadata(source).map(|meta| meta.len()).unwrap_or(0);
    // Off-UI (spawn_blocking): prefer watchdog cache; live-probe only when empty/stale
    // so unit tests and early import still get commit telemetry (fail-closed otherwise).
    let host = {
        let cached = crate::resources::cached_host_metrics();
        if cached.memory_measured {
            cached
        } else {
            crate::resources::read_host_metrics()
        }
    };
    let commit_gate = crate::resources::commit_headroom_allows(source_bytes, &host);
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let media_id = append_video(&mut project, source);
    if let Some(media) = project
        .media
        .iter_mut()
        .find(|media| media.media_id == media_id)
    {
        media.source_bytes = source_bytes;
    }
    record_version(&mut project, "Imported video");
    // Opening or importing a video probes media only. Clip stills come from highlight ranges.
    let plan = crate::runtime::plan_import_media_only();
    Orchestrator.enqueue(&mut project, &media_id, &plan);
    if let Err(reason) = &commit_gate {
        // >=8GB + insufficient commit headroom: sticky cancel (no Retry/Resume affordance).
        // Smaller files still pause so the creator can resume when headroom returns.
        if source_bytes >= crate::resources::HEAVY_MEDIA_BYTES {
            let _ = cancel_jobs_forbidden_oversized(&mut project);
            log_line(
                &state.log_path,
                "warn",
                &format!("{reason}; sticky-cancelled as forbidden oversized"),
            );
        } else {
            let _ = crate::runtime::pause_all_jobs_for_commit_headroom(&mut project, reason);
            log_line(&state.log_path, "warn", reason);
        }
    }
    store.save_project(&project, true)?;
    let project_id = project.project_id.clone();
    drop(store);
    let _ = index_project_media(state, &project_id);
    log_line(
        &state.log_path,
        "info",
        &format!(
            "imported {} into {} source_bytes={source_bytes} commit_gate={} plan=media_only",
            source.display(),
            project.project_id,
            if commit_gate.is_ok() { "ok" } else { "deferred" }
        ),
    );
    Ok(project)
}

// A manual first request is distinct from a restart. Large inputs require
// an exact launch-scoped binding supplied after the operator verifies the
// source hash. No binding is persisted, and no queued job survives relaunch.
mod bounded_first {
    use super::*;

    const MAX_BYTES: u64 = 15_855_345_589;
    const MAX_MS: u64 = 3_605_712;

    pub(super) fn session_tag() -> &'static str {
        static TAG: OnceLock<String> = OnceLock::new();
        TAG.get_or_init(|| new_id("bounded_first"))
    }

    fn eligible_history(project: &Project, media_id: &str, running: Option<&str>) -> bool {
        let mut probe = false;
        let mut found = false;
        for job in &project.jobs {
            if job.media_id != media_id {
                if !job.state.is_terminal() {
                    return false;
                }
                continue;
            }
            if job_message_forbids_restart(&job.message, &job.error) {
                return false;
            }
            match (job.job_type.as_str(), job.state) {
                ("probe_media", JobState::Completed) => probe = true,
                ("create_thumbnail", JobState::Completed) => (),
                ("create_preview_window", JobState::Completed | JobState::Cancelled) => (),
                ("canonical_vod_job", JobState::Running)
                    if !found && Some(job.job_id.as_str()) == running
                        && job.subject_id == session_tag() => found = true,
                _ => return false,
            }
        }
        probe && found == running.is_some()
    }

    fn bounds(bytes: u64, duration: u64) -> bool {
        (crate::resources::HEAVY_MEDIA_BYTES..=MAX_BYTES).contains(&bytes)
            && (1..=MAX_MS).contains(&duration)
    }

    fn check_host(host: &crate::resources::HostResources, bytes: u64) -> Result<(), String> {
        use crate::resources::*;
        if !matches!(assess_host_pressure(host), Ok(PressureBand::Normal))
            || !matches!(host.avail_phys_mb, Some(x) if x.is_finite() && x >= 8192.0)
            || !matches!(host.memory_percent, Some(x) if (0.0..70.0).contains(&x))
            || !matches!(host.commit_percent, Some(x) if (0.0..70.0).contains(&x))
        {
            return Err("Fresh Normal telemetry and startup headroom required.".into());
        }
        commit_headroom_allows(bytes, host)
    }

    pub(super) fn admit(
        project: &Project,
        media_id: &str,
        root: &Path,
        running: Option<&str>,
    ) -> Result<(), String> {
        let media = project.media.iter().find(|m| m.media_id == media_id)
            .ok_or("Unknown recording")?;
        let probe = media.probe.as_ref().ok_or("Complete the recording probe first")?;
        let bytes = media.source_bytes;
        if !bounds(bytes, probe.duration_ms) || bytes != probe.size_bytes
            || !eligible_history(project, media_id, running)
            || !crate::guard::is_canonical_session_authorized()
            || !cfg!(windows)
        {
            return Err("A bounded first analysis requires an authorized, completed import with no prior analysis.".into());
        }
        // Limit authorization to the verified import, not a process-wide size exemption.
        let binding = std::env::var("TIPPY_FIRST_ANALYSIS_SOURCE")
            .map_err(|_| "Missing verified first-analysis source binding")?;
        let expected = format!("{}|{}|{}|{}|", project.project_id, media_id, media.original_path, bytes);
        let stamp = binding.strip_prefix(&expected).ok_or("Source binding mismatch")?;
        let file = std::fs::metadata(&media.original_path).map_err(|e| e.to_string())?;
        let modified = file.modified().map_err(|e| e.to_string())?
            .duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis();
        if !file.is_file() || file.len() != bytes || modified.to_string() != stamp {
            return Err("Verified recording changed since admission.".into());
        }
        let work = crate::canonical::scanner_work_dir(root, &project.project_id, media_id);
        if work.try_exists().map_err(|e| e.to_string())? || crate::sidecar::any_worker_alive() {
            return Err("Prior scanner work or an active worker prevents first analysis.".into());
        }
        let guard = crate::guard::snapshot_dto(&crate::guard::load_state(root));
        if guard.pressure_level != "normal" || guard.telemetry_health != "ok"
            || guard.emergency_active || guard.crash_recovery || guard.restart_loop_blocked
            || !guard.processing_allowed || guard.intensive_blocked
        {
            return Err("Guard is not ready for bounded analysis.".into());
        }
        check_host(&crate::resources::cached_host_metrics(), bytes)?;
        crate::guard::admit_media_spawn("canonical_vod_job")
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn imported() -> Project {
            let mut p = Project::create("Offline", "owner");
            Orchestrator.enqueue(&mut p, "m", &crate::runtime::plan_import_media_only());
            for job in &mut p.jobs {
                job.state = JobState::Completed;
            }
            p
        }

        #[test]
        fn requires_foundation_and_honors_sticky_blocks() {
            let mut p = imported();
            assert!(eligible_history(&p, "m", None));
            assert!(!eligible_history(&p, "other", None));
            p.jobs[0].message = FORBIDDEN_OVERSIZED_MESSAGE.into();
            assert!(!eligible_history(&p, "m", None));
            p.jobs[0].message.clear();
            p.jobs[0].state = JobState::Paused;
            assert!(!eligible_history(&p, "m", None));
            p.jobs.clear();
            assert!(!eligible_history(&p, "m", None));
        }

        #[test]
        fn never_admits_an_attempt_as_a_first_start() {
            let mut p = imported();
            let mut job = p.jobs[0].clone();
            job.job_type = "canonical_vod_job".into();
            job.job_id = "first".into();
            p.jobs.push(job);
            for state in [JobState::Cancelled, JobState::Failed, JobState::Completed,
                JobState::Running, JobState::Paused, JobState::Queued, JobState::Retrying] {
                p.jobs.last_mut().unwrap().state = state;
                assert!(!eligible_history(&p, "m", None));
                assert!(!eligible_history(&p, "m", Some("first")));
            }
            let job = p.jobs.last_mut().unwrap();
            job.state = JobState::Running;
            job.subject_id = session_tag().into();
            assert!(eligible_history(&p, "m", Some("first")));
            assert!(!eligible_history(&p, "m", Some("other")));
            assert!(!eligible_history(&p, "m", None));
        }

        #[test]
        fn rejects_out_of_scope_sizes_and_missing_telemetry() {
            assert!(bounds(MAX_BYTES, MAX_MS));
            assert!(!bounds(MAX_BYTES + 1, MAX_MS));
            assert!(!bounds(MAX_BYTES, MAX_MS + 1));
            assert!(!bounds(MAX_BYTES, 0));
            assert!(!bounds(0, MAX_MS));
            let host = crate::resources::HostResources {
                cpu_percent: None, memory_percent: Some(40.0), gpu_util_percent: None,
                vram_total_mb: None, vram_used_mb: None, encoder_util_percent: None,
                avail_phys_mb: Some(16000.0), commit_percent: None, memory_measured: true,
            };
            assert!(check_host(&host, MAX_BYTES).is_err());
            assert!(check_host(&crate::resources::HostResources {
                commit_percent: Some(72.0), ..host.clone()
            }, MAX_BYTES).is_err());
            assert!(check_host(&crate::resources::HostResources {
                memory_measured: false, ..host
            }, MAX_BYTES).is_err());
        }
    }
}

/// Explicit AI analysis after media-only import. One pipeline only (canonical XOR Scout).
/// Find AI never silently defaults to Scout — see [`crate::canonical::refuse_find_ai_silent_scout`].
pub fn start_media_analysis(
    state: &AppState,
    project_id: &str,
    media_id: &str,
) -> DesktopResult<Project> {
    if let Some(reason) = crate::canonical::refuse_scout_fallback(&state.flags) {
        return Err(DesktopError::Message(format!(
            "Canonical intelligence blocked (no Scout fallback): {reason}"
        )));
    }
    if let Some(reason) = crate::canonical::refuse_find_ai_silent_scout(
        &state.flags,
        crate::canonical::find_ai_legacy_scout_allowed(),
    ) {
        return Err(DesktopError::Message(reason));
    }
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    if !project.media.iter().any(|media| media.media_id == media_id) {
        return Err(DesktopError::Message(
            "that video is not in the project".into(),
        ));
    }
    let first_large = media_bytes_forbid_job_restart(&project, media_id);
    if first_large {
        if !crate::canonical::uses_canonical_import(&state.flags) {
            return Err(DesktopError::Message("Large first analysis requires canonical processing.".into()));
        }
        crate::engine_pin::require_expected_engine(&state.flags).map_err(DesktopError::Message)?;
        bounded_first::admit(&project, media_id, store.root(), None).map_err(DesktopError::Message)?;
    } else {
        refuse_if_job_restart_forbidden(&project, media_id)?;
    }
    let already_analyzing = project.jobs.iter().any(|job| {
        job.media_id == media_id
            && crate::runtime::is_intensive_discovery(&job.job_type)
            && matches!(
                job.job_type.as_str(),
                "extract_audio"
                    | "transcribe_media"
                    | "scout_moments"
                    | "canonical_vod_job"
                    | "detect_scenes"
                    | "detect_silence"
            )
            && !job.state.is_terminal()
    });
    if already_analyzing {
        return Ok(project);
    }
    if let Some(media) = project.media.iter().find(|media| media.media_id == media_id) {
        match inspect_canonical_checkpoint(store.root(), project_id, media) {
            CanonicalCheckpointGate::Recoverable { .. } => {
                return Err(DesktopError::Message(
                    "Resume Analysis continues from the saved checkpoint. Tippy will not restart this recording.".into(),
                ));
            }
            CanonicalCheckpointGate::IdentityMismatch => {
                return Err(DesktopError::Message(
                    "Saved analysis belongs to a different recording or engine identity. Tippy will not restart this recording.".into(),
                ));
            }
            CanonicalCheckpointGate::Corrupt => {
                return Err(DesktopError::Message(
                    "Saved checkpoint is unreadable. Tippy will not restart this recording.".into(),
                ));
            }
            CanonicalCheckpointGate::Missing => {}
        }
    }
    let mut plan = if crate::canonical::uses_canonical_import(&state.flags) {
        let ready = crate::canonical::readiness(&state.flags);
        if !ready.can_run {
            return Err(DesktopError::Message(format!(
                "Canonical intelligence is not runnable: {}",
                ready.reasons.join("; ")
            )));
        }
        crate::guard::admit_media_spawn("canonical_vod_job").map_err(|err| {
            DesktopError::Message(format!(
                "Tippy Guard refused analysis (no Scout fallback): {err}"
            ))
        })?;
        crate::runtime::plan_import_canonical()
    } else {
        // Reachable only when legacy Scout is explicitly allowed (unit tests / env opt-in).
        crate::guard::admit_media_spawn("scout_moments").map_err(|err| {
            DesktopError::Message(format!("Tippy Guard refused analysis: {err}"))
        })?;
        crate::runtime::plan_import()
    };
    // Media-only import may already have completed probe/thumb — do not re-enqueue.
    plan.retain(|node| {
        if !matches!(node.action_id.as_str(), "probe_media" | "create_thumbnail") {
            return true;
        }
        !project.jobs.iter().any(|job| {
            job.media_id == media_id
                && job.job_type == node.action_id
                && job.state == JobState::Completed
        })
    });
    debug_assert!(
        !(crate::runtime::plan_has_scout(&plan) && crate::runtime::plan_has_canonical(&plan))
    );
    if first_large {
        // This is the explicit, already Guard-admitted start, not automatic
        // discovery after a probe. Never release or modify other paused jobs.
        if plan.len() != 1 || plan[0].action_id != "canonical_vod_job" {
            return Err(DesktopError::Message("Expected one canonical job.".into()));
        }
        plan[0].subject_id = bounded_first::session_tag().into();
        Orchestrator.enqueue(&mut project, media_id, &plan);
        if !matches!(project.jobs.last(), Some(job) if job.state == JobState::Queued) {
            return Err(DesktopError::Message("Canonical first start was not authorized.".into()));
        }
        record_version(&mut project, "Started bounded media analysis");
        store.save_project(&project, true)?;
        return Ok(project);
    }
    Orchestrator.enqueue(&mut project, media_id, &plan);
    let _ = crate::runtime::pause_discovery_pending_admission(&mut project);
    // Media-only import may already have completed probe — admit discovery now
    // so analysis does not wait forever for a second probe event.
    if let Some(duration_ms) = project
        .media
        .iter()
        .find(|media| media.media_id == media_id)
        .and_then(|media| media.probe.as_ref())
        .map(|probe| probe.duration_ms)
    {
        let root = store.root().to_path_buf();
        let guard = crate::guard::snapshot_dto(&crate::guard::load_state(&root));
        let memory = {
            let cached = crate::resources::cached_host_metrics();
            if cached.memory_measured {
                cached.memory_percent
            } else {
                crate::resources::read_host_metrics().memory_percent
            }
        };
        let _ = crate::runtime::admit_discovery_after_probe(
            &mut project,
            duration_ms,
            memory,
            guard.intensive_blocked || !guard.processing_allowed,
            &guard.profile,
        );
    }
    record_version(&mut project, "Started media analysis");
    store.save_project(&project, true)?;
    Ok(project)
}

/// Guard-admitted bounded preview window for heavy sources (not full-length proxy).
/// `start_ms` is the desired source timeline position to cover (window starts nearby).
pub fn request_preview_window(
    state: &AppState,
    project_id: &str,
    media_id: &str,
    start_ms: Option<u64>,
    prefetch: bool,
) -> DesktopResult<Project> {
    crate::guard::admit_media_spawn("create_preview_window").map_err(|err| {
        DesktopError::Message(format!("Tippy Guard refused preview window: {err}"))
    })?;
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    // Sticky forbidden-oversized only — Guard-admitted bounded windows remain allowed for >=8GB.
    refuse_if_sticky_forbid_restart(&project, media_id)?;
    let duration_ms = project
        .media
        .iter()
        .find(|media| media.media_id == media_id)
        .and_then(|media| media.probe.as_ref().map(|probe| probe.duration_ms))
        .unwrap_or(0);
    let target_ms = start_ms.unwrap_or(0);
    let aligned = align_preview_window_start(target_ms, duration_ms);
    let window_ms = crate::runtime::PREVIEW_WINDOW_MS.min(duration_ms.max(1_000));
    let now = crate::preview_window_cache::now_ms();
    let keep_subject = crate::preview_window_cache::subject_id_for_start(aligned);
    if prefetch && project.jobs.iter().any(|job| !job.state.is_terminal()) {
        return Ok(project);
    }
    {
        let media = project
            .media
            .iter_mut()
            .find(|media| media.media_id == media_id)
            .ok_or_else(|| DesktopError::Message("that video is not in the project".into()))?;
        if let Some(hit_start) = crate::preview_window_cache::lookup_cached_window(
            media,
            target_ms,
            window_ms,
        )
        .map(|entry| entry.window_start_ms)
        {
            if prefetch { return Ok(project); }
            let _ = crate::preview_window_cache::activate_cached_window(media, hit_start, now);
            store.save_project(&project, true)?;
            return Ok(project);
        }
        if crate::preview_window_cache::legacy_preview_covers(media, target_ms, window_ms) {
            return Ok(project);
        }
        // Keep other cached windows on disk; clear only the active slot until the new window lands.
        if prefetch {
            if media.preview_path.is_none() { return Ok(project); }
        } else {
            media.preview_path = None;
            media.preview_window_start_ms = aligned;
        }
    }
    let obsolete_running =
        mark_obsolete_preview_jobs(&mut project, media_id, &keep_subject);
    for job_id in obsolete_running {
        if let Some(flag) = lock(&state.cancels).get(&job_id) {
            flag.store(true, Ordering::Relaxed);
        }
    }
    let already = project.jobs.iter().any(|job| {
        job.media_id == media_id
            && job.job_type == "create_preview_window"
            && !job.state.is_terminal()
            && preview_job_targets_start(job, aligned)
    });
    if !already {
        Orchestrator.enqueue(
            &mut project,
            media_id,
            &crate::runtime::plan_preview_window_on_demand_at(aligned),
        );
    }
    record_version(&mut project, "Requested preview window");
    store.save_project(&project, true)?;
    Ok(project)
}

fn preview_job_targets_start(job: &Job, start_ms: u64) -> bool {
    match crate::preview_window_cache::parse_preview_subject_id(&job.subject_id) {
        Some(subject) => subject == start_ms,
        None => start_ms == 0 && job.subject_id.is_empty(),
    }
}

/// Cancel queued/waiting obsolete prepares; return running job ids that need cancel flags.
fn mark_obsolete_preview_jobs(
    project: &mut Project,
    media_id: &str,
    keep_subject: &str,
) -> Vec<String> {
    let mut running_to_cancel = Vec::new();
    for job in project.jobs.iter_mut() {
        if job.media_id != media_id || job.job_type != "create_preview_window" {
            continue;
        }
        if job.state.is_terminal() {
            continue;
        }
        if job.subject_id == keep_subject
            || (job.subject_id.is_empty() && keep_subject == "0")
        {
            continue;
        }
        if job.state == JobState::Running {
            job.message = "Superseded by newer preview window".into();
            running_to_cancel.push(job.job_id.clone());
            continue;
        }
        job.state = JobState::Cancelled;
        job.message = "Superseded by newer preview window".into();
        job.completed_at = Some(now_iso());
    }
    running_to_cancel
}

fn align_preview_window_start(target_ms: u64, duration_ms: u64) -> u64 {
    let window = crate::runtime::PREVIEW_WINDOW_MS.min(duration_ms.max(1_000));
    if duration_ms <= window {
        return 0;
    }
    target_ms.min(duration_ms.saturating_sub(window))
}

#[cfg(test)]
mod preview_window_align_tests {
    use super::{align_preview_window_start, preview_job_targets_start};
    use crate::jobs::{Job, JobState};
    use crate::project::{now_iso, Project};
    use crate::runtime::PREVIEW_WINDOW_MS;

    #[test]
    fn short_media_aligns_to_zero() {
        assert_eq!(align_preview_window_start(5_000, 20_000), 0);
        assert_eq!(align_preview_window_start(5_000, PREVIEW_WINDOW_MS), 0);
    }

    #[test]
    fn long_media_clamps_near_end() {
        let duration = 7_609_115;
        let start = align_preview_window_start(7_600_000, duration);
        assert_eq!(start, duration - PREVIEW_WINDOW_MS);
    }

    fn queued_preview(project: &Project, subject: &str) -> Job {
        Job {
            job_id: format!("job_{subject}"),
            project_id: project.project_id.clone(),
            job_type: "create_preview_window".into(),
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
            subject_id: subject.into(),
            explanation: String::new(),
        }
    }

    #[test]
    fn preview_job_subject_matches_aligned_start() {
        let project = Project::create("Preview", "owner_1");
        let job = queued_preview(&project, "120000");
        assert!(preview_job_targets_start(&job, 120_000));
        assert!(!preview_job_targets_start(&job, 0));
        let legacy = queued_preview(&project, "");
        assert!(preview_job_targets_start(&legacy, 0));
        assert!(!preview_job_targets_start(&legacy, 120_000));
    }

    #[test]
    fn cancel_obsolete_marks_queued_other_windows() {
        let mut project = Project::create("Preview", "owner_1");
        project.jobs.push(queued_preview(&project, "0"));
        project.jobs.push(queued_preview(&project, "120000"));
        let mut running = queued_preview(&project, "240000");
        running.job_id = "job_running".into();
        running.state = JobState::Running;
        project.jobs.push(running);
        let running_ids =
            super::mark_obsolete_preview_jobs(&mut project, "media_1", "120000");
        assert_eq!(project.jobs[0].state, JobState::Cancelled);
        assert!(project.jobs[0].message.contains("Superseded"));
        assert_eq!(project.jobs[1].state, JobState::Queued);
        assert_eq!(project.jobs[2].state, JobState::Running);
        assert_eq!(running_ids, vec!["job_running".to_string()]);
    }
}

#[cfg(test)]
mod restart_forbid_tests {
    use super::{job_message_forbids_restart, FORBIDDEN_OVERSIZED_MESSAGE};

    #[test]
    fn sticky_forbidden_copy_is_detected() {
        assert!(job_message_forbids_restart(FORBIDDEN_OVERSIZED_MESSAGE, &None));
        assert!(job_message_forbids_restart(
            "This recording is too large to retry. Tippy will not reopen or process it.",
            &None
        ));
        assert!(!job_message_forbids_restart("preview window encode failed", &None));
    }
}

/// Guard-admitted full/compatible proxy — never auto-started for heavy sources.
pub fn request_playback_proxy(
    state: &AppState,
    project_id: &str,
    media_id: &str,
) -> DesktopResult<Project> {
    crate::guard::admit_media_spawn("create_proxy").map_err(|err| {
        DesktopError::Message(format!("Tippy Guard refused playback proxy: {err}"))
    })?;
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    // Full proxy never for sticky-forbidden or >=8GB originals.
    refuse_if_job_restart_forbidden(&project, media_id)?;
    let media = project
        .media
        .iter()
        .find(|media| media.media_id == media_id)
        .ok_or_else(|| DesktopError::Message("that video is not in the project".into()))?;
    if media.proxy_path.as_ref().is_some_and(|path| Path::new(path).is_file()) {
        return Ok(project);
    }
    let already = project.jobs.iter().any(|job| {
        job.media_id == media_id && job.job_type == "create_proxy" && !job.state.is_terminal()
    });
    if !already {
        Orchestrator.enqueue(
            &mut project,
            media_id,
            &crate::runtime::plan_proxy_on_demand(),
        );
    }
    record_version(&mut project, "Requested playback proxy");
    store.save_project(&project, true)?;
    Ok(project)
}

fn append_video(project: &mut Project, source: &Path) -> String {
    let media_id = new_id("media");
    let file_name = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "video.mp4".into());
    let source_bytes = std::fs::metadata(source).map(|meta| meta.len()).unwrap_or(0);
    project.media.push(MediaAsset {
        media_id: media_id.clone(),
        original_path: source.display().to_string(),
        file_name,
        proxy_path: None,
        audio_path: None,
        thumbnail_path: None,
        preview_path: None,
        preview_window_start_ms: 0,
        preview_windows: Vec::new(),
        waveform: Vec::new(),
        probe: None,
        imported_at: now_iso(),
        source_bytes,
        scenes: Vec::new(),
        silences: Vec::new(),
        webcam_geometry: None,
    });
    project.sequences.push(Sequence {
        sequence_id: new_id("seq"),
        name: "Assembly".into(),
        clips: vec![SequenceClip {
            media_id: media_id.clone(),
            start_ms: 0,
            end_ms: 0,
        }],
        moment_id: String::new(),
        variation: String::new(),
        aspect_ratio: String::new(),
        caption_theme: String::new(),
        export_preset: String::new(),
        captions: vec![crate::editor::opening_caption(0)],
        changes: Vec::new(),
        preview_path: None,
        source_start_ms: 0,
        source_end_ms: 0,
        editor: crate::editor::seed_assembly(&media_id, 0),
        assembly_layout: None,
    });
    media_id
}

pub fn edit_timeline(
    state: &AppState,
    project_id: &str,
    edit: TimelineEdit,
) -> DesktopResult<Project> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let index = project
        .sequences
        .iter()
        .position(|sequence| sequence.variation.is_empty() && sequence.moment_id.is_empty())
        .ok_or_else(|| DesktopError::Message("Import a video before editing.".into()))?;
    if edit.op == "save_version" {
        record_version(&mut project, "Saved this edit");
        record_action(
            &mut project,
            "save_version",
            json!({ "label": "Saved this edit" }),
        );
        project.touch();
        store.save_project(&project, true)?;
        log_line(
            &state.log_path,
            "info",
            "saved this edit locally; no model was called",
        );
        return Ok(project);
    }
    if edit.op == "set_webcam_geometry" {
        if edit.kind.trim().is_empty() {
            return Err(DesktopError::Message("Webcam geometry payload is missing.".into()));
        }
        let value: WebcamGeometry = serde_json::from_str(&edit.kind)
            .map_err(|_| DesktopError::Message("Webcam geometry payload is invalid.".into()))?;
        if is_forbidden_generic_facecam(&value.crop) {
            return Err(DesktopError::Message(
                "Webcam geometry is missing. Choose Gameplay Only, or set a manual crop. Studio will not guess a top-right box.".into(),
            ));
        }
        let media_id = project.sequences[index]
            .editor
            .clips
            .iter()
            .find(|clip| clip.track == "v1")
            .map(|clip| clip.media_id.clone())
            .or_else(|| project.media.first().map(|media| media.media_id.clone()));
        let Some(media_id) = media_id else {
            return Err(DesktopError::Message("Import a recording before saving webcam geometry.".into()));
        };
        let media = project
            .media
            .iter_mut()
            .find(|item| item.media_id == media_id)
            .ok_or_else(|| DesktopError::Message("The source recording is unavailable.".into()))?;
        media.webcam_geometry = Some(value);
        project.touch();
        store.save_project(&project, true)?;
        drop(store);
        let _ = index_project_media(state, project_id);
        return Ok(lock(&state.store).load_project(project_id)?);
    }
    if edit.op == "trim" {
        let duration_ms = project.sequences[index].editor.clips.iter()
            .find(|clip| clip.clip_id == edit.clip_id)
            .and_then(|clip| project.media.iter().find(|media| media.media_id == clip.media_id))
            .and_then(|media| media.probe.as_ref())
            .map(|probe| probe.duration_ms)
            .ok_or_else(|| DesktopError::Message("A scanned clip is required to trim.".into()))?;
        crate::editor::trim(&mut project.sequences[index], &edit, duration_ms)?;
    } else {
        crate::editor::apply(&mut project.sequences[index], &edit)?;
    }
    project.touch();
    store.save_project(&project, false)?;
    Ok(project)
}

pub fn export_video(state: &AppState, project_id: &str, media_id: &str) -> DesktopResult<Project> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let media = project
        .media
        .iter()
        .find(|item| item.media_id == media_id)
        .ok_or_else(|| DesktopError::Message("that video is not in the project".into()))?;
    if media.probe.is_none() {
        return Err(DesktopError::Message(
            "Probe the video before exporting.".into(),
        ));
    }
    Orchestrator.enqueue(&mut project, media_id, &crate::runtime::plan_export());
    store.save_project(&project, true)?;
    let project_id = project.project_id.clone();
    drop(store);
    let _ = index_project_media(state, &project_id);
    Ok(project)
}

pub fn ask_tippy(state: &AppState, project_id: Option<&str>, text: &str) -> crate::ai::TippyReply {
    log_line(
        &state.log_path,
        "info",
        "tippy composer submitted; no model was called",
    );
    if let Some(project_id) = project_id {
        let loaded = {
            let store = lock(&state.store);
            store.load_project(project_id)
        };
        if let Ok(project) = loaded {
            if let Some((message, hits)) =
                crate::speech::answer_question(&project.transcript.segments, text)
            {
                log_line(
                    &state.log_path,
                    "info",
                    "answered from the local transcript",
                );
                return crate::ai::TippyReply {
                    connected: false,
                    handled: true,
                    message,
                    hits: hits
                        .into_iter()
                        .map(|hit| crate::ai::TippyHit {
                            segment_id: hit.segment_id,
                            start_ms: hit.start_ms,
                            end_ms: hit.end_ms,
                            text: hit.text,
                        })
                        .collect(),
                };
            }
            if crate::shorts::asks_for_four_shorts(text) {
                return match queue_four_shorts(state, project_id) {
                    Ok((_project, message)) => {
                        log_line(
                            &state.log_path,
                            "info",
                            "queued local shorts; no model was called",
                        );
                        crate::ai::TippyReply {
                            connected: false,
                            handled: true,
                            message,
                            hits: Vec::new(),
                        }
                    }
                    Err(err) => crate::ai::TippyReply {
                        connected: false,
                        handled: true,
                        message: err.to_string(),
                        hits: Vec::new(),
                    },
                };
            }
            if let Some((message, start_ms, end_ms, moment_id)) =
                crate::scout::answer_best_clips(&project.moments, text)
            {
                log_line(
                    &state.log_path,
                    "info",
                    "answered from the local moment shortlist",
                );
                let hits = if moment_id.is_empty() {
                    Vec::new()
                } else {
                    vec![crate::ai::TippyHit {
                        segment_id: moment_id,
                        start_ms,
                        end_ms,
                        text: message.clone(),
                    }]
                };
                return crate::ai::TippyReply {
                    connected: false,
                    handled: true,
                    message,
                    hits,
                };
            }
        }
    }
    let reply = crate::ai::submit_tippy_message(text);
    crate::ai::TippyReply {
        handled: false,
        hits: Vec::new(),
        ..reply
    }
}

pub fn cancel_job(state: &AppState, project_id: &str, job_id: &str) -> DesktopResult<Project> {
    if let Some(flag) = lock(&state.cancels).get(job_id) {
        flag.store(true, Ordering::Relaxed);
    }
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    if let Some(job) = project.jobs.iter_mut().find(|job| job.job_id == job_id) {
        if !job.state.is_terminal() && job.state != JobState::Running {
            job.state = JobState::Cancelled;
            job.message = "Cancelled".into();
            job.completed_at = Some(now_iso());
        }
    }
    refresh_dependency_states(&mut project.jobs);
    project.touch();
    store.save_project(&project, true)?;
    Ok(project)
}

pub fn pause_job(state: &AppState, project_id: &str, job_id: &str) -> DesktopResult<Project> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let Some(index) = project.jobs.iter().position(|job| job.job_id == job_id) else {
        return Err(DesktopError::Message(
            "that task is not in the project".into(),
        ));
    };
    if project.jobs[index].state == JobState::Running {
        lock(&state.pauses).insert(job_id.to_string());
        if let Some(flag) = lock(&state.cancels).get(job_id) {
            flag.store(true, Ordering::Relaxed);
            return Ok(project);
        }
        lock(&state.pauses).remove(job_id);
    }
    if !crate::team::mark_paused(&mut project.jobs[index]) {
        return Ok(project);
    }
    refresh_dependency_states(&mut project.jobs);
    project.touch();
    store.save_project(&project, true)?;
    Ok(project)
}

pub fn resume_job(state: &AppState, project_id: &str, job_id: &str) -> DesktopResult<Project> {
    lock(&state.pauses).remove(job_id);
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let Some(index) = project.jobs.iter().position(|job| job.job_id == job_id) else {
        return Err(DesktopError::Message(
            "that task is not in the project".into(),
        ));
    };
    let job_type = project.jobs[index].job_type.clone();
    let media_id = project.jobs[index].media_id.clone();
    let job_state = project.jobs[index].state;
    refuse_if_job_restart_forbidden(&project, &media_id).map_err(|err| {
        DesktopError::Message(
            err.to_string()
                .replace("too large to retry", "too large to resume"),
        )
    })?;
    if job_message_forbids_restart(
        &project.jobs[index].message,
        &project.jobs[index].error,
    ) {
        return Err(DesktopError::Message(
            "This recording is too large to resume. Tippy will not reopen or process it.".into(),
        ));
    }
    let checkpoint_resume = matches!(job_state, JobState::Cancelled | JobState::Failed)
        && job_type == "canonical_vod_job";
    if checkpoint_resume {
        let media = project
            .media
            .iter()
            .find(|media| media.media_id == media_id)
            .cloned()
            .ok_or_else(|| DesktopError::Message("that video is not in the project".into()))?;
        match inspect_canonical_checkpoint(store.root(), project_id, &media) {
            CanonicalCheckpointGate::Recoverable { .. } => {}
            CanonicalCheckpointGate::IdentityMismatch => {
                return Err(DesktopError::Message(
                    "Saved analysis belongs to a different recording or engine identity. Tippy will not restart this recording.".into(),
                ));
            }
            CanonicalCheckpointGate::Corrupt => {
                return Err(DesktopError::Message(
                    "Saved checkpoint is unreadable. Tippy will not restart this recording.".into(),
                ));
            }
            CanonicalCheckpointGate::Missing => {
                return Err(DesktopError::Message(
                    "This analysis cannot resume (missing or incomplete checkpoint). Tippy will not restart the recording.".into(),
                ));
            }
        }
        let engine = crate::engine_pin::resolve_from_flags(&state.flags);
        if engine.loaded_root.is_some() && !engine.matches {
            return Err(DesktopError::Message(engine.refuse_message));
        }
    }
    // User authorization is the resume click; Guard admission is still required.
    // Never treat resume as an auto-restart after emergency/crash.
    if crate::runtime::is_intensive_discovery(&job_type) {
        let data_dir = store.root().to_path_buf();
        let snap = crate::guard::snapshot_dto(&crate::guard::load_state(&data_dir));
        if snap.emergency_active {
            return Err(DesktopError::Message(
                "Tippy Guard emergency is still active. Clear the emergency lock before resuming intensive work."
                    .into(),
            ));
        }
        if snap.restart_loop_blocked {
            return Err(DesktopError::Message(
                "Tippy Guard restart-loop lock is active. Intensive resume is blocked.".into(),
            ));
        }
        // Fresh Guard admit on every resume (paused, cancelled, or failed checkpoint).
        crate::guard::admit_media_spawn(&job_type).map_err(|err| {
            DesktopError::Message(format!(
                "Tippy Guard refused resume until resources clear: {err}"
            ))
        })?;
        crate::guard::reauthorize_canonical_session_if_unlocked(&data_dir).map_err(|err| {
            DesktopError::Message(format!(
                "Tippy Guard refused resume until canonical session is authorized: {err}"
            ))
        })?;
        crate::sidecar::mark_explicit_canonical_resume();
    }
    let dependencies_met = crate::jobs::dependencies_satisfied(&project.jobs, &project.jobs[index]);
    let marked = if checkpoint_resume {
        crate::team::mark_resumed_from_user_cancel(&mut project.jobs[index], dependencies_met)
    } else {
        crate::team::mark_resumed(&mut project.jobs[index], dependencies_met)
    };
    if !marked {
        return Ok(project);
    }
    if checkpoint_resume {
        record_action(
            &mut project,
            "resume_cancelled_checkpoint",
            json!({ "jobId": job_id, "mediaId": media_id }),
        );
    }
    refresh_dependency_states(&mut project.jobs);
    project.touch();
    store.save_project(&project, true)?;
    Ok(project)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CanonicalCheckpointGate {
    Recoverable { last_completed: i64 },
    Missing,
    Corrupt,
    IdentityMismatch,
}

fn normalize_media_path(path: &str) -> String {
    path.replace('/', "\\").to_ascii_lowercase()
}

fn checkpoint_identity_matches_media(identity: &serde_json::Value, media: &MediaAsset) -> bool {
    let stored_path = identity
        .get("sourcePath")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if stored_path.is_empty() {
        return false;
    }
    if normalize_media_path(stored_path) != normalize_media_path(&media.original_path) {
        return false;
    }
    let stored_size = identity.get("sizeBytes").and_then(|v| v.as_u64()).unwrap_or(0);
    let current_size = media_source_bytes(media);
    stored_size == 0 || current_size == 0 || stored_size == current_size
}

/// Durable checkpoint with completed windows, matching this recording.
/// Crash markers stay Guard-gated; they do not hide a valid checkpoint.
fn inspect_canonical_checkpoint(
    store_root: &std::path::Path,
    project_id: &str,
    media: &MediaAsset,
) -> CanonicalCheckpointGate {
    let work = crate::canonical::scanner_work_dir(store_root, project_id, &media.media_id);
    if !work.exists() {
        return CanonicalCheckpointGate::Missing;
    }
    let mut last_completed = -1_i64;
    let mut saw_checkpoint = false;
    let mut saw_corrupt = false;
    let mut saw_window = false;
    let mut identity_mismatch = false;
    for dir in crate::sidecar::resolve_intensive_artifact_dirs(&work) {
        let stage_path = dir.join("longform-stage.json");
        if let Ok(raw) = std::fs::read_to_string(&stage_path) {
            match serde_json::from_str::<serde_json::Value>(&raw) {
                Ok(value) => {
                    if let Some(index) = value.get("lastCompletedIndex").and_then(|v| v.as_i64()) {
                        last_completed = last_completed.max(index);
                    }
                }
                Err(_) => saw_corrupt = true,
            }
        }
        let cache = dir.join("analysis-cache");
        let Ok(entries) = std::fs::read_dir(&cache) else {
            continue;
        };
        for entry in entries.flatten() {
            let cache_dir = entry.path();
            if cache_dir.join("window-0.json").is_file() {
                saw_window = true;
            }
            let cp = cache_dir.join("longform-checkpoint.json");
            if !cp.is_file() {
                continue;
            }
            saw_checkpoint = true;
            let Ok(raw) = std::fs::read_to_string(&cp) else {
                saw_corrupt = true;
                continue;
            };
            let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) else {
                saw_corrupt = true;
                continue;
            };
            if let Some(identity) = value.get("identity") {
                if !checkpoint_identity_matches_media(identity, media) {
                    identity_mismatch = true;
                    continue;
                }
            }
            if let Some(index) = value.get("lastCompletedIndex").and_then(|v| v.as_i64()) {
                last_completed = last_completed.max(index);
            }
        }
    }
    if identity_mismatch {
        return CanonicalCheckpointGate::IdentityMismatch;
    }
    if last_completed >= 0 || saw_window {
        return CanonicalCheckpointGate::Recoverable { last_completed };
    }
    if saw_corrupt || saw_checkpoint {
        return CanonicalCheckpointGate::Corrupt;
    }
    CanonicalCheckpointGate::Missing
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LongformCheckpointProgressDto {
    pub last_completed_index: i64,
    pub window_count: i64,
    pub status: String,
    pub exit_reason: Option<String>,
    pub next_window_index: i64,
}

pub fn longform_checkpoint_progress(
    state: &AppState,
    project_id: &str,
    media_id: &str,
) -> DesktopResult<Option<LongformCheckpointProgressDto>> {
    let store = lock(&state.store);
    let work = crate::canonical::scanner_work_dir(store.root(), project_id, media_id);
    if !work.exists() {
        return Ok(None);
    }
    let mut last_completed = -1_i64;
    let mut window_count = 0_i64;
    let mut status = String::new();
    let mut exit_reason: Option<String> = None;
    for dir in crate::sidecar::resolve_intensive_artifact_dirs(&work) {
        let marker_path = dir.join("intensive-work.marker.json");
        if let Ok(raw) = std::fs::read_to_string(&marker_path) {
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(reason) = value.get("exitReason").and_then(|v| v.as_str()) {
                    exit_reason = Some(reason.to_string());
                }
            }
        }
        let stage_path = dir.join("longform-stage.json");
        if let Ok(raw) = std::fs::read_to_string(&stage_path) {
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(index) = value.get("lastCompletedIndex").and_then(|v| v.as_i64()) {
                    last_completed = last_completed.max(index);
                }
                if let Some(count) = value.get("windowCount").and_then(|v| v.as_i64()) {
                    window_count = window_count.max(count);
                }
                if let Some(st) = value.get("status").and_then(|v| v.as_str()) {
                    status = st.to_string();
                }
            }
        }
        let cache = dir.join("analysis-cache");
        if let Ok(entries) = std::fs::read_dir(&cache) {
            for entry in entries.flatten() {
                let cp = entry.path().join("longform-checkpoint.json");
                if let Ok(raw) = std::fs::read_to_string(&cp) {
                    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) {
                        if let Some(index) = value.get("lastCompletedIndex").and_then(|v| v.as_i64()) {
                            last_completed = last_completed.max(index);
                        }
                        if let Some(st) = value.get("status").and_then(|v| v.as_str()) {
                            if status.is_empty() {
                                status = st.to_string();
                            }
                        }
                    }
                }
            }
        }
    }
    if last_completed < 0 && window_count <= 0 && exit_reason.is_none() {
        return Ok(None);
    }
    Ok(Some(LongformCheckpointProgressDto {
        last_completed_index: last_completed,
        window_count,
        status,
        exit_reason,
        next_window_index: last_completed + 1,
    }))
}

const FORBIDDEN_OVERSIZED_MESSAGE: &str =
    "Cancelled — forbidden oversized recording; do not retry.";

fn media_source_bytes(media: &MediaAsset) -> u64 {
    if media.source_bytes > 0 {
        media.source_bytes
    } else {
        std::fs::metadata(&media.original_path)
            .map(|meta| meta.len())
            .unwrap_or(0)
    }
}

fn job_message_forbids_restart(message: &str, error: &Option<String>) -> bool {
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

fn media_has_sticky_forbid_restart(project: &Project, media_id: &str) -> bool {
    project.jobs.iter().any(|job| {
        job.media_id == media_id && job_message_forbids_restart(&job.message, &job.error)
    })
}

fn media_bytes_forbid_job_restart(project: &Project, media_id: &str) -> bool {
    project
        .media
        .iter()
        .find(|item| item.media_id == media_id)
        .is_some_and(|media| media_source_bytes(media) >= crate::resources::HEAVY_MEDIA_BYTES)
}

fn refuse_if_job_restart_forbidden(project: &Project, media_id: &str) -> DesktopResult<()> {
    if media_has_sticky_forbid_restart(project, media_id) || media_bytes_forbid_job_restart(project, media_id)
    {
        return Err(DesktopError::Message(
            "This recording is too large to retry. Tippy will not reopen or process it.".into(),
        ));
    }
    Ok(())
}

fn refuse_if_sticky_forbid_restart(project: &Project, media_id: &str) -> DesktopResult<()> {
    if media_has_sticky_forbid_restart(project, media_id) {
        return Err(DesktopError::Message(
            "This recording is too large to retry. Tippy will not reopen or process it.".into(),
        ));
    }
    Ok(())
}

fn cancel_jobs_forbidden_oversized(project: &mut Project) -> bool {
    let mut changed = false;
    for job in &mut project.jobs {
        if job.state.is_terminal() {
            continue;
        }
        job.state = JobState::Cancelled;
        job.error = None;
        job.message = FORBIDDEN_OVERSIZED_MESSAGE.into();
        changed = true;
    }
    changed
}

const PROVIDER_RECOVERY: &str = "recover-failed-temporal-v1";

/// An explicit continuation keeps the old job id, owner, media, cancellation
/// snapshot and scanner directory. No automatic recovery on project open.
pub fn recover_analysis_job(state: &AppState, project_id: &str, job_id: &str) -> Result<Project, String> {
    let data_dir = lock(&state.store).root().to_path_buf();
    let _ = crate::guard::reauthorize_canonical_session_if_unlocked(&data_dir);
    if !crate::guard::is_canonical_session_authorized() || !crate::canonical::readiness(&state.flags).can_run {
        return Err("Recovery needs an authorized canonical session".into());
    }
    crate::engine_pin::require_expected_engine(&state.flags)?;
    crate::guard::admit_media_spawn("canonical_vod_job")?;
    let store = lock(&state.store);
    let mut project = store.load_project(project_id).map_err(|e| e.to_string())?;
    if project.jobs.iter().any(|j| !j.state.is_terminal()) {
        return Err("Another task is active".into());
    }
    let index = project.jobs.iter().position(|j| j.job_id == job_id
        && j.job_type == "canonical_vod_job"
        && matches!(j.state, JobState::Cancelled | JobState::Failed)
        && j.subject_id.is_empty()).ok_or("Select an interrupted canonical job")?;
    let media_id = project.jobs[index].media_id.clone();
    refuse_if_job_restart_forbidden(&project, &media_id).map_err(|e| e.to_string())?;
    let root = crate::canonical::scanner_work_dir(store.root(), project_id, &media_id);
    if !root.join("jobs").is_dir() || job_message_forbids_restart(&project.jobs[index].message, &project.jobs[index].error) {
        return Err("No compatible recoverable work".into());
    }
    let job = &mut project.jobs[index];
    job.subject_id = PROVIDER_RECOVERY.into();
    job.state = JobState::Queued;
    job.completed_at = None;
    job.started_at = None;
    job.message = "Checking saved evidence before temporal recovery".into();
    record_version(&mut project, "Explicit checkpoint recovery");
    record_action(&mut project, "recover_analysis_job", json!({"jobId": job_id, "mediaId": media_id}));
    project.touch();
    store.save_project(&project, true).map_err(|e| e.to_string())?;
    Ok(project)
}

pub fn retry_job(state: &AppState, project_id: &str, job_id: &str) -> DesktopResult<Project> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let Some(index) = project.jobs.iter().position(|job| job.job_id == job_id) else {
        return Err(DesktopError::Message(
            "that task is not in the project".into(),
        ));
    };
    // Fail closed: never retry work against a forbidden oversized source (ED-031).
    // Metadata/stat only — do not open or decode the media.
    let media_id = project.jobs[index].media_id.clone();
    refuse_if_job_restart_forbidden(&project, &media_id)?;
    if job_message_forbids_restart(&project.jobs[index].message, &project.jobs[index].error) {
        return Err(DesktopError::Message(
            "This recording is too large to retry. Tippy will not reopen or process it.".into(),
        ));
    }
    if project.jobs[index].job_type == "canonical_vod_job" {
        let media = project
            .media
            .iter()
            .find(|media| media.media_id == media_id)
            .cloned();
        if let Some(media) = media {
            match inspect_canonical_checkpoint(store.root(), project_id, &media) {
                CanonicalCheckpointGate::Recoverable { .. } => {
                    drop(store);
                    return resume_job(state, project_id, job_id);
                }
                CanonicalCheckpointGate::IdentityMismatch | CanonicalCheckpointGate::Corrupt => {
                    return Err(DesktopError::Message(
                        "Canonical retry cannot restart this recording. Resume Analysis if a compatible checkpoint exists.".into(),
                    ));
                }
                CanonicalCheckpointGate::Missing => {
                    return Err(DesktopError::Message(
                        "Canonical retry cannot restart this recording. Resume Analysis if a compatible checkpoint exists.".into(),
                    ));
                }
            }
        }
    }
    if !crate::team::mark_retried(&mut project.jobs[index]) {
        return Ok(project);
    }
    refresh_dependency_states(&mut project.jobs);
    project.touch();
    store.save_project(&project, true)?;
    Ok(project)
}

struct Claimed {
    job_id: String,
    job_type: String,
    media_id: String,
    subject_id: String,
    input: PathBuf,
    duration_ms: u64,
    has_audio: bool,
    cancel: Arc<AtomicBool>,
}

pub fn run_pending(
    state: &AppState,
    project_id: &str,
    on_update: &mut dyn FnMut(&Project, &BusEvent),
) -> Result<(), String> {
    loop {
        let batch = match claim_batch(state, project_id) {
            Ok(batch) if batch.is_empty() => break,
            Ok(batch) => batch,
            Err(err) => return Err(err.to_string()),
        };
        for claimed in &batch {
            publish(state, project_id, &claimed.job_id, on_update);
        }
        let finished = if batch.len() == 1 {
            let claimed = &batch[0];
            let started = Instant::now();
            let outcome = crate::media::with_cancel(claimed.cancel.clone(), || {
                execute(state, project_id, claimed, on_update)
            });
            vec![(outcome, started.elapsed().as_secs_f64() * 1000.0)]
        } else {
            std::thread::scope(|scope| {
                let mut handles = Vec::new();
                for claimed in &batch {
                    handles.push(scope.spawn(|| {
                        let started = Instant::now();
                        let outcome = crate::media::with_cancel(claimed.cancel.clone(), || {
                            execute(state, project_id, claimed, &mut |_project, _event| {})
                        });
                        (outcome, started.elapsed().as_secs_f64() * 1000.0)
                    }));
                }
                handles
                    .into_iter()
                    .map(|handle| {
                        handle
                            .join()
                            .unwrap_or_else(|_| (Err("short worker stopped".into()), 0.0))
                    })
                    .collect()
            })
        };
        for (claimed, (outcome, elapsed_ms)) in batch.iter().zip(finished) {
            finalize(state, project_id, claimed, outcome, elapsed_ms);
            publish(state, project_id, &claimed.job_id, on_update);
        }
    }
    let _ = index_project_media(state, project_id);
    Ok(())
}

fn claim_batch(state: &AppState, project_id: &str) -> DesktopResult<Vec<Claimed>> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let data_dir = store.root().to_path_buf();
    let guard_snap = crate::guard::snapshot_dto(&crate::guard::load_state(&data_dir));
    let stalled = crate::guard::pause_stalled_jobs(&mut project);
    let mut changed = refresh_dependency_states(&mut project.jobs) || stalled > 0;
    let pressure = guard_snap.pressure_level.as_str();
    let elevated_defer = pressure == "elevated";
    if guard_snap.intensive_blocked || !guard_snap.processing_allowed {
        for job in &mut project.jobs {
            if crate::runtime::is_intensive_discovery(&job.job_type)
                && !job.state.is_terminal()
                && job.state != JobState::Paused
            {
                job.state = JobState::Paused;
                job.message =
                    "Tippy Guard blocked intensive work until manual resume.".into();
                changed = true;
            }
        }
    }
    let limit = if elevated_defer {
        1
    } else {
        crate::runtime::parallel_limit()
    };
    let indexes = crate::runtime::runnable_batch(&project.jobs, limit);
    let indexes: Vec<usize> = indexes
        .into_iter()
        .filter(|index| {
            let job_type = project.jobs[*index].job_type.as_str();
            if crate::runtime::is_intensive_discovery(job_type)
                && (guard_snap.intensive_blocked
                    || !guard_snap.processing_allowed
                    || elevated_defer
                    || matches!(pressure, "high" | "critical"))
            {
                return false;
            }
            true
        })
        .collect();
    if indexes.is_empty() {
        if changed {
            project.touch();
            store.save_project(&project, true)?;
        }
        return Ok(Vec::new());
    }
    let mut claimed = Vec::new();
    for index in indexes {
        let media_id = project.jobs[index].media_id.clone();
        let job_id = project.jobs[index].job_id.clone();
        let job_type = project.jobs[index].job_type.clone();
        let subject_id = project.jobs[index].subject_id.clone();
        let media = project.media.iter().find(|item| item.media_id == media_id);
        let input = media
            .map(|item| PathBuf::from(&item.original_path))
            .unwrap_or_default();
        let duration_ms = media
            .and_then(|item| item.probe.as_ref())
            .map(|probe| probe.duration_ms)
            .unwrap_or(0);
        let has_audio = media
            .and_then(|item| item.probe.as_ref())
            .map(ProbeInfo::has_audio)
            .unwrap_or(true);
        let cancel = Arc::new(AtomicBool::new(false));
        lock(&state.cancels).insert(job_id.clone(), cancel.clone());
        project.jobs[index].state = JobState::Running;
        project.jobs[index].started_at = Some(now_iso());
        project.jobs[index].message = running_message(&job_type).into();
        claimed.push(Claimed {
            job_id,
            job_type,
            media_id,
            subject_id,
            input,
            duration_ms,
            has_audio,
            cancel,
        });
    }
    project.touch();
    store.save_project(&project, true)?;
    Ok(claimed)
}

fn execute(
    state: &AppState,
    project_id: &str,
    claimed: &Claimed,
    on_update: &mut dyn FnMut(&Project, &BusEvent),
) -> Result<Execution, String> {
    let root = lock(&state.store).root().to_path_buf();
    let folder = derived_dir(&root, project_id, &claimed.media_id);
    let mut last_tick = Instant::now()
        .checked_sub(std::time::Duration::from_secs(1))
        .unwrap_or_else(Instant::now);
    let mut report = |fraction: f64| {
        if last_tick.elapsed() < std::time::Duration::from_millis(180) && fraction < 0.99 {
            return;
        }
        last_tick = Instant::now();
        if let Ok(store) = state.store.lock() {
            if let Ok(mut project) = store.load_project(project_id) {
                if let Some(job) = project
                    .jobs
                    .iter_mut()
                    .find(|job| job.job_id == claimed.job_id)
                {
                    job.progress = fraction;
                    job.message = running_message(&claimed.job_type).into();
                }
                project.touch();
                let _ = store.save_project(&project, false);
                let event = project
                    .jobs
                    .iter()
                    .find(|job| job.job_id == claimed.job_id)
                    .map(|job| BusEvent::job(project_id, job));
                drop(store);
                if let Some(event) = event {
                    on_update(&project, &event);
                }
            }
        }
    };
    match claimed.job_type.as_str() {
        "probe_media" => {
            // Reuse a valid prior probe for the same media to avoid repeated ffprobe I/O.
            // Drop the store lock before report() — holding it across report deadlocks
            // (report re-locks the same Mutex; if-let temporaries live for the whole block).
            let existing = lock(&state.store)
                .load_project(project_id)
                .ok()
                .and_then(|project| {
                    project
                        .media
                        .iter()
                        .find(|media| media.media_id == claimed.media_id)
                        .and_then(|media| media.probe.clone())
                });
            if let Some(existing) = existing {
                report(1.0);
                return Ok(Execution::Probe(existing));
            }
            let probe = state
                .engine
                .probe(&claimed.input)
                .map_err(|err| err.to_string())?;
            report(1.0);
            Ok(Execution::Probe(probe))
        }
        "create_proxy" => {
            let output = folder.join("proxy.mp4");
            if output.is_file() {
                report(1.0);
                return Ok(Execution::Proxy(output));
            }
            state
                .engine
                .create_proxy(
                    &claimed.input,
                    &output,
                    claimed.duration_ms,
                    claimed.has_audio,
                    &mut report,
                )
                .map_err(|err| err.to_string())?;
            Ok(Execution::Proxy(output))
        }
        "create_preview_window" => {
            let subject_start =
                crate::preview_window_cache::parse_preview_subject_id(&claimed.subject_id);
            let fallback_start = lock(&state.store)
                .load_project(project_id)
                .ok()
                .and_then(|project| {
                    project
                        .media
                        .iter()
                        .find(|media| media.media_id == claimed.media_id)
                        .map(|media| media.preview_window_start_ms)
                })
                .unwrap_or(0);
            let start_ms = align_preview_window_start(
                subject_start.unwrap_or(fallback_start),
                claimed.duration_ms,
            );
            let window_ms = crate::runtime::PREVIEW_WINDOW_MS.min(claimed.duration_ms.max(1_000));
            let output = crate::preview_window_cache::preview_window_output_path(
                &folder,
                start_ms,
                claimed.duration_ms,
            );
            if output.is_file() {
                // Rebuild this offset (stale or partial).
                let _ = std::fs::remove_file(&output);
            }
            state
                .engine
                .create_preview_window(
                    &claimed.input,
                    &output,
                    start_ms,
                    window_ms,
                    claimed.has_audio,
                    &mut report,
                )
                .map_err(|err| err.to_string())?;
            Ok(Execution::PreviewWindow {
                path: output,
                start_ms,
            })
        }
        "extract_audio" => {
            if !claimed.has_audio {
                report(1.0);
                return Ok(Execution::Audio { path: None, peaks: Vec::new() });
            }
            let output = folder.join("audio.wav");
            if output.is_file() {
                let peaks = waveform_peaks(&output, 96).map_err(|err| err.to_string())?;
                report(1.0);
                return Ok(Execution::Audio {
                    path: Some(output),
                    peaks,
                });
            }
            state
                .engine
                .extract_audio_with_progress(
                    &claimed.input,
                    &output,
                    claimed.duration_ms,
                    &mut report,
                )
                .map_err(|err| err.to_string())?;
            let peaks = waveform_peaks(&output, 96).map_err(|err| err.to_string())?;
            report(1.0);
            Ok(Execution::Audio {
                path: Some(output),
                peaks,
            })
        }
        "create_thumbnail" => {
            let output = folder.join("thumb.png");
            if output.is_file() {
                report(1.0);
                return Ok(Execution::Thumbnail(output));
            }
            let at = if claimed.duration_ms > 500 { 400 } else { 0 };
            state
                .engine
                .create_thumbnail(&claimed.input, &output, at)
                .map_err(|err| err.to_string())?;
            report(1.0);
            Ok(Execution::Thumbnail(output))
        }
        "detect_scenes" => {
            let scenes = state
                .engine
                .detect_scenes(&claimed.input, claimed.duration_ms)
                .map_err(|err| err.to_string())?;
            let mut stored = Vec::new();
            for (index, mut scene) in scenes.into_iter().take(8).enumerate() {
                let output = folder.join(format!("scene-{index}.png"));
                if state
                    .engine
                    .create_thumbnail(&claimed.input, &output, scene.start_ms)
                    .is_ok()
                {
                    scene.thumbnail_path = Some(output.display().to_string());
                }
                stored.push(scene);
                report((index as f64 + 1.0) / 8.0);
            }
            Ok(Execution::Scenes(stored))
        }
        "detect_silence" => {
            if !claimed.has_audio {
                report(1.0);
                return Ok(Execution::Silences(Vec::new()));
            }
            let audio = stored_path(state, project_id, &claimed.media_id, true)?;
            let silences = state
                .engine
                .detect_silence(&audio, claimed.duration_ms)
                .map_err(|err| err.to_string())?;
            report(1.0);
            Ok(Execution::Silences(silences))
        }
        "transcribe_media" => {
            if !claimed.has_audio {
                report(1.0);
                return Ok(Execution::Transcript(Vec::new()));
            }
            let speech_wav = folder.join("speech.wav");
            state
                .engine
                .extract_speech(&claimed.input, &speech_wav)
                .map_err(|err| err.to_string())?;
            let utterances = state
                .speech
                .transcribe(&speech_wav)
                .map_err(|err| err.to_string())?;
            report(1.0);
            Ok(Execution::Transcript(crate::speech::segments_from(
                utterances,
            )))
        }
        "scout_moments" => {
            if crate::canonical::uses_canonical_import(&state.flags)
                || crate::guard::canonical_scout_fallback_forbidden()
            {
                return Err(
                    "Rust Moment Scout is disabled while canonical intelligence is required for this session; use the canonical scanner job."
                        .into(),
                );
            }
            let material = load_scout_material(state, project_id, &claimed.media_id)?;
            let mut moments = crate::scout::rank_moments(&crate::scout::ScoutInput {
                media_id: &claimed.media_id,
                duration_ms: material.duration_ms,
                segments: &material.segments,
                scenes: &material.scenes,
                silences: &material.silences,
                waveform: &material.waveform,
            });
            let total = moments.len().max(1);
            for (index, moment) in moments.iter_mut().enumerate() {
                let output = folder.join(format!("moment-{index}.png"));
                let at = moment.start_ms.min(material.duration_ms.saturating_sub(1));
                if state
                    .engine
                    .create_thumbnail(&claimed.input, &output, at)
                    .is_ok()
                {
                    moment.preview_path = Some(output.display().to_string());
                }
                report((index as f64 + 1.0) / total as f64);
            }
            Ok(Execution::Moments(moments))
        }
        "canonical_vod_job" => {
            run_canonical_vod_job(state, project_id, &claimed, folder, &mut report)
        }
        "create_short" => {
            let built = build_short_sequences(state, project_id, &claimed.subject_id)?;
            let mut original = built.original;
            let mut tippy = built.tippy;
            let original_output = folder.join(format!("short-{}.mp4", original.sequence_id));
            let tippy_output = folder.join(format!("short-{}.mp4", tippy.sequence_id));
            // Shared editorial clips: join once, then H.264 + captions per aspect.
            render_short_pair(state, project_id, claimed, &original, &tippy, &original_output, &tippy_output, &mut report)?;
            original.preview_path = Some(original_output.display().to_string());
            tippy.preview_path = Some(tippy_output.display().to_string());
            report(1.0);
            Ok(Execution::Shorts(vec![original, tippy]))
        }
        "refresh_short" => {
            let sequence = load_sequence(state, project_id, &claimed.subject_id)?;
            let output = folder.join(format!("short-{}.mp4", sequence.sequence_id));
            render_current(state, claimed, &sequence, &output, &mut report)?;
            report(1.0);
            Ok(Execution::Preview {
                sequence_id: sequence.sequence_id,
                path: output,
            })
        }
        "export_short" => {
            let sequence = load_sequence(state, project_id, &claimed.subject_id)?;
            let output = root
                .join("projects")
                .join(project_id)
                .join("derived")
                .join("exports")
                .join(format!("{}.mp4", sequence.sequence_id));
            render_current(state, claimed, &sequence, &output, &mut report)?;
            Ok(Execution::Export {
                path: output,
                sequence_id: sequence.sequence_id,
            })
        }
        "create_export" => {
            let output = root
                .join("projects")
                .join(project_id)
                .join("derived")
                .join("exports")
                .join(format!("{}.mp4", claimed.job_id));
            state
                .engine
                .export_video(
                    &claimed.input,
                    &output,
                    claimed.duration_ms,
                    claimed.has_audio,
                    &mut report,
                )
                .map_err(|err| err.to_string())?;
            Ok(Execution::Export {
                path: output,
                sequence_id: String::new(),
            })
        }
        "package_content" => {
            let project = lock(&state.store)
                .load_project(project_id)
                .map_err(|err| err.to_string())?;
            let sequences = goal_sequences(&project, &claimed.job_id);
            let drafts = crate::team::draft_packages(&sequences, &project.moments);
            log_line(
                &state.log_path,
                "info",
                "packaged locally; no model was called",
            );
            report(1.0);
            Ok(Execution::Package(drafts))
        }
        "qa_content" => {
            let project = lock(&state.store)
                .load_project(project_id)
                .map_err(|err| err.to_string())?;
            let sequences = goal_sequences(&project, &claimed.job_id);
            let findings = crate::team::draft_findings(&sequences, |sequence| {
                sequence
                    .preview_path
                    .as_ref()
                    .is_some_and(|path| Path::new(path).is_file())
            });
            log_line(
                &state.log_path,
                "info",
                "checked shorts locally; no model was called",
            );
            report(1.0);
            Ok(Execution::Qa(findings))
        }
        other => Err(format!(
            "{other} is registered but not running in this phase"
        )),
    }
}

enum Execution {
    Probe(ProbeInfo),
    Proxy(PathBuf),
    PreviewWindow { path: PathBuf, start_ms: u64 },
    Audio { path: Option<PathBuf>, peaks: Vec<f32> },
    Thumbnail(PathBuf),
    Scenes(Vec<crate::media::SceneSpan>),
    Silences(Vec<crate::media::SilenceSpan>),
    Transcript(Vec<crate::project::TranscriptSegment>),
    Moments(Vec<crate::project::Moment>),
    Shorts(Vec<Sequence>),
    Preview { sequence_id: String, path: PathBuf },
    Export { path: PathBuf, sequence_id: String },
    Package(Vec<crate::project::PackageDraft>),
    Qa(Vec<crate::project::QaFinding>),
}

struct ScoutMaterial {
    duration_ms: u64,
    segments: Vec<crate::project::TranscriptSegment>,
    scenes: Vec<crate::media::SceneSpan>,
    silences: Vec<crate::media::SilenceSpan>,
    waveform: Vec<f32>,
}

fn load_scout_material(
    state: &AppState,
    project_id: &str,
    media_id: &str,
) -> Result<ScoutMaterial, String> {
    let store = lock(&state.store);
    let project = store
        .load_project(project_id)
        .map_err(|err| err.to_string())?;
    let media = project
        .media
        .iter()
        .find(|item| item.media_id == media_id)
        .ok_or_else(|| "that video is not in the project".to_string())?;
    let duration_ms = media
        .probe
        .as_ref()
        .map(|probe| probe.duration_ms)
        .unwrap_or(0);
    Ok(ScoutMaterial {
        duration_ms,
        segments: project.transcript.segments.clone(),
        scenes: media.scenes.clone(),
        silences: media.silences.clone(),
        waveform: media.waveform.clone(),
    })
}

fn stored_path(
    state: &AppState,
    project_id: &str,
    media_id: &str,
    audio: bool,
) -> Result<PathBuf, String> {
    let store = lock(&state.store);
    let project = store
        .load_project(project_id)
        .map_err(|err| err.to_string())?;
    let media = project
        .media
        .iter()
        .find(|item| item.media_id == media_id)
        .ok_or_else(|| "that video is not in the project".to_string())?;
    let path = if audio {
        media.audio_path.clone()
    } else {
        media.proxy_path.clone()
    };
    path.map(PathBuf::from)
        .ok_or_else(|| "the audio pass has not finished".to_string())
}

fn finalize(
    state: &AppState,
    project_id: &str,
    claimed: &Claimed,
    outcome: Result<Execution, String>,
    elapsed_ms: f64,
) {
    let store = lock(&state.store);
    let Ok(mut project) = store.load_project(project_id) else {
        return;
    };
    let cancelled = claimed.cancel.load(Ordering::Relaxed)
        || matches!(outcome.as_ref(), Err(message) if message == "cancelled");
    let transcribed = !cancelled && claimed.job_type == "transcribe_media" && outcome.is_ok();
    let made_short = !cancelled && claimed.job_type == "create_short" && outcome.is_ok();
    let moment_count = match outcome.as_ref() {
        Ok(Execution::Moments(moments)) if !cancelled => moments.len(),
        _ => 0,
    };
    let Some(index) = project
        .jobs
        .iter()
        .position(|job| job.job_id == claimed.job_id)
    else {
        return;
    };
    let pause_requested = lock(&state.pauses).remove(&claimed.job_id);
    let result_line = match outcome.as_ref() {
        Ok(Execution::Package(drafts)) => drafts
            .iter()
            .map(|draft| draft.title.clone())
            .collect::<Vec<_>>()
            .join(" · "),
        Ok(Execution::Qa(findings)) => findings
            .iter()
            .map(|finding| finding.summary.clone())
            .collect::<Vec<_>>()
            .join(" "),
        _ => String::new(),
    };
    if cancelled && pause_requested {
        project.jobs[index].state = JobState::Paused;
        project.jobs[index].message = "Paused".into();
        project.jobs[index].error = None;
        project.jobs[index].completed_at = None;
    } else if cancelled {
        project.jobs[index].state = JobState::Cancelled;
        project.jobs[index].message = "Cancelled".into();
        project.jobs[index].error = None;
        project.jobs[index].completed_at = Some(now_iso());
    } else {
        match outcome {
            Ok(execution) => {
                let probed_duration = match &execution {
                    Execution::Probe(probe) => Some(probe.duration_ms),
                    _ => None,
                };
                apply_execution(&mut project, &claimed.media_id, execution);
                if claimed.job_type == "canonical_vod_job" {
                    let scanner_work = crate::canonical::scanner_work_dir(
                        store.root(),
                        project_id,
                        &claimed.media_id,
                    );
                    crate::canonical::copy_canonical_highlights_after_mapping(
                        &mut project,
                        &scanner_work,
                    );
                }
                project.jobs[index].state = JobState::Completed;
                project.jobs[index].progress = 1.0;
                project.jobs[index].message = if result_line.is_empty() {
                    "Done".into()
                } else {
                    result_line
                };
                project.jobs[index].error = None;
                project.jobs[index].completed_at = Some(now_iso());
                if let Some(duration_ms) = probed_duration {
                    let guard = crate::guard::snapshot_dto(&crate::guard::load_state(store.root()));
                    let memory = {
                        let cached = crate::resources::cached_host_metrics();
                        if cached.memory_measured {
                            cached.memory_percent
                        } else {
                            crate::resources::read_host_metrics().memory_percent
                        }
                    };
                    let profile = guard.profile.clone();
                    let admitted = crate::runtime::admit_discovery_after_probe(
                        &mut project,
                        duration_ms,
                        memory,
                        guard.intensive_blocked || !guard.processing_allowed,
                        &profile,
                    );
                    log_line(
                        &state.log_path,
                        "info",
                        &format!(
                            "{project_id} discovery admission after probe duration_ms={duration_ms} memory={memory:?} admitted={admitted}"
                        ),
                    );
                }
                record_action(
                    &mut project,
                    &claimed.job_type,
                    json!({ "jobId": claimed.job_id, "mediaId": claimed.media_id }),
                );
                if claimed.job_type == "create_export" {
                    record_version(&mut project, "Exported video");
                }
                if claimed.job_type == "transcribe_media" {
                    record_version(&mut project, "Transcribed video");
                }
                if claimed.job_type == "scout_moments" {
                    record_version(&mut project, "Scouted moments");
                }
                if claimed.job_type == "canonical_vod_job" {
                    record_version(&mut project, "Canonical VOD intelligence");
                }
                if claimed.job_type == "create_short" {
                    record_version(&mut project, "Created a Short");
                }
                if claimed.job_type == "export_short" {
                    record_version(&mut project, "Exported a Short");
                }
                if claimed.job_type == "package_content" {
                    record_version(&mut project, "Prepared a title and hook");
                }
                if claimed.job_type == "qa_content" {
                    record_version(&mut project, "Checked the Shorts");
                }
            }
            Err(message) => {
                project.jobs[index].state = JobState::Failed;
                project.jobs[index].error = Some(trim_message(&message));
                project.jobs[index].message = "Failed".into();
                project.jobs[index].completed_at = Some(now_iso());
            }
        }
    }
    refresh_dependency_states(&mut project.jobs);
    project.touch();
    let _ = store.save_project(&project, true);
    drop(store);
    lock(&state.cancels).remove(&claimed.job_id);
    if let Ok(meter) = state.meter.lock() {
        let _ = meter.record(CostEntry {
            project_id: project_id.into(),
            kind: "local_process_ms".into(),
            amount: elapsed_ms,
            at: now_iso(),
        });
        if claimed.job_type == "create_export" {
            let _ = meter.record(CostEntry {
                project_id: project_id.into(),
                kind: "export".into(),
                amount: 1.0,
                at: now_iso(),
            });
        }
        if transcribed {
            let _ = meter.record(CostEntry {
                project_id: project_id.into(),
                kind: "transcription_ms".into(),
                amount: claimed.duration_ms as f64,
                at: now_iso(),
            });
        }
        if moment_count > 0 {
            let _ = meter.record(CostEntry {
                project_id: project_id.into(),
                kind: "moments".into(),
                amount: moment_count as f64,
                at: now_iso(),
            });
        }
        if made_short {
            let _ = meter.record(CostEntry {
                project_id: project_id.into(),
                kind: "shorts".into(),
                amount: 1.0,
                at: now_iso(),
            });
        }
    }
    log_line(
        &state.log_path,
        "info",
        &format!("{project_id} {} finished", claimed.job_type),
    );
}

fn apply_execution(project: &mut Project, media_id: &str, execution: Execution) {
    match execution {
        Execution::Probe(probe) => {
            let duration = probe.duration_ms;
            if let Some(media) = project
                .media
                .iter_mut()
                .find(|item| item.media_id == media_id)
            {
                media.probe = Some(probe);
            }
            for sequence in &mut project.sequences {
                for clip in &mut sequence.clips {
                    if clip.media_id == media_id && clip.end_ms == 0 {
                        clip.end_ms = duration;
                    }
                }
                crate::editor::materialize(sequence, media_id, duration);
            }
        }
        Execution::Proxy(path) => {
            if let Some(media) = project
                .media
                .iter_mut()
                .find(|item| item.media_id == media_id)
            {
                media.proxy_path = Some(path.display().to_string());
            }
        }
        Execution::PreviewWindow { path, start_ms } => {
            if let Some(media) = project
                .media
                .iter_mut()
                .find(|item| item.media_id == media_id)
            {
                let activate = media.preview_window_start_ms == start_ms;
                let _ = crate::preview_window_cache::install_preview_window(
                    media,
                    path,
                    start_ms,
                    crate::preview_window_cache::now_ms(),
                    activate,
                    crate::preview_window_cache::PREVIEW_WINDOW_CACHE_CAP,
                );
            }
        }
        Execution::Audio { path, peaks } => {
            if let Some(media) = project
                .media
                .iter_mut()
                .find(|item| item.media_id == media_id)
            {
                media.audio_path = path.map(|path| path.display().to_string());
                media.waveform = peaks;
            }
        }
        Execution::Thumbnail(path) => {
            if let Some(media) = project
                .media
                .iter_mut()
                .find(|item| item.media_id == media_id)
            {
                media.thumbnail_path = Some(path.display().to_string());
            }
        }
        Execution::Scenes(scenes) => {
            if let Some(media) = project
                .media
                .iter_mut()
                .find(|item| item.media_id == media_id)
            {
                media.scenes = scenes;
            }
        }
        Execution::Silences(silences) => {
            if let Some(media) = project
                .media
                .iter_mut()
                .find(|item| item.media_id == media_id)
            {
                media.silences = silences;
            }
        }
        Execution::Transcript(segments) => {
            project.transcript.media_id = media_id.into();
            project.transcript.segments = segments;
        }
        Execution::Moments(moments) => {
            project.moments.retain(|moment| moment.media_id != media_id);
            project.moments.extend(moments);
        }
        Execution::Shorts(sequences) => {
            let moment_ids: Vec<String> = sequences
                .iter()
                .map(|sequence| sequence.moment_id.clone())
                .filter(|moment_id| !moment_id.is_empty())
                .collect();
            project.sequences.retain(|sequence| {
                sequence.moment_id.is_empty()
                    || !moment_ids
                        .iter()
                        .any(|moment_id| moment_id == &sequence.moment_id)
            });
            for sequence in &sequences {
                let Some(path) = sequence.preview_path.as_ref() else {
                    continue;
                };
                let already = project
                    .exports
                    .iter()
                    .any(|export| export.path == *path);
                if already {
                    continue;
                }
                project.exports.push(ExportRecord {
                    export_id: new_id("exp"),
                    media_id: media_id.into(),
                    path: path.clone(),
                    created_at: now_iso(),
                    sequence_id: sequence.sequence_id.clone(),
                });
            }
            project.sequences.extend(sequences);
        }
        Execution::Preview { sequence_id, path } => {
            if let Some(sequence) = project
                .sequences
                .iter_mut()
                .find(|sequence| sequence.sequence_id == sequence_id)
            {
                sequence.preview_path = Some(path.display().to_string());
            }
        }
        Execution::Export { path, sequence_id } => {
            project.exports.push(ExportRecord {
                export_id: new_id("exp"),
                media_id: media_id.into(),
                path: path.display().to_string(),
                created_at: now_iso(),
                sequence_id,
            });
        }
        Execution::Package(_) | Execution::Qa(_) => {}
    }
}

fn goal_sequences(project: &Project, job_id: &str) -> Vec<Sequence> {
    let moment_ids = moment_ids_for(project, job_id);
    project
        .sequences
        .iter()
        .filter(|sequence| {
            sequence.variation == crate::shorts::VARIATION_TIPPY
                && moment_ids
                    .iter()
                    .any(|moment_id| moment_id == &sequence.moment_id)
        })
        .cloned()
        .collect()
}

fn moment_ids_for(project: &Project, job_id: &str) -> Vec<String> {
    let Some(job) = project.jobs.iter().find(|job| job.job_id == job_id) else {
        return Vec::new();
    };
    let mut ids = Vec::new();
    let mut pending = job.dependencies.clone();
    while let Some(dependency_id) = pending.pop() {
        let Some(parent) = project.jobs.iter().find(|job| job.job_id == dependency_id) else {
            continue;
        };
        if parent.job_type == "create_short" && !parent.subject_id.is_empty() {
            if !ids.contains(&parent.subject_id) {
                ids.push(parent.subject_id.clone());
            }
        } else {
            pending.extend(parent.dependencies.clone());
        }
    }
    ids
}

fn publish(
    state: &AppState,
    project_id: &str,
    job_id: &str,
    on_update: &mut dyn FnMut(&Project, &BusEvent),
) {
    let Ok(store) = state.store.lock() else {
        return;
    };
    let Ok(project) = store.load_project(project_id) else {
        return;
    };
    let Some(job) = project.jobs.iter().find(|job| job.job_id == job_id) else {
        return;
    };
    let event = BusEvent::job(project_id, job);
    drop(store);
    on_update(&project, &event);
}

fn running_message(job_type: &str) -> &'static str {
    match job_type {
        "probe_media" => "Reading media",
        "create_proxy" => "Creating proxy",
        "create_preview_window" => "Preparing preview window",
        "extract_audio" => "Building waveform",
        "create_thumbnail" => "Creating thumbnail",
        "detect_scenes" => "Detecting scenes",
        "detect_silence" => "Detecting silence",
        "transcribe_media" => "Transcribing",
        "scout_moments" => "Finding moments",
        "canonical_vod_job" => "Canonical intelligence",
        "create_short" => "Making a Short",
        "refresh_short" => "Updating the Short",
        "export_short" => "Exporting a Short",
        "create_export" => "Exporting",
        "package_content" => "Writing a title and hook",
        "qa_content" => "Checking the Short",
        _ => "Working",
    }
}

fn trim_message(message: &str) -> String {
    let trimmed = message.trim();
    if trimmed.chars().count() <= 500 {
        return trimmed.to_string();
    }
    trimmed.chars().take(500).collect()
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|err| err.into_inner())
}

pub fn ingest_scanner_job(state: &AppState, job: &crate::scanner_library::ScannerJob) -> DesktopResult<()> {
    let rows = crate::scanner_library::load_encounters(job)?;
    let ids: Vec<_> = rows.iter().map(|row| row.id.clone()).collect();
    let assets = crate::scanner_library::director_assets(&job.root, &ids).into_iter()
        .filter_map(|(id, path)| state.engine.probe(&path).ok()
            .map(|probe| (id, path.to_string_lossy().into_owned(), probe))).collect();
    lock(&state.library).ingest_scanner(&job.source.to_string_lossy(), rows, assets)
}

fn run_canonical_vod_job(
    state: &AppState,
    project_id: &str,
    claimed: &Claimed,
    _folder: PathBuf,
    report: &mut dyn FnMut(f64),
) -> Result<Execution, String> {
    let ready = crate::canonical::readiness(&state.flags);
    if !ready.can_run {
        return Err(format!(
            "Canonical VOD intelligence is not ready: {}",
            ready.reasons.join("; ")
        ));
    }
    // Fail fast when the loaded engine worktree HEAD ≠ ENGINE_PIN (DF-86e pin drift).
    let _engine = crate::engine_pin::require_expected_engine(&state.flags)?;
    let cli = ready
        .scanner_cli
        .clone()
        .ok_or_else(|| "scanner_cli_missing".to_string())?;
    let store = lock(&state.store);
    let project = store
        .load_project(project_id)
        .map_err(|err| err.to_string())?;
    if media_bytes_forbid_job_restart(&project, &claimed.media_id) || claimed.subject_id.starts_with("bounded_first_") {
        bounded_first::admit(&project, &claimed.media_id, store.root(), Some(&claimed.job_id))?;
    }
    let owner = project.owner_id.clone();
    let out_dir = crate::canonical::scanner_work_dir(store.root(), project_id, &claimed.media_id);
    drop(store);
    std::fs::create_dir_all(&out_dir).map_err(|err| err.to_string())?;
    // Refuse concurrent Scout: import plan already excludes it; double-check live jobs.
    {
        let store = lock(&state.store);
        let project = store
            .load_project(project_id)
            .map_err(|err| err.to_string())?;
        let scout_live = project.jobs.iter().any(|job| {
            !job.state.is_terminal()
                && matches!(
                    job.job_type.as_str(),
                    "scout_moments" | "transcribe_media"
                )
        });
        if scout_live {
            return Err(
                "Refusing canonical scanner while Rust Scout/transcription jobs are still active."
                    .into(),
            );
        }
    }
    let args = crate::canonical::job_argv(
        &cli,
        Path::new(&claimed.input),
        &out_dir,
        &owner,
        0,
    );
    // Guard admission happens inside sidecar::start for job.
    let recovery = claimed.subject_id == PROVIDER_RECOVERY;
    let explicit_resume = crate::sidecar::take_explicit_canonical_resume();
    let sidecar_id = if recovery {
        crate::sidecar::start_recovery(&args, &claimed.job_id)?
    } else if explicit_resume {
        crate::sidecar::start_explicit_resume("node", &args)?
    } else {
        crate::sidecar::start("node", &args)?
    };
    report(0.05);
    let cancel_key = claimed.job_id.clone();
    let wait_id = sidecar_id.clone();
    let wait_result = std::thread::spawn(move || crate::sidecar::wait(&wait_id));
    while !wait_result.is_finished() {
        if lock(&state.cancels)
            .get(&cancel_key)
            .map(|flag| flag.load(Ordering::Acquire))
            .unwrap_or(false)
        {
            // Patch cancel marker + checkpoint before hard-kill (DF-86d resume must not crash-recover).
            crate::sidecar::mark_scanner_job_user_cancelled(&out_dir);
            let _ = crate::sidecar::cancel(&sidecar_id);
            let _ = wait_result.join();
            return Err("Cancelled".into());
        }
        if crate::sidecar::progress(&sidecar_id).is_some() {
            report(0.45);
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    let sidecar_result = wait_result
        .join()
        .map_err(|_| "sidecar_failed".to_string())?;
    let scanner = crate::scanner_library::ScannerJob {
        source: PathBuf::from(&claimed.input),
        root: out_dir.clone(),
        owner,
        audio_track: 0,
    };
    if recovery {
        // Never promote stale downstream results after a failed recovery.
        sidecar_result.as_ref().map_err(|err| err.clone())?;
    }
    // Find AI must keep intelligence even when Director preview / sidecar exits non-zero.
    let salvage = match &sidecar_result {
        Ok(_) => None,
        Err(err) => Some(err.clone()),
    };
    report(0.85);
    let rows = match crate::scanner_library::load_encounters(&scanner) {
        Ok(rows) => {
            let _ = ingest_scanner_job(state, &scanner);
            rows
        }
        Err(load_err) => {
            return Err(match salvage {
                Some(sidecar_err) => format!(
                    "{sidecar_err}; also could not salvage intelligence ({load_err})"
                ),
                None => load_err.to_string(),
            });
        }
    };
    if rows.is_empty() {
        if let Some(sidecar_err) = salvage {
            return Err(sidecar_err);
        }
        return Err("Canonical scanner finished without recoverable moments".into());
    }
    if let Some(sidecar_err) = &salvage {
        log_line(
            &state.log_path,
            "warn",
            &format!(
                "{project_id} canonical_vod_job sidecar failed ({sidecar_err}); salvaged {} intelligence rows without Director encode",
                rows.len()
            ),
        );
    }
    let moments = crate::canonical::moments_from_encounters(&claimed.media_id, &rows);
    if let Some(segments) = crate::canonical::transcript_segments_from_scanner_work(&out_dir) {
        let mut store = lock(&state.store);
        let mut project = store
            .load_project(project_id)
            .map_err(|err| err.to_string())?;
        project.transcript.media_id = claimed.media_id.clone();
        project.transcript.segments = segments;
        store
            .save_project(&project, true)
            .map_err(|err| err.to_string())?;
    }
    report(1.0);
    Ok(Execution::Moments(moments))
}

/// Persist moments from an already-written scanner job dir (no Whisper/OCR/SigLIP/Qwen rerun).
pub fn recover_canonical_moments(
    state: &AppState,
    project_id: &str,
    media_id: &str,
) -> DesktopResult<Project> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let media = project
        .media
        .iter()
        .find(|item| item.media_id == media_id)
        .ok_or_else(|| DesktopError::Message("that video is not in the project".into()))?
        .clone();
    let owner = project.owner_id.clone();
    let out_dir = crate::canonical::scanner_work_dir(store.root(), project_id, media_id);
    drop(store);
    let scanner = crate::scanner_library::ScannerJob {
        source: PathBuf::from(&media.original_path),
        root: out_dir.clone(),
        owner,
        audio_track: 0,
    };
    let _ = ingest_scanner_job(state, &scanner);
    let rows = crate::scanner_library::load_encounters(&scanner)?;
    let moments = crate::canonical::moments_from_encounters(media_id, &rows);
    if moments.is_empty() {
        return Err(DesktopError::Message(
            "No recoverable Recommended/Needs Review moments in scanner intelligence artifacts"
                .into(),
        ));
    }
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    project.moments.retain(|moment| moment.media_id != media_id);
    project.moments.extend(moments);
    crate::canonical::copy_canonical_highlights_after_mapping(&mut project, &out_dir);
    // Mark failed canonical job completed-from-salvage so UI stops showing Failed.
    for job in project.jobs.iter_mut() {
        if job.media_id == media_id
            && job.job_type == "canonical_vod_job"
            && matches!(job.state, JobState::Failed)
        {
            job.state = JobState::Completed;
            job.progress = 1.0;
            job.error = None;
            job.message = "Recovered intelligence without Director encode".into();
        }
    }
    let _ = hydrate_webcam_geometry_from_scanner(&mut project, store.root());
    store.save_project(&project, true)?;
    drop(store);
    if hydrate_webcam_geometry_from_library(state, &mut project) {
        lock(&state.store).save_project(&project, true)?;
    }
    log_line(
        &state.log_path,
        "info",
        &format!(
            "{project_id} recovered {} moments for {media_id} from scanner intelligence (no provider rerun)",
            project
                .moments
                .iter()
                .filter(|moment| moment.media_id == media_id)
                .count()
        ),
    );
    Ok(project)
}

#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssemblyLayout {
    layout: String,
    facecam: String,
    gameplay: String,
    #[serde(default)]
    placement_mode: Option<String>,
    #[serde(default)]
    webcam_placement: Option<String>,
    #[serde(default)]
    camera_shape: Option<String>,
    camera_size: Option<f64>,
    camera_x: Option<f64>,
    camera_y: Option<f64>,
    caption_font: Option<String>,
    caption_color: Option<String>,
    caption_position: Option<String>,
    caption_outline: Option<f64>,
    caption_shadow: Option<f64>,
    audio_gain: Option<f64>,
    audio_muted: Option<bool>,
    fade_in_ms: Option<f64>,
    fade_out_ms: Option<f64>,
    audio_track: Option<u32>,
    camera_source: Option<serde_json::Value>,
    audio_source: Option<serde_json::Value>,
}

struct DirectorRun<'a> {
    state: &'a AppState,
    key: String,
    cancelled: Arc<AtomicBool>,
}

impl<'a> DirectorRun<'a> {
    fn start(state: &'a AppState, project_id: &str) -> DesktopResult<Self> {
        let key = format!("director:{project_id}");
        let mut active = lock(&state.cancels);
        if active.contains_key(&key) {
            return Err(DesktopError::Message("A Director render is already running for this project.".into()));
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        active.insert(key.clone(), Arc::clone(&cancelled));
        Ok(Self { state, key, cancelled })
    }

    fn check(&self) -> DesktopResult<()> {
        if self.cancelled.load(Ordering::Acquire) {
            Err(DesktopError::Message("Director render cancelled.".into()))
        } else {
            Ok(())
        }
    }
}

impl Drop for DirectorRun<'_> {
    fn drop(&mut self) {
        lock(&self.state.cancels).remove(&self.key);
    }
}

pub fn cancel_director_render(state: &AppState, project_id: &str) {
    if let Some(flag) = lock(&state.cancels).get(&format!("director:{project_id}")) {
        flag.store(true, Ordering::Release);
    }
}

fn remove_director_partial(directory: &Path) {
    for name in ["captions.srt", "vertical.ass", "horizontal.ass", "vertical.mp4",
                 "horizontal.mp4", "director-render.json", "thumbnail.jpg"] {
        let _ = std::fs::remove_file(directory.join(name));
    }
    let _ = std::fs::remove_dir(directory);
}

fn parse_percent_rect_str(value: &str) -> Option<(f64, f64, f64, f64)> {
    let parts: Vec<f64> = value
        .split(',')
        .filter_map(|part| part.trim().parse::<f64>().ok())
        .collect();
    if parts.len() != 4 || parts.iter().any(|part| !part.is_finite()) {
        return None;
    }
    Some((parts[0] / 100.0, parts[1] / 100.0, parts[2] / 100.0, parts[3] / 100.0))
}

fn layout_needs_facecam(layout: &str) -> bool {
    matches!(layout, "gaming" | "gameplay-heavy" | "balanced" | "floating")
}

const GENERIC_TOP_RIGHT_CROP: &str = "70,5,28,32";
const WEBCAM_MISSING_MESSAGE: &str =
    "Webcam geometry is missing. Choose Gameplay Only, or set a manual crop. Studio will not guess a top-right box.";

fn is_forbidden_generic_facecam(region: &str) -> bool {
    region.split(',').map(str::trim).collect::<Vec<_>>().join(",") == GENERIC_TOP_RIGHT_CROP
}

fn canonical_scanner_layout(layout: &str) -> Option<&'static str> {
    match layout {
        "full" | "horizontal-full" => Some("full"),
        "balanced" | "balanced-split" => Some("balanced"),
        "floating" | "floating-webcam" => Some("floating"),
        "gameplay" | "gameplay-only" => Some("gameplay"),
        _ => None,
    }
}

fn reliable_scanner_webcam(region: &str, geometry: Option<&WebcamGeometry>) -> bool {
    let crop = region.trim();
    if crop.is_empty() || is_forbidden_generic_facecam(crop) || parse_percent_rect_str(crop).is_none() {
        return false;
    }
    let Some(geometry) = geometry else {
        return true;
    };
    if geometry.source == "manual" {
        return true;
    }
    if crop != geometry.crop.trim() {
        return true;
    }
    matches!(geometry.confidence.as_str(), "high" | "medium")
}

/// Horizontal Full / Fit letterboxes a 16:9 frame into 1080×1920. Vertical export
/// keeps Floating or Balanced when requested. Gameplay Only is used only when
/// that layout was selected. Missing webcam geometry does not become a center crop.
fn resolve_vertical_scanner_layout(
    layout: &str,
    region: &str,
    geometry: Option<&WebcamGeometry>,
) -> &'static str {
    let reliable = reliable_scanner_webcam(region, geometry);
    match layout {
        "gameplay" | "gameplay-only" => "gameplay",
        "balanced" | "balanced-split" => "balanced",
        "floating" | "floating-webcam" => "floating",
        _ if reliable => "floating",
        _ => "floating",
    }
}

#[cfg(test)]
fn is_finished_portrait_clip(width: u32, height: u32, layout: &str) -> bool {
    height > width && matches!(layout, "floating" | "balanced" | "gameplay")
}

fn director_assembly_worker(checkout: &Path) -> PathBuf {
    checkout.join("services/tippy-vod-scanner/src/desktopAssembly.ts")
}

fn gameplay_complement(facecam: &str) -> String {
    let Some((x, _y, width, _height)) = parse_percent_rect_str(facecam) else {
        return String::new();
    };
    if x >= 0.5 {
        return format!("0,0,{},100", (x * 100.0).round());
    }
    let start = ((x + width) * 100.0).round();
    format!("{start},0,{},100", (100.0 - start).max(0.0))
}

fn resolved_facecam(settings: &AssemblyLayout) -> String {
    let crop = settings.facecam.trim();
    if crop.is_empty() || is_forbidden_generic_facecam(crop) {
        return String::new();
    }
    crop.to_string()
}

fn resolved_gameplay(settings: &AssemblyLayout) -> String {
    let gameplay = settings.gameplay.trim();
    if !gameplay.is_empty() && gameplay != "0,0,100,70" {
        return gameplay.to_string();
    }
    let facecam = resolved_facecam(settings);
    if layout_needs_facecam(&settings.layout) && !facecam.is_empty() {
        return gameplay_complement(&facecam);
    }
    if settings.layout == "gameplay" {
        return "0,0,100,100".into();
    }
    String::new()
}

fn to_desktop_director_layout(layout: &str) -> &str {
    match layout {
        "gaming" => "reaction",
        "gameplay-heavy" => "gameplay",
        other => other,
    }
}

fn vertical_panel_shares(desktop_layout: &str) -> (Option<f64>, Option<f64>) {
    match desktop_layout {
        "balanced" => (Some(0.35), Some(0.65)),
        "reaction" => (Some(0.45), Some(0.55)),
        _ => (None, None),
    }
}

fn resolved_camera_shape(settings: &AssemblyLayout) -> &str {
    let shape = settings.camera_shape.as_deref().unwrap_or("circular");
    if settings.layout == "floating" && shape == "rectangular" {
        "circular"
    } else {
        shape
    }
}

fn build_export_composition_spec(settings: &AssemblyLayout) -> serde_json::Value {
    let facecam = resolved_facecam(settings);
    let gameplay = resolved_gameplay(settings);
    let crop = parse_percent_rect_str(&facecam);
    let gameplay_crop = parse_percent_rect_str(&gameplay);
    let has_facecam = crop.is_some() && layout_needs_facecam(&settings.layout);
    let desktop_layout = to_desktop_director_layout(&settings.layout);
    let placement_mode = settings.placement_mode.as_deref().unwrap_or("automatic");
    let webcam_placement = if placement_mode == "automatic" {
        "automatic"
    } else {
        settings.webcam_placement.as_deref().unwrap_or("automatic")
    };
    let camera_shape = resolved_camera_shape(settings);
    let (webcam_share, gameplay_share) = vertical_panel_shares(desktop_layout);
    json!({
        "contractVersion": "directorCompositionContract.v1",
        "evidenceOrigin": "creator",
        "desktopLayout": desktop_layout,
        "layout": desktop_layout,
        "placementMode": placement_mode,
        "webcamPlacement": webcam_placement,
        "cameraShape": camera_shape,
        "maskShape": camera_shape,
        "facecam": facecam,
        "gameplay": gameplay,
        "cameraSize": settings.camera_size,
        "cameraX": settings.camera_x,
        "cameraY": settings.camera_y,
        "region": if has_facecam { facecam.clone() } else { "-".into() },
        "safeFallback": settings.layout == "blurred" || settings.layout == "full" || !has_facecam,
        "horizontal": { "layout": "full" },
        "vertical": {
            "layout": desktop_layout,
            "webcamPanelShare": webcam_share,
            "gameplayPanelShare": gameplay_share,
        },
        "webcam": {
            "hasFacecam": has_facecam,
            "confidence": if has_facecam { "high" } else { "none" },
            "crop": crop.map(|(x, y, width, height)| json!({ "x": x, "y": y, "width": width, "height": height })),
            "maskShape": if has_facecam { Some(camera_shape) } else { None },
            "regionArg": if has_facecam { Some(facecam.clone()) } else { None },
        },
        "gameplayCrop": gameplay_crop.map(|(x, y, width, height)| json!({ "x": x, "y": y, "width": width, "height": height })),
    })
}

fn run_director_worker(
    worker: &Path, request: &Path, output: &Path, log: &Path, run: &DirectorRun<'_>,
) -> DesktopResult<()> {
    let memory_path = output.join("director-worker-memory.json");
    let result = (|| {
        run.check()?;
        let stderr = std::fs::File::create(log)?;
        let mut command = std::process::Command::new("node");
        command.arg("--experimental-strip-types").arg(worker).arg(request)
            .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::null()).stderr(stderr);
        crate::win_cmd::apply_create_no_window(&mut command);
        #[cfg(unix)] {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let mut child = command.spawn()?;
        let root_pid = child.id();
        let mut polls = 0_u32;
        let trace = crate::worker_memory::trace_worker_memory(
            root_pid,
            std::time::Duration::from_millis(200),
            || {
                if let Err(error) = run.check() {
                    crate::sidecar::terminate_tree(&mut child);
                    let _ = error;
                    return false;
                }
                if child.try_wait().ok().flatten().is_some() {
                    return false;
                }
                polls += 1;
                polls < 5000
            },
        );
        let _ = crate::atomic::write_json(&memory_path, &trace);
        if let Err(error) = run.check() {
            return Err(error);
        }
        match child.try_wait()? {
            Some(status) if status.success() => {
                run.check()?;
                Ok(())
            }
            Some(_) => {
                let detail: String = std::fs::read_to_string(log).unwrap_or_default()
                    .chars().take(1200).collect();
                Err(DesktopError::Message(format!("Director export failed: {detail}")))
            }
            None => {
                crate::sidecar::terminate_tree(&mut child);
                Err(DesktopError::Message("Director export stopped unexpectedly.".into()))
            }
        }
    })();
    let _ = std::fs::remove_file(log);
    let _ = std::fs::remove_file(request);
    if result.is_err() { remove_director_partial(output); }
    result
}

pub fn export_assembly(state: &AppState, project_id: &str, orientation: &str, mut settings: AssemblyLayout, preview_only: bool) -> DesktopResult<Project> {
    let error = |message: &str| DesktopError::Message(message.into());
    if !matches!(orientation, "horizontal" | "vertical") {
        return Err(error("Choose horizontal or vertical export."));
    }
    let run = DirectorRun::start(state, project_id)?;
    let requested_layout = if orientation == "horizontal" || settings.layout.is_empty() {
        "full".to_string()
    } else {
        settings.layout.clone()
    };
    let layout_owned = if orientation == "vertical" {
        resolve_vertical_scanner_layout(&requested_layout, settings.facecam.as_str(), None).to_string()
    } else {
        requested_layout
    };
    settings.layout = layout_owned;
    let layout = settings.layout.as_str();
    if !matches!(layout, "full" | "gaming" | "gameplay-heavy" | "balanced" | "floating" | "gameplay" | "blurred") {
        return Err(error("Choose a supported Director layout."));
    }
    let identity = crate::engine_pin::require_expected_engine(&state.flags)
        .map_err(|message| error(&message))?;
    let checkout = identity
        .loaded_root
        .ok_or_else(|| error("Configure the local Director checkout."))?;
    let worker = director_assembly_worker(Path::new(&checkout));
    let (project, dir) = {
        let store = lock(&state.store);
        (store.load_project(project_id)?, store.project_dir(project_id)?.join("derived").join("director"))
    };
    let sequence = project.sequences.iter().find(|s| s.variation.is_empty() && s.moment_id.is_empty())
        .ok_or_else(|| error("Import a recording before exporting a sequence."))?;
    let mut clips: Vec<_> = sequence.editor.clips.iter().filter(|c| c.track == "v1").collect();
    clips.sort_by_key(|clip| clip.timeline_in_ms);
    let first = clips.first().ok_or_else(|| error("The sequence has no Video 1 clips."))?;
    let media = project.media.iter().find(|m| m.media_id == first.media_id)
        .ok_or_else(|| error("The source recording is unavailable."))?;
    let probe = media.probe.as_ref().ok_or_else(|| error("Wait for the source recording to finish probing."))?;
    let mut segments = Vec::new();
    let mut captions = Vec::new();
    let mut overlays = Vec::new();
    let seconds = |ms: u64| ms as f64 / 1000.0;
    let mut cursor = 0;
    let mut last_source_end = 0;
    let mut last_timeline_end = 0;
    for clip in clips {
        if clip.media_id != media.media_id || clip.source_out_ms > probe.duration_ms ||
            clip.source_in_ms < last_source_end || clip.source_out_ms <= clip.source_in_ms ||
            clip.timeline_in_ms < last_timeline_end {
            return Err(error("Director requires ordered, non-overlapping clips from the same recording."));
        }
        let span = clip.source_out_ms - clip.source_in_ms;
        let timeline_end = clip.timeline_in_ms.saturating_add(span);
        segments.push(json!({
            "startSec": seconds(clip.source_in_ms), "endSec": seconds(clip.source_out_ms),
            "layout": layout, "dropped": false, "reason": "Studio timeline",
        }));
        for cue in &sequence.captions {
            let start = cue.start_ms.max(clip.timeline_in_ms);
            let end = cue.end_ms.min(timeline_end);
            if start < end && !cue.text.trim().is_empty() {
                captions.push(json!({
                    "startSec": seconds(cursor + start - clip.timeline_in_ms),
                    "endSec": seconds(cursor + end - clip.timeline_in_ms), "text": cue.text,
                }));
            }
        }
        let overlay_start = sequence.editor.overlay_start_ms.max(clip.timeline_in_ms);
        let overlay_end = sequence.editor.overlay_end_ms.min(timeline_end);
        if overlay_start < overlay_end && !sequence.editor.overlay_text.trim().is_empty() {
            overlays.push(json!({
                "startSec": seconds(cursor + overlay_start - clip.timeline_in_ms),
                "endSec": seconds(cursor + overlay_end - clip.timeline_in_ms),
                "text": sequence.editor.overlay_text,
            }));
        }
        cursor += span;
        last_source_end = clip.source_out_ms;
        last_timeline_end = timeline_end;
    }
    std::fs::create_dir_all(&dir)?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let output_dir = dir.join(&id);
    let request_path = dir.join(format!("{id}.json"));
    let composition_spec = build_export_composition_spec(&settings);
    if layout_needs_facecam(layout) {
        let facecam = composition_spec
            .get("facecam")
            .and_then(|value| value.as_str())
            .unwrap_or("");
        if facecam.is_empty() || is_forbidden_generic_facecam(facecam) {
            return Err(error(WEBCAM_MISSING_MESSAGE));
        }
    }
    let facecam = if layout == "full" && settings.camera_source.is_none() {
        String::new()
    } else {
        composition_spec
            .get("facecam")
            .and_then(|value| value.as_str())
            .unwrap_or("")
            .to_string()
    };
    let gameplay = if layout == "full" && settings.camera_source.is_none() {
        String::new()
    } else {
        composition_spec
            .get("gameplay")
            .and_then(|value| value.as_str())
            .unwrap_or("")
            .to_string()
    };
    let creator_path = dir.join("creator-composition.json");
    let _ = crate::atomic::write_json(&creator_path, &composition_spec);
    crate::atomic::write_json(&request_path, &json!({
        "source": media.original_path, "ownerId": project.owner_id, "consentId": id, "watchDesktop": true,
        "consentAt": now_iso(), "outputDir": output_dir, "orientation": orientation,
        "hasAudio": probe.has_audio(), "captions": captions, "overlays": overlays,
        "words": crate::canonical::source_words_json(&project.transcript.segments),
        "captionsEnabled": !captions.is_empty() || project.transcript.segments.iter().any(|segment| !segment.words.is_empty()),
        "compositionSpec": composition_spec,
        "facecam": facecam,
        "gameplay": gameplay,
        "cameraSize": settings.camera_size, "cameraX": settings.camera_x, "cameraY": settings.camera_y,
        "placementMode": settings.placement_mode,
        "webcamPlacement": settings.webcam_placement,
        "cameraShape": composition_spec.get("cameraShape").cloned().unwrap_or(json!(settings.camera_shape)),
        "captionFont": settings.caption_font,
        "captionColor": settings.caption_color,
        "captionPosition": settings.caption_position,
        "captionOutline": settings.caption_outline,
        "captionShadow": settings.caption_shadow,
        "audioGain": settings.audio_gain,
        "audioMuted": settings.audio_muted,
        "fadeInMs": settings.fade_in_ms,
        "fadeOutMs": settings.fade_out_ms,
        "audioTrack": settings.audio_track,
        "cameraSource": settings.camera_source,
        "audioSource": settings.audio_source,
        "timeline": { "continuous": { "startSec": segments[0]["startSec"], "endSec": seconds(last_source_end) },
            "segments": segments, "rendered": false },
    }))?;
    run_director_worker(&worker, &request_path, &output_dir, &dir.join(format!("{id}.log")), &run)?;
    let output = crate::director_output::resolve_director_output_path(&output_dir, orientation)
        .ok_or_else(|| error("Director export did not produce a playable video"))?;
    if output.parent() != Some(output_dir.as_path()) {
        remove_director_partial(&output_dir);
    }
    if preview_only {
        let store = lock(&state.store);
        let mut updated = store.load_project(project_id)?;
        let edited = updated.sequences.iter_mut().find(|item| item.sequence_id == sequence.sequence_id)
            .ok_or_else(|| error("The edited sequence is unavailable."))?;
        edited.preview_path = Some(output.to_string_lossy().into_owned());
        store.save_project(&updated, false)?;
        return Ok(updated);
    }
    let dimensions = state.engine.probe(&output).map_err(|err| DesktopError::Message(err.to_string()))?;
    let thumbnail = output.parent().unwrap_or(output_dir.as_path()).join("thumbnail.jpg");
    let _ = state.engine.create_thumbnail(&output, &thumbnail, 0);
    if let Err(error) = run.check() {
        remove_director_partial(&output_dir);
        return Err(error);
    }
    let output_path = output.to_string_lossy();
    let store = lock(&state.store);
    let mut updated = store.load_project(project_id)?;
    updated.exports.push(ExportRecord {
        export_id: new_id("exp"), media_id: media.media_id.clone(), path: output_path.to_string(),
        created_at: now_iso(), sequence_id: sequence.sequence_id.clone(),
    });
    record_version(&mut updated, "Rendered edited sequence");
    updated.touch();
    store.save_project(&updated, true)?;
    lock(&state.library).index_director_project_export(project_id, &media.media_id, &output_path, &dimensions, &thumbnail, project.origin_encounter_id.as_deref())?;
    Ok(updated)
}

fn encounter_range(item: &crate::library::LibraryItem, version: Option<&str>) -> DesktopResult<crate::library::EncounterBounds> {
    let err = |message: &str| DesktopError::Message(message.into());
    let row = item.encounter.as_ref().ok_or_else(|| err("Select a scanner encounter."))?;
    let (start_sec, end_sec) = if let Some(version_id) = version {
        let edit = row.editorial.as_ref().and_then(|value| value.get("versions"))
            .and_then(|value| value.as_array())
            .and_then(|versions| versions.iter().find(|value| value.get("id").and_then(|v| v.as_str()) == Some(version_id)))
            .ok_or_else(|| err("This version is unavailable."))?;
        (edit.get("startSec").and_then(|v| v.as_f64()).ok_or_else(|| err("Invalid version bounds."))?,
         edit.get("endSec").and_then(|v| v.as_f64()).ok_or_else(|| err("Invalid version bounds."))?)
    } else if let Some(bounds) = &item.encounter_bounds {
        (bounds.start_sec, bounds.end_sec)
    } else { (row.start_sec, row.end_sec) };
    if !start_sec.is_finite() || !end_sec.is_finite() || start_sec < 0.0 || end_sec - start_sec < 1.0 ||
        end_sec - start_sec > 120.0 || (version.is_some() && (start_sec < row.start_sec || end_sec > row.end_sec)) {
        return Err(err("Choose a valid 1–120 second encounter range."));
    }
    Ok(crate::library::EncounterBounds { start_sec, end_sec })
}

pub fn decide_highlight(
    state: &AppState, item_id: &str, decision: Option<String>, version: Option<String>,
) -> DesktopResult<crate::library::LibrarySnapshot> {
    let mut library = lock(&state.library);
    let record = if let Some(decision) = decision {
        if !matches!(decision.as_str(), "approved" | "rejected") {
            return Err(DesktopError::Message("Choose Approve or Reject.".into()));
        }
        let item = library.snapshot().items.into_iter()
            .find(|item| item.id == item_id && !item.trashed_at.is_some())
            .ok_or_else(|| DesktopError::Message("The active encounter is unavailable.".into()))?;
        let bounds = encounter_range(&item, version.as_deref())?;
        Some(crate::library::EncounterDecision { decision, version, bounds, decided_at: now_iso() })
    } else { None };
    library.save_encounter_decision(item_id, record)
}

pub fn project_from_highlight(state: &AppState, item_id: &str, version: Option<&str>) -> DesktopResult<Project> {
    let item = lock(&state.library).snapshot().items.into_iter()
        .find(|item| item.id == item_id && item.trashed_at.is_none())
        .ok_or_else(|| DesktopError::Message("The active encounter is unavailable.".into()))?;
    let range = encounter_range(&item, version)?;
    let row = item.encounter.as_ref().ok_or_else(|| DesktopError::Message("Select a scanner encounter.".into()))?;
    let source = Path::new(&item.source_path);
    let probe = state.engine.probe(source).map_err(|err| DesktopError::Message(err.to_string()))?;
    let start = (range.start_sec * 1000.0).round() as u64;
    let end = (range.end_sec * 1000.0).round() as u64;
    if end > probe.duration_ms {
        return Err(DesktopError::Message("The highlight extends past the recording.".into()));
    }
    let title: String = item.title.chars().take(80).collect();
    let mut project = Project::create(&title, &state.account.owner_id);
    project.origin_encounter_id = Some(row.id.clone());
    let media_id = append_video(&mut project, source);
    project.media[0].probe = Some(probe);
    project.media[0].thumbnail_path = item.thumbnail_path.clone();
    let sequence = &mut project.sequences[0];
    sequence.clips[0].start_ms = start;
    sequence.clips[0].end_ms = end;
    sequence.editor = crate::editor::seed_assembly(&media_id, end - start);
    sequence.editor.clips.retain(|clip| matches!(clip.track.as_str(), "v1" | "a1"));
    for clip in &mut sequence.editor.clips {
        clip.source_in_ms = start;
        clip.source_out_ms = end;
    }
    sequence.captions.clear();
    if let Some(source_id) = item.project_id.as_deref() {
        if let Ok(source) = lock(&state.store).load_project(source_id) {
            if source
                .transcript
                .segments
                .iter()
                .any(|segment| !segment.words.is_empty())
            {
                project.transcript.segments = source.transcript.segments;
                project.transcript.media_id = media_id.clone();
            }
        }
    }
    if project.transcript.segments.is_empty() {
        if let Some(job_dir) = row.job_dir.as_ref() {
            if let Some(segments) = crate::canonical::transcript_from_job_dir(job_dir) {
                project.transcript.media_id = media_id.clone();
                project.transcript.segments = segments;
            }
        }
    }
    let catalog = lock(&state.library).snapshot();
    if let Some(geometry) = crate::library::inherited_webcam_geometry(&item, &catalog.items) {
        project.media[0].webcam_geometry = Some(geometry.clone());
    } else if let Some(job_dir) = row.job_dir.as_ref() {
        // cc304a9 fallback: use cached Find AI detection crop when original has none.
        if let Some(geometry) = crate::library::webcam_geometry_from_detection_file(job_dir) {
            project.media[0].webcam_geometry = Some(geometry.clone());
            let _ = lock(&state.library)
                .apply_detected_webcam_geometry(&item.source_path, geometry);
        }
    }
    record_version(&mut project, "Opened scanner highlight");
    lock(&state.store).save_project(&project, true)?;
    index_project_media(state, &project.project_id)?;
    Ok(project)
}

pub fn save_highlight_bounds(
    state: &AppState, item_id: &str, bounds: Option<crate::library::EncounterBounds>,
) -> DesktopResult<LibrarySnapshot> {
    if let Some(range) = &bounds {
        let item = lock(&state.library).snapshot().items.into_iter()
            .find(|item| item.id == item_id && item.encounter.is_some() && item.trashed_at.is_none())
            .ok_or_else(|| DesktopError::Message("Select an active scanner encounter.".into()))?;
        let duration = state.engine.probe(Path::new(&item.source_path))
            .map_err(|err| DesktopError::Message(err.to_string()))?.duration_ms as f64 / 1000.0;
        if !range.start_sec.is_finite() || !range.end_sec.is_finite() || range.start_sec < 0.0 ||
            range.end_sec > duration || !(1.0..=120.0).contains(&(range.end_sec - range.start_sec)) {
            return Err(DesktopError::Message("Choose a 1–120 second range inside the recording.".into()));
        }
    }
    lock(&state.library).save_encounter_bounds(item_id, bounds)
}

pub fn record_highlight_feedback(state: &AppState, item_id: &str, action: &str) -> DesktopResult<LibrarySnapshot> {
    lock(&state.library).record_encounter_feedback(item_id, action)
}

fn clamp_camera(value: Option<f64>, fallback: f64, min: f64, max: f64) -> f64 {
    match value {
        Some(number) if number.is_finite() => number.round().clamp(min, max),
        _ => fallback,
    }
}

pub fn export_scanner_encounter(
    state: &AppState, item_id: &str, orientation: &str, layout: &str, region: &str,
    captions: bool, version: Option<&str>,
    camera_size: Option<f64>, camera_x: Option<f64>, camera_y: Option<f64>,
    placement_mode: Option<&str>,
) -> DesktopResult<()> {
    let err = |message: &str| DesktopError::Message(message.into());
    if !state.flags.desktop_vod_intelligence {
        return Err(err("Local scanner integration is disabled"));
    }
    if !matches!(orientation, "horizontal" | "vertical") {
        return Err(err("Invalid Director format or layout"));
    }
    let requested = if orientation == "horizontal" { "full" } else { layout };
    let Some(mut canonical_layout) = canonical_scanner_layout(requested) else {
        return Err(err("Choose Floating Webcam, Balanced Split, Gameplay Only, or Horizontal Full."));
    };
    let item = lock(&state.library).snapshot().items.into_iter()
        .find(|item| item.id == item_id && item.trashed_at.is_none())
        .ok_or_else(|| err("The active encounter is unavailable"))?;
    let row = item.encounter.as_ref().ok_or_else(|| err("Select a scanner encounter"))?;
    if row.outcome == "false-positive" { return Err(err("Rejected encounters cannot be exported")); }
    let job_dir = row.job_dir.as_ref().ok_or_else(|| err("The encounter has no source job"))?;
    let root = job_dir.parent().and_then(Path::parent).ok_or_else(|| err("Invalid job directory"))?;
    if row.id.is_empty() || !row.id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')) {
        return Err(err("Invalid encounter identifier"));
    }
    let crate::library::EncounterBounds { start_sec: start, end_sec: end } = encounter_range(&item, version)?;
    let catalog = lock(&state.library).snapshot();
    let inherited = crate::library::inherited_webcam_geometry(&item, &catalog.items)
        .cloned()
        .or_else(|| crate::library::webcam_geometry_from_detection_file(job_dir));
    let stored = inherited
        .as_ref()
        .map(|geometry| geometry.crop.trim().to_string())
        .unwrap_or_default();
    let mut region = if region.trim().is_empty() { stored.clone() } else { region.trim().to_string() };
    if is_forbidden_generic_facecam(&region) {
        region.clear();
    }
    if orientation == "vertical" {
        canonical_layout = resolve_vertical_scanner_layout(
            canonical_layout,
            &region,
            inherited.as_ref(),
        );
    }
    if layout_needs_facecam(canonical_layout) && (region.is_empty() || is_forbidden_generic_facecam(&region)) {
        return Err(err(WEBCAM_MISSING_MESSAGE));
    }
    let identity = crate::engine_pin::require_expected_engine(&state.flags)
        .map_err(|message| err(&message))?;
    let checkout = identity
        .loaded_root
        .ok_or_else(|| err("Configure the local Director checkout"))?;
    let worker = director_assembly_worker(Path::new(&checkout));
    if !worker.is_file() { return Err(err("The configured checkout has no Director assembly worker")); }
    let parent = root.join("rendered-clips").join("director").join(&row.id);
    std::fs::create_dir_all(&parent)?;
    let out = parent.join(uuid::Uuid::new_v4().simple().to_string());
    std::fs::create_dir_all(&out)?;
    let source = Path::new(&item.source_path);
    let probe = state.engine.probe(source).map_err(|error| DesktopError::Message(error.to_string()))?;
    let settings = AssemblyLayout {
        layout: canonical_layout.into(),
        facecam: region.clone(),
        gameplay: String::new(),
        placement_mode: Some(
            placement_mode
                .filter(|mode| *mode == "manual" || *mode == "automatic")
                .map(str::to_string)
                .unwrap_or_else(|| if region.is_empty() { "automatic".into() } else { "manual".into() }),
        ),
        webcam_placement: Some("automatic".into()),
        camera_shape: Some(if canonical_layout == "floating" { "circular".into() } else { "circular".into() }),
        camera_size: Some(clamp_camera(camera_size, 35.0, 15.0, 55.0)),
        camera_x: Some(clamp_camera(camera_x, 92.0, 0.0, 100.0)),
        camera_y: Some(clamp_camera(camera_y, 8.0, 0.0, 100.0)),
        caption_font: None,
        caption_color: None,
        caption_position: None,
        caption_outline: None,
        caption_shadow: None,
        audio_gain: None,
        audio_muted: None,
        fade_in_ms: None,
        fade_out_ms: None,
        audio_track: row.audio_track,
        camera_source: None,
        audio_source: None,
    };
    let composition_spec = build_export_composition_spec(&settings);
    let request_path = out.join("assembly-request.json");
    crate::atomic::write_json(&request_path, &json!({
        "source": item.source_path,
        "ownerId": state.account.owner_id,
        "consentId": row.id,
        "watchDesktop": true,
        "consentAt": now_iso(),
        "outputDir": out,
        "orientation": orientation,
        "hasAudio": probe.has_audio(),
        "captions": [],
        "captionsEnabled": captions,
        "words": crate::canonical::source_words_from_job_dir(job_dir),
        "overlays": [],
        "compositionSpec": composition_spec,
        "facecam": composition_spec.get("facecam").and_then(|value| value.as_str()).unwrap_or(""),
        "gameplay": composition_spec.get("gameplay").and_then(|value| value.as_str()).unwrap_or(""),
        "timeline": {
            "continuous": { "startSec": start, "endSec": end },
            "segments": [{
                "startSec": start, "endSec": end,
                "layout": canonical_layout, "dropped": false, "reason": "Scanner encounter",
            }],
            "rendered": false,
        },
    }))?;
    let run = DirectorRun::start(state, &format!("scanner-{item_id}"))?;
    run_director_worker(&worker, &request_path, &out, &out.join("director.log"), &run)?;
    let path = crate::director_output::resolve_director_output_path(&out, orientation)
        .ok_or_else(|| err("Director export did not produce a playable video"))?;
    if path.parent() != Some(out.as_path()) {
        remove_director_partial(&out);
    }
    let render_dir = path.parent().unwrap_or(out.as_path());
    let _ = state.engine.create_thumbnail(&path, &render_dir.join("thumbnail.jpg"), 0);
    // Sidecar required for later director_assets re-ingest / Open Folder registration.
    let orientation_name = format!("{orientation}.mp4");
    let trim_path = path.with_file_name(format!("{orientation_name}.trim.json"));
    let _ = crate::atomic::write_json(&trim_path, &json!({
        "encounterId": row.id,
        "orientation": orientation,
        "sourcePath": item.source_path,
        "startSec": start,
        "endSec": end,
    }));
    let probe = state.engine.probe(&path).map_err(|error| DesktopError::Message(error.to_string()))?;
    lock(&state.library).ingest_scanner(&item.source_path, Vec::new(),
        vec![(row.id.clone(), path.to_string_lossy().into_owned(), probe)])
}

pub fn prepare_playback(state: &AppState, source_path: &str) -> DesktopResult<PathBuf> {
    use std::hash::{Hash, Hasher};
    use std::sync::OnceLock;
    static BUILD: OnceLock<Mutex<()>> = OnceLock::new();
    let root = lock(&state.store).root().to_path_buf();
    let path = Path::new(source_path);
    let full = path.canonicalize().map_err(|_| DesktopError::Message("Locate the original recording to play it.".into()))?;
    let snapshot = list_library(state)?;
    let item = snapshot.items.iter().find(|item| item.source_path == source_path && item.trashed_at.is_none());
    let managed = root.join("projects").canonicalize().is_ok_and(|projects| full.starts_with(projects));
    if item.is_none() && !managed {
        return Err(DesktopError::Message("This recording is no longer in the library.".into()));
    }
    if !full.is_file() { return Err(DesktopError::Message("Locate the original recording to play it.".into())); }
    let metadata = std::fs::metadata(&full)?;
    let mut digest = std::collections::hash_map::DefaultHasher::new();
    full.hash(&mut digest);
    metadata.len().hash(&mut digest);
    metadata.modified()?.hash(&mut digest);
    let copy = root.join("playback").join(format!("h264-v1-{:016x}.mp4", digest.finish()));
    let _build = lock(BUILD.get_or_init(|| Mutex::new(())));
    let probe = state.engine.probe(&full).map_err(|err| DesktopError::Message(err.to_string()))?;
    if probe.width == 0 || probe.height == 0 || probe.duration_ms == 0 {
        return Err(DesktopError::Message("This file has no usable video stream.".into()));
    }
    if let Some(proxy) = item.and_then(|item| match (&item.project_id, &item.media_id) {
        (Some(project_id), Some(media_id)) => lock(&state.store).load_project(project_id).ok()
            .and_then(|project| project.media.into_iter().find(|media| media.media_id == *media_id && media.original_path == source_path))
            .and_then(|media| media.proxy_path).map(PathBuf::from),
        _ => None,
    }) {
        let fresh = std::fs::metadata(&proxy).and_then(|info| info.modified())
            .is_ok_and(|modified| metadata.modified().is_ok_and(|source_modified| modified >= source_modified));
        if fresh && state.engine.probe(&proxy).is_ok_and(|info| info.video_codec == "h264" && info.width > 0 &&
            info.height > 0 && (!probe.has_audio() || info.has_audio()) && info.duration_ms.abs_diff(probe.duration_ms) <= 250) {
            return Ok(proxy);
        }
    }
    if copy.is_file() {
        if state.engine.probe(&copy).is_ok_and(|info| {
            info.video_codec == "h264"
                && info.width > 0
                && info.height > 0
                && info.duration_ms.abs_diff(probe.duration_ms) <= 250
        }) {
            return Ok(copy);
        }
    }
    // Never auto full-length proxy long/large sources from the UI repair path —
    // that path previously froze the host by transcoding entire multi-hour VODs.
    let long_form = probe.duration_ms > crate::runtime::AUTO_DISCOVERY_MAX_DURATION_MS;
    let heavy_bytes = metadata.len() >= crate::resources::HEAVY_MEDIA_BYTES;
    if long_form || heavy_bytes {
        return Err(DesktopError::Message(
            "Tippy Guard blocked automatic full-length playback transcode. Request a Guard-admitted preview window or proxy when the PC has headroom."
                .into(),
        ));
    }
    let data_dir = root.clone();
    let guard = crate::guard::snapshot_dto(&crate::guard::load_state(&data_dir));
    if guard.intensive_blocked || !guard.processing_allowed {
        return Err(DesktopError::Message(
            "Tippy Guard blocked playback preparation until intensive work is manually resumed."
                .into(),
        ));
    }
    state.engine.create_proxy(&full, &copy, probe.duration_ms, probe.has_audio(), &mut |_| {})
        .map_err(|err| DesktopError::Message(err.to_string()))?;
    Ok(copy)
}

pub fn list_library(state: &AppState) -> DesktopResult<LibrarySnapshot> {
    let store = lock(&state.store);
    let mut library = lock(&state.library);
    crate::library::index_all(&store, &mut library)
}

pub fn reveal_library_asset(state: &AppState, source_path: &str) -> DesktopResult<()> {
    let snapshot = list_library(state)?;
    let path = crate::director_output::registered_reveal_path(&snapshot.items, source_path)?;
    crate::director_output::reveal_in_folder(&path)
}

pub fn create_library_folder(
    state: &AppState,
    parent_id: Option<&str>,
    name: &str,
) -> DesktopResult<crate::library::LibraryFolder> {
    lock(&state.library).create_folder(parent_id, name)
}

pub fn rename_library_folder(
    state: &AppState,
    folder_id: &str,
    name: &str,
) -> DesktopResult<crate::library::LibraryFolder> {
    lock(&state.library).rename_folder(folder_id, name)
}

pub fn move_library_folder(
    state: &AppState,
    folder_id: &str,
    parent_id: Option<&str>,
) -> DesktopResult<crate::library::LibraryFolder> {
    lock(&state.library).move_folder(folder_id, parent_id)
}

pub fn delete_library_folder(state: &AppState, folder_id: &str) -> DesktopResult<LibrarySnapshot> {
    let mut library = lock(&state.library);
    library.delete_folder(folder_id)?;
    Ok(library.snapshot())
}

pub fn add_library_item_to_folder(
    state: &AppState,
    folder_id: &str,
    item_id: &str,
) -> DesktopResult<LibrarySnapshot> {
    let mut library = lock(&state.library);
    library.add_item_to_folder(folder_id, item_id)?;
    Ok(library.snapshot())
}

pub fn remove_library_item_from_folder(
    state: &AppState,
    folder_id: &str,
    item_id: &str,
) -> DesktopResult<LibrarySnapshot> {
    let mut library = lock(&state.library);
    library.remove_item_from_folder(folder_id, item_id)?;
    Ok(library.snapshot())
}

pub fn rename_library_item(
    state: &AppState,
    item_id: &str,
    title: &str,
) -> DesktopResult<LibrarySnapshot> {
    let mut library = lock(&state.library);
    library.rename_item(item_id, title)?;
    Ok(library.snapshot())
}

pub fn favorite_library_item(
    state: &AppState,
    item_id: &str,
    favorite: bool,
) -> DesktopResult<LibrarySnapshot> {
    let mut library = lock(&state.library);
    library.favorite_item(item_id, favorite)?;
    Ok(library.snapshot())
}

pub fn trash_library_item(state: &AppState, item_id: &str) -> DesktopResult<LibrarySnapshot> {
    let mut library = lock(&state.library);
    library.trash_item(item_id)?;
    Ok(library.snapshot())
}

pub fn restore_library_item(state: &AppState, item_id: &str) -> DesktopResult<LibrarySnapshot> {
    let mut library = lock(&state.library);
    library.restore_item(item_id)?;
    Ok(library.snapshot())
}

pub fn permanently_delete_library_item(
    state: &AppState,
    item_id: &str,
) -> DesktopResult<LibrarySnapshot> {
    let mut library = lock(&state.library);
    library.permanently_delete_item(item_id)?;
    Ok(library.snapshot())
}

pub fn relink_library_item(
    state: &AppState,
    item_id: &str,
    source_path: &str,
) -> DesktopResult<LibrarySnapshot> {
    let mut library = lock(&state.library);
    library.relink_item(item_id, source_path)?;
    Ok(library.snapshot())
}

pub fn search_library(state: &AppState, query: &str) -> DesktopResult<LibrarySnapshot> {
    let mut library = lock(&state.library);
    let items = library.search(query);
    let mut snapshot = library.snapshot();
    snapshot.items = items;
    Ok(snapshot)
}

pub fn index_project_media(state: &AppState, project_id: &str) -> DesktopResult<LibrarySnapshot> {
    let store = lock(&state.store);
    let project = store.load_project(project_id)?;
    let mut library = lock(&state.library);
    let snapshot = crate::library::index_project(&store, &mut library, project_id)?;
    let mut changed = false;
    let mut paths: Vec<String> = project
        .exports
        .iter()
        .map(|export| export.path.clone())
        .collect();
    for sequence in &project.sequences {
        if let Some(path) = &sequence.preview_path {
            if !paths.iter().any(|existing| existing == path) {
                paths.push(path.clone());
            }
        }
    }
    for path in paths {
        let Ok(probe) = state.engine.probe(Path::new(&path)) else {
            continue;
        };
        if library.apply_probe_metadata(&path, probe.width, probe.height, probe.duration_ms)? {
            changed = true;
        }
    }
    if changed {
        return Ok(library.snapshot());
    }
    Ok(snapshot)
}

pub fn enqueue_plan(project: &mut Project, media_id: &str, nodes: &[TaskNode]) -> Vec<String> {
    Orchestrator.enqueue(project, media_id, nodes)
}

pub fn queue_short(state: &AppState, project_id: &str, moment_id: &str) -> DesktopResult<Project> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let moment = project
        .moments
        .iter()
        .find(|moment| moment.moment_id == moment_id)
        .cloned()
        .ok_or_else(|| DesktopError::Message("that moment is not in the project".into()))?;
    let already = project.jobs.iter().any(|job| {
        job.job_type == "create_short" && job.subject_id == moment_id && !job.state.is_terminal()
    });
    if !already {
        let plan = crate::runtime::plan_shorts(&[moment_id.to_string()]);
        Orchestrator.enqueue(&mut project, &moment.media_id, &plan);
        store.save_project(&project, true)?;
    }
    Ok(project)
}

pub fn queue_four_shorts(state: &AppState, project_id: &str) -> DesktopResult<(Project, String)> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    if project.moments.is_empty() {
        return Ok((project, "Scout moments before creating Shorts.".into()));
    }
    let mut chosen: Vec<(String, String)> = Vec::new();
    for moment in &project.moments {
        if chosen.len() == 4 {
            break;
        }
        let has_tippy = project.sequences.iter().any(|sequence| {
            sequence.moment_id == moment.moment_id
                && sequence.variation == crate::shorts::VARIATION_TIPPY
        });
        let queued = project.jobs.iter().any(|job| {
            job.job_type == "create_short"
                && job.subject_id == moment.moment_id
                && !job.state.is_terminal()
        });
        if has_tippy || queued {
            continue;
        }
        chosen.push((moment.moment_id.clone(), moment.media_id.clone()));
    }
    if chosen.is_empty() {
        return Ok((project, "Those moments already have Shorts.".into()));
    }
    let mut by_media: Vec<(String, Vec<String>)> = Vec::new();
    for (moment_id, media_id) in chosen {
        if let Some((_, ids)) = by_media.iter_mut().find(|(id, _)| id == &media_id) {
            ids.push(moment_id);
        } else {
            by_media.push((media_id, vec![moment_id]));
        }
    }
    let count: usize = by_media.iter().map(|(_, ids)| ids.len()).sum();
    for (media_id, ids) in &by_media {
        let plan = crate::runtime::plan_shorts(ids);
        Orchestrator.enqueue(&mut project, media_id, &plan);
    }
    store.save_project(&project, true)?;
    let noun = if count == 1 { "Short" } else { "Shorts" };
    Ok((project, format!("Tippy is making {count} {noun}.")))
}

pub fn undo_short_change(
    state: &AppState,
    project_id: &str,
    sequence_id: &str,
) -> DesktopResult<Project> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let Some(sequence) = project
        .sequences
        .iter_mut()
        .find(|sequence| sequence.sequence_id == sequence_id)
    else {
        return Err(DesktopError::Message(
            "that Short is not in the project".into(),
        ));
    };
    if crate::shorts::undo_last(sequence).is_none() {
        return Err(DesktopError::Message(
            "There is nothing left to undo.".into(),
        ));
    }
    let variation = sequence.variation.clone();
    let media_id = sequence
        .clips
        .first()
        .map(|clip| clip.media_id.clone())
        .unwrap_or_default();
    record_version(&mut project, "Undid a change");
    if variation == crate::shorts::VARIATION_TIPPY && !media_id.is_empty() {
        let plan = crate::runtime::plan_short_followup("refresh_short", sequence_id);
        Orchestrator.enqueue(&mut project, &media_id, &plan);
    }
    project.touch();
    store.save_project(&project, true)?;
    Ok(project)
}

pub fn accept_short_changes(
    state: &AppState,
    project_id: &str,
    sequence_id: &str,
) -> DesktopResult<Project> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let Some(sequence) = project
        .sequences
        .iter_mut()
        .find(|sequence| sequence.sequence_id == sequence_id)
    else {
        return Err(DesktopError::Message(
            "that Short is not in the project".into(),
        ));
    };
    crate::shorts::accept_all(sequence);
    record_version(&mut project, "Accepted the changes");
    project.touch();
    store.save_project(&project, true)?;
    Ok(project)
}

pub fn export_short(
    state: &AppState,
    project_id: &str,
    sequence_id: &str,
) -> DesktopResult<Project> {
    let store = lock(&state.store);
    let mut project = store.load_project(project_id)?;
    let sequence = project
        .sequences
        .iter()
        .find(|sequence| sequence.sequence_id == sequence_id)
        .ok_or_else(|| DesktopError::Message("that Short is not in the project".into()))?;
    let media_id = sequence
        .clips
        .first()
        .map(|clip| clip.media_id.clone())
        .unwrap_or_default();
    if media_id.is_empty() {
        return Err(DesktopError::Message(
            "this Short has no picture yet".into(),
        ));
    }
    let already = project.jobs.iter().any(|job| {
        job.job_type == "export_short" && job.subject_id == sequence_id && !job.state.is_terminal()
    });
    if !already {
        let plan = crate::runtime::plan_short_followup("export_short", sequence_id);
        Orchestrator.enqueue(&mut project, &media_id, &plan);
        store.save_project(&project, true)?;
    }
    Ok(project)
}

struct BuiltShorts {
    original: Sequence,
    tippy: Sequence,
}

fn build_short_sequences(
    state: &AppState,
    project_id: &str,
    moment_id: &str,
) -> Result<BuiltShorts, String> {
    let store = lock(&state.store);
    let project = store
        .load_project(project_id)
        .map_err(|err| err.to_string())?;
    let rank = project
        .moments
        .iter()
        .position(|moment| moment.moment_id == moment_id)
        .ok_or_else(|| "that moment is not in the project".to_string())?
        + 1;
    let moment = project
        .moments
        .iter()
        .find(|moment| moment.moment_id == moment_id)
        .cloned()
        .ok_or_else(|| "that moment is not in the project".to_string())?;
    let silences = project
        .media
        .iter()
        .find(|media| media.media_id == moment.media_id)
        .map(|media| media.silences.clone())
        .unwrap_or_default();
    let segments = project.transcript.segments.clone();
    drop(store);
    let (original, tippy) = crate::shorts::draft_variations(crate::shorts::DraftInput {
        rank,
        moment: &moment,
        silences: &silences,
        segments: &segments,
    });
    Ok(BuiltShorts { original, tippy })
}

fn load_sequence(
    state: &AppState,
    project_id: &str,
    sequence_id: &str,
) -> Result<Sequence, String> {
    let store = lock(&state.store);
    let project = store
        .load_project(project_id)
        .map_err(|err| err.to_string())?;
    project
        .sequences
        .iter()
        .find(|sequence| sequence.sequence_id == sequence_id)
        .cloned()
        .ok_or_else(|| "that Short is not in the project".to_string())
}

fn short_segments(claimed: &Claimed, sequence: &Sequence) -> Result<Vec<crate::media::RenderSegment>, String> {
    let segments: Vec<crate::media::RenderSegment> = sequence
        .clips
        .iter()
        .filter(|clip| clip.end_ms > clip.start_ms)
        .map(|clip| crate::media::RenderSegment {
            path: claimed.input.clone(),
            start_ms: clip.start_ms,
            end_ms: clip.end_ms,
        })
        .collect();
    if segments.is_empty() {
        return Err("this Short has no picture yet".into());
    }
    Ok(segments)
}

fn short_captions(sequence: &Sequence) -> Vec<crate::media::ShortCaption> {
    sequence
        .captions
        .iter()
        .map(|caption| crate::media::ShortCaption {
            start_ms: caption.start_ms,
            end_ms: caption.end_ms,
            text: caption.text.clone(),
        })
        .collect()
}

fn render_current(
    state: &AppState,
    claimed: &Claimed,
    sequence: &Sequence,
    output: &Path,
    report: &mut dyn FnMut(f64),
) -> Result<(), String> {
    let segments = short_segments(claimed, sequence)?;
    let captions = short_captions(sequence);
    let vertical = sequence.aspect_ratio == crate::shorts::ASPECT_VERTICAL;
    state
        .engine
        .render_short(
            &segments,
            &captions,
            vertical,
            output,
            claimed.has_audio,
            report,
        )
        .map_err(|err| err.to_string())
}

fn render_short_pair(
    state: &AppState,
    project_id: &str,
    claimed: &Claimed,
    original: &Sequence,
    tippy: &Sequence,
    horizontal: &Path,
    vertical: &Path,
    report: &mut dyn FnMut(f64),
) -> Result<(), String> {
    let segments = short_segments(claimed, original)?;
    let tippy_segments = short_segments(claimed, tippy)?;
    let same_editorial = segments.len() == tippy_segments.len()
        && segments
            .iter()
            .zip(tippy_segments.iter())
            .all(|(left, right)| left.start_ms == right.start_ms && left.end_ms == right.end_ms);
    if !same_editorial {
        render_current(state, claimed, original, horizontal, report)?;
        report(0.5);
        return render_current(state, claimed, tippy, vertical, report);
    }
    let captions = short_captions(original);
    let plan = vertical_plan_from_director_composition(state, project_id, claimed);
    state
        .engine
        .render_short_pair_with_vertical_plan(
            &segments,
            &captions,
            horizontal,
            vertical,
            claimed.has_audio,
            report,
            &plan,
        )
        .map_err(|err| err.to_string())
}

fn load_creator_composition(state: &AppState, project_id: &str) -> Option<serde_json::Value> {
    let store = lock(&state.store);
    let project = store.load_project(project_id).ok()?;
    if let Some(sequence) = project.sequences.iter().find(|sequence| sequence.variation.is_empty()) {
        if let Some(layout) = sequence.assembly_layout.clone() {
            return Some(layout);
        }
    }
    let path = store
        .project_dir(project_id)
        .ok()?
        .join("derived/director/creator-composition.json");
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
}

fn vertical_plan_from_composition_value(value: &serde_json::Value) -> crate::media::VerticalShortPlan {
    use crate::media::{VerticalShortLayout, VerticalShortPlan};
    let fitted = VerticalShortPlan::default();
    let layout = value
        .get("desktopLayout")
        .or_else(|| value.get("layout"))
        .and_then(|item| item.as_str())
        .unwrap_or("full");
    let facecam_str = value
        .get("facecam")
        .and_then(|item| item.as_str())
        .unwrap_or("");
    let facecam = parse_percent_rect_str(facecam_str).or_else(|| {
        parse_ratio_rect(value.get("webcam").and_then(|webcam| webcam.get("crop")))
    });
    let gameplay = parse_percent_rect_str(
        value
            .get("gameplay")
            .and_then(|item| item.as_str())
            .unwrap_or(""),
    )
    .or_else(|| parse_ratio_rect(value.get("gameplayCrop")));
    let safe_fallback = value
        .get("safeFallback")
        .and_then(|item| item.as_bool())
        .unwrap_or(false);
    let Some(facecam) = facecam else {
        return VerticalShortPlan {
            layout: if layout == "blurred" || safe_fallback {
                VerticalShortLayout::Blurred
            } else {
                VerticalShortLayout::Fitted
            },
            facecam: None,
            gameplay: None,
            facecam_stack: None,
            camera_shape: None,
        };
    };
    let vertical_layout = match layout {
        "reaction" => VerticalShortLayout::Reaction,
        "gameplay" | "gaming" | "gameplay-heavy" => VerticalShortLayout::GameplayFacecam,
        "balanced" => VerticalShortLayout::Split,
        "floating" => VerticalShortLayout::GameplayFacecam,
        "blurred" => VerticalShortLayout::Blurred,
        _ => VerticalShortLayout::Fitted,
    };
    let facecam_stack = value
        .get("webcamPlacement")
        .and_then(|item| item.as_str())
        .filter(|placement| *placement == "top" || *placement == "bottom")
        .map(str::to_string);
    let camera_shape = value
        .get("cameraShape")
        .and_then(|item| item.as_str())
        .map(str::to_string);
    VerticalShortPlan {
        layout: vertical_layout,
        facecam: Some(facecam),
        gameplay,
        facecam_stack,
        camera_shape,
    }
}

/// Resolve vertical Short framing from cached Intelligent Director composition.
/// Missing/uncertain facecam → fitted (never aggressive center crop).
fn vertical_plan_from_director_composition(
    state: &AppState,
    project_id: &str,
    claimed: &Claimed,
) -> crate::media::VerticalShortPlan {
    use crate::media::{VerticalShortLayout, VerticalShortPlan};
    if let Some(creator) = load_creator_composition(state, project_id) {
        return vertical_plan_from_composition_value(&creator);
    }
    let fitted = VerticalShortPlan::default();
    let root = lock(&state.store).root().to_path_buf();
    let jobs = crate::canonical::scanner_work_dir(&root, project_id, &claimed.media_id).join("jobs");
    let Ok(entries) = std::fs::read_dir(&jobs) else {
        return fitted;
    };
    for entry in entries.flatten() {
        let composition_path = entry.path().join("director-composition.json");
        if !composition_path.is_file() {
            continue;
        }
        let Ok(raw) = std::fs::read_to_string(&composition_path) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) else {
            continue;
        };
        let layout = value
            .get("desktopLayout")
            .or_else(|| value.get("layout"))
            .and_then(|item| item.as_str())
            .unwrap_or("full");
        let webcam = value.get("webcam").cloned().unwrap_or(serde_json::Value::Null);
        let has_facecam = webcam
            .get("hasFacecam")
            .and_then(|item| item.as_bool())
            .unwrap_or(false);
        let confidence = webcam
            .get("confidence")
            .and_then(|item| item.as_str())
            .unwrap_or("none");
        let reliable = has_facecam && matches!(confidence, "high" | "medium");
        if !reliable {
            return VerticalShortPlan {
                layout: if layout == "blurred" {
                    VerticalShortLayout::Blurred
                } else {
                    VerticalShortLayout::Fitted
                },
                facecam: None,
                gameplay: None,
                facecam_stack: None,
                camera_shape: None,
            };
        }
        let crop = parse_ratio_rect(webcam.get("crop"));
        let Some(facecam) = crop else {
            return fitted;
        };
        let gameplay = parse_ratio_rect(value.get("gameplay")).or_else(|| {
            let (x, y, w, h) = facecam;
            let right = 1.0 - (x + w);
            let left = x;
            let bottom = 1.0 - (y + h);
            let top = y;
            if right.max(left) >= bottom.max(top) {
                if right >= left {
                    Some((x + w, 0.0, right.max(0.2), 1.0))
                } else {
                    Some((0.0, 0.0, left.max(0.2), 1.0))
                }
            } else if bottom >= top {
                Some((0.0, y + h, 1.0, bottom.max(0.2)))
            } else {
                Some((0.0, 0.0, 1.0, top.max(0.2)))
            }
        });
        let vertical_layout = match layout {
            "reaction" => VerticalShortLayout::Reaction,
            "gameplay" | "gaming" | "gameplay-heavy" => VerticalShortLayout::GameplayFacecam,
            "balanced" => VerticalShortLayout::Split,
            "floating" => VerticalShortLayout::GameplayFacecam,
            "blurred" => VerticalShortLayout::Blurred,
            _ => VerticalShortLayout::Fitted,
        };
        return VerticalShortPlan {
            layout: vertical_layout,
            facecam: Some(facecam),
            gameplay,
            facecam_stack: None,
            camera_shape: None,
        };
    }
    fitted
}

fn parse_ratio_rect(value: Option<&serde_json::Value>) -> Option<(f64, f64, f64, f64)> {
    let obj = value?;
    let x = obj.get("x")?.as_f64()?;
    let y = obj.get("y")?.as_f64()?;
    let width = obj.get("width")?.as_f64()?;
    let height = obj.get("height")?.as_f64()?;
    if ![x, y, width, height].iter().all(|v| v.is_finite()) || width <= 0.0 || height <= 0.0 {
        return None;
    }
    Some((x, y, width, height))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jobs::JobState;
    use crate::media::{write_pcm16_wav, EngineStatus, FfmpegMediaEngine, MediaError, ProbeInfo};
    use std::path::Path;

    struct FakeEngine;

    impl MediaEngine for FakeEngine {
        fn availability(&self) -> EngineStatus {
            EngineStatus {
                ready: true,
                ffmpeg: true,
                ffprobe: true,
                message: "fake".into(),
            }
        }

        fn probe(&self, path: &Path) -> Result<ProbeInfo, MediaError> {
            if !path.is_file() {
                return Err(MediaError::Message("missing file".into()));
            }
            Ok(ProbeInfo {
                duration_ms: 2000,
                width: 320,
                height: 180,
                frame_rate: 24.0,
                video_codec: "mpeg4".into(),
                audio_codec: "aac".into(),
                size_bytes: 12,
            })
        }

        fn create_proxy(
            &self,
            _input: &Path,
            output: &Path,
            _duration_ms: u64,
            _has_audio: bool,
            progress: &mut dyn FnMut(f64),
        ) -> Result<(), MediaError> {
            if let Some(parent) = output.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::write(output, b"proxy").unwrap();
            progress(1.0);
            Ok(())
        }

        fn create_preview_window(
            &self,
            _input: &Path,
            output: &Path,
            _start_ms: u64,
            _window_ms: u64,
            _has_audio: bool,
            progress: &mut dyn FnMut(f64),
        ) -> Result<(), MediaError> {
            if let Some(parent) = output.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::write(output, b"preview-window").unwrap();
            progress(1.0);
            Ok(())
        }

        fn extract_audio(&self, _input: &Path, output: &Path) -> Result<(), MediaError> {
            let mut samples = vec![0i16; 96];
            samples[4] = 22000;
            write_pcm16_wav(output, &samples)
        }

        fn trim(
            &self,
            _input: &Path,
            output: &Path,
            _start_ms: u64,
            _end_ms: u64,
            _has_audio: bool,
        ) -> Result<(), MediaError> {
            std::fs::write(output, b"trim").map_err(|err| MediaError::Message(err.to_string()))
        }

        fn render_sequence(
            &self,
            _segments: &[crate::media::RenderSegment],
            output: &Path,
            _has_audio: bool,
        ) -> Result<(), MediaError> {
            std::fs::write(output, b"sequence").map_err(|err| MediaError::Message(err.to_string()))
        }

        fn render_short(
            &self,
            _segments: &[crate::media::RenderSegment],
            _captions: &[crate::media::ShortCaption],
            _vertical: bool,
            output: &Path,
            _has_audio: bool,
            progress: &mut dyn FnMut(f64),
        ) -> Result<(), MediaError> {
            if let Some(parent) = output.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::write(output, b"short").map_err(|err| MediaError::Message(err.to_string()))?;
            progress(1.0);
            Ok(())
        }

        fn create_thumbnail(
            &self,
            _input: &Path,
            output: &Path,
            _at_ms: u64,
        ) -> Result<(), MediaError> {
            if let Some(parent) = output.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::write(output, b"png").map_err(|err| MediaError::Message(err.to_string()))
        }

        fn detect_scenes(
            &self,
            _input: &Path,
            duration_ms: u64,
        ) -> Result<Vec<crate::media::SceneSpan>, MediaError> {
            Ok(vec![crate::media::SceneSpan {
                start_ms: 0,
                end_ms: duration_ms,
                thumbnail_path: None,
            }])
        }

        fn detect_silence(
            &self,
            _input: &Path,
            _duration_ms: u64,
        ) -> Result<Vec<crate::media::SilenceSpan>, MediaError> {
            Ok(vec![crate::media::SilenceSpan {
                start_ms: 100,
                end_ms: 400,
            }])
        }

        fn extract_speech(&self, _input: &Path, output: &Path) -> Result<(), MediaError> {
            write_pcm16_wav(output, &[0, 1000, 0])
        }

        fn export_video(
            &self,
            _input: &Path,
            output: &Path,
            _duration_ms: u64,
            _has_audio: bool,
            progress: &mut dyn FnMut(f64),
        ) -> Result<(), MediaError> {
            if let Some(parent) = output.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::write(output, b"export").unwrap();
            progress(1.0);
            Ok(())
        }
    }

    fn scripted_speech() -> crate::speech::ScriptedSpeech {
        crate::speech::ScriptedSpeech {
            text: "I was talking about GTA six".into(),
            start_ms: 12_400,
            end_ms: 15_000,
        }
    }

    fn state() -> (PathBuf, AppState) {
        // Keep Guard admission from deferring intensive discovery on busy CI hosts.
        std::env::set_var("TIPPY_TEST_MEMORY_PERCENT", "40");
        let root =
            std::env::temp_dir().join(format!("tippy-svc-{}", uuid::Uuid::new_v4().simple()));
        let state = AppState::open(
            root.clone(),
            Box::new(FakeEngine),
            Box::new(scripted_speech()),
        )
        .unwrap();
        (root, state)
    }

    #[test]
    fn import_proxy_waveform_export_and_reopen() {
        let (root, state) = state();
        let source = root.join("clip.mp4");
        std::fs::write(&source, b"original-bytes").unwrap();
        let created = create_project(&state, "Evening stream").unwrap();
        let imported = import_video(&state, &created.project_id, &source).unwrap();
        // Media-only import probes the recording. It does not create a recording thumbnail.
        assert_eq!(imported.jobs.len(), 1);
        assert!(!imported
            .jobs
            .iter()
            .any(|job| job.job_type == "create_proxy"));
        assert!(!imported
            .jobs
            .iter()
            .any(|job| job.job_type == "scout_moments" || job.job_type == "extract_audio"));
        assert!(imported
            .jobs
            .iter()
            .any(|job| job.job_type == "probe_media" && job.state == JobState::Queued));
        run_pending(&state, &created.project_id, &mut |_project, event| {
            assert!(crate::runtime::event_is_small(event));
        })
        .unwrap();
        let media_id = open_project(&state, &created.project_id)
            .unwrap()
            .media[0]
            .media_id
            .clone();
        start_media_analysis(&state, &created.project_id, &media_id).unwrap();
        run_pending(&state, &created.project_id, &mut |_project, event| {
            assert!(crate::runtime::event_is_small(event));
        })
        .unwrap();
        let mut project = open_project(&state, &created.project_id).unwrap();
        let media = &project.media[0];
        assert_eq!(media.probe.as_ref().unwrap().width, 320);
        assert!(media.proxy_path.is_none());
        assert!(!media.waveform.is_empty());
        assert!(media.waveform.iter().copied().fold(0f32, f32::max) > 0.4);
        assert!(media.thumbnail_path.is_some());
        assert!(!media.scenes.is_empty());
        assert_eq!(media.silences.len(), 1);
        assert_eq!(
            project.transcript.segments[0].text,
            "I was talking about GTA six"
        );
        let (message, hits) = crate::speech::answer_question(
            &project.transcript.segments,
            "Where did I talk about GTA VI?",
        )
        .unwrap();
        assert_eq!(hits[0].start_ms, 12_400);
        assert!(message.contains("0:12"));
        assert_eq!(project.moments.len(), 1);
        assert_eq!(project.moments[0].category, "Gameplay");
        assert!(project.moments[0].quote.to_lowercase().contains("gta"));
        assert!(!project.moments[0].explanation.is_empty());
        assert!(project.moments[0].preview_path.is_some());
        assert!(project.moments[0].end_ms > project.moments[0].start_ms);
        let encoded = serde_json::to_value(&project.moments[0]).unwrap();
        assert!(encoded.get("score").is_none());
        assert!(encoded.get("viralScore").is_none());
        let reply = ask_tippy(&state, Some(&project.project_id), "Find my best clips");
        assert!(reply.handled);
        assert!(!reply.connected);
        assert!(reply.message.contains("Gameplay"));
        assert_eq!(reply.hits[0].start_ms, project.moments[0].start_ms);
        assert!(project
            .jobs
            .iter()
            .all(|job| job.state == JobState::Completed));
        assert!(project
            .tippy_context
            .versions
            .iter()
            .any(|version| version.label == "Scouted moments"));
        assert!(project
            .tippy_context
            .versions
            .iter()
            .any(|version| version.label == "Transcribed video"));
        assert_eq!(std::fs::read(&source).unwrap(), b"original-bytes");
        export_video(&state, &project.project_id, &media.media_id).unwrap();
        run_pending(&state, &project.project_id, &mut |_, _| {}).unwrap();
        project = open_project(&state, &project.project_id).unwrap();
        assert_eq!(project.exports.len(), 1);
        assert!(project
            .tippy_context
            .versions
            .iter()
            .any(|version| version.label == "Exported video"));
        let reopened = AppState::open(
            root.clone(),
            Box::new(FakeEngine),
            Box::new(scripted_speech()),
        )
        .unwrap();
        let again = open_project(&reopened, &project.project_id).unwrap();
        assert_eq!(again.name, "Evening stream");
        assert_eq!(again.media.len(), 1);
        assert_eq!(again.owner_id, reopened.account.owner_id);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn create_four_shorts_stays_local_and_can_be_undone() {
        let (root, state) = state();
        let source = root.join("clip.mp4");
        std::fs::write(&source, b"original-bytes").unwrap();
        let created = create_project(&state, "Shorts").unwrap();
        import_video(&state, &created.project_id, &source).unwrap();
        run_pending(&state, &created.project_id, &mut |_, _| {}).unwrap();
        let media_id = open_project(&state, &created.project_id)
            .unwrap()
            .media[0]
            .media_id
            .clone();
        start_media_analysis(&state, &created.project_id, &media_id).unwrap();
        run_pending(&state, &created.project_id, &mut |_, _| {}).unwrap();
        let reply = ask_tippy(&state, Some(&created.project_id), "Create 4 Shorts");
        assert!(reply.handled);
        assert!(!reply.connected);
        assert_eq!(reply.message, "Tippy is making 1 Short.");
        let queued = open_project(&state, &created.project_id).unwrap();
        let short_jobs: Vec<_> = queued
            .jobs
            .iter()
            .filter(|job| job.job_type == "create_short")
            .collect();
        assert_eq!(short_jobs.len(), 1);
        assert_eq!(short_jobs[0].subject_id, queued.moments[0].moment_id);
        assert_eq!(short_jobs[0].agent, "clip_editor");
        assert!(short_jobs[0].explanation.contains("vertical Short"));
        let package = queued
            .jobs
            .iter()
            .find(|job| job.job_type == "package_content")
            .unwrap();
        let qa = queued
            .jobs
            .iter()
            .find(|job| job.job_type == "qa_content")
            .unwrap();
        assert_eq!(package.agent, "packaging_agent");
        assert_eq!(package.state, JobState::WaitingForDependency);
        assert!(package.explanation.contains("Nothing is published"));
        assert_eq!(qa.agent, "qa_agent");
        assert_eq!(qa.state, JobState::WaitingForDependency);
        let qa_id = qa.job_id.clone();
        let paused = pause_job(&state, &created.project_id, &qa_id).unwrap();
        assert_eq!(
            paused
                .jobs
                .iter()
                .find(|job| job.job_id == qa_id)
                .unwrap()
                .state,
            JobState::Paused
        );
        let resumed = resume_job(&state, &created.project_id, &qa_id).unwrap();
        assert_eq!(
            resumed
                .jobs
                .iter()
                .find(|job| job.job_id == qa_id)
                .unwrap()
                .state,
            JobState::WaitingForDependency
        );
        run_pending(&state, &created.project_id, &mut |_, _| {}).unwrap();
        let project = open_project(&state, &created.project_id).unwrap();
        let original = project
            .sequences
            .iter()
            .find(|sequence| sequence.variation == "original")
            .unwrap();
        let tippy = project
            .sequences
            .iter()
            .find(|sequence| sequence.variation == "tippy")
            .unwrap();
        assert_ne!(original.sequence_id, tippy.sequence_id);
        assert_eq!(original.clips.len(), tippy.clips.len());
        assert!(!original.captions.is_empty());
        assert_eq!(original.captions.len(), tippy.captions.len());
        assert_eq!(tippy.aspect_ratio, "9:16");
        assert_eq!(tippy.caption_theme, "Bold");
        assert_eq!(tippy.export_preset, "Short 9:16");
        assert!(!tippy.captions.is_empty());
        assert!(tippy.preview_path.as_ref().unwrap().ends_with(".mp4"));
        assert!(tippy
            .changes
            .iter()
            .all(|change| !change.label.to_lowercase().contains("viral")));
        assert!(tippy
            .changes
            .iter()
            .any(|change| change.label.contains("9:16")));
        assert!(project
            .sequences
            .iter()
            .any(|sequence| sequence.name == "Assembly"));
        let packaged = project
            .jobs
            .iter()
            .find(|job| job.job_type == "package_content")
            .unwrap();
        let checked = project
            .jobs
            .iter()
            .find(|job| job.job_type == "qa_content")
            .unwrap();
        assert_eq!(packaged.state, JobState::Completed);
        assert!(packaged.message.contains('—'));
        assert_eq!(checked.state, JobState::Completed);
        assert!(checked.message.contains("ready to review"));
        assert!(project
            .tippy_context
            .versions
            .iter()
            .any(|version| version.label == "Prepared a title and hook"));
        assert!(project
            .tippy_context
            .versions
            .iter()
            .any(|version| version.label == "Checked the Shorts"));
        let again = ask_tippy(&state, Some(&created.project_id), "Create 4 Shorts");
        assert_eq!(again.message, "Those moments already have Shorts.");
        let undone = undo_short_change(&state, &created.project_id, &tippy.sequence_id).unwrap();
        let tippy = undone
            .sequences
            .iter()
            .find(|sequence| sequence.variation == "tippy")
            .unwrap();
        // Latest change is crop; first undo restores source aspect.
        assert_eq!(tippy.aspect_ratio, "source");
        let undone = undo_short_change(&state, &created.project_id, &tippy.sequence_id).unwrap();
        let tippy = undone
            .sequences
            .iter()
            .find(|sequence| sequence.variation == "tippy")
            .unwrap();
        assert!(tippy.export_preset.is_empty());
        assert!(undone
            .jobs
            .iter()
            .any(|job| job.job_type == "refresh_short"));
        run_pending(&state, &created.project_id, &mut |_, _| {}).unwrap();
        accept_short_changes(&state, &created.project_id, &tippy.sequence_id).unwrap();
        export_short(&state, &created.project_id, &tippy.sequence_id).unwrap();
        run_pending(&state, &created.project_id, &mut |_, _| {}).unwrap();
        let exported = open_project(&state, &created.project_id).unwrap();
        assert!(exported
            .exports
            .iter()
            .any(|item| item.sequence_id == tippy.sequence_id));
        assert!(exported
            .tippy_context
            .versions
            .iter()
            .any(|version| version.label == "Created a Short"));
        assert!(exported
            .tippy_context
            .versions
            .iter()
            .any(|version| version.label == "Undid a change"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn cancelled_probe_before_finish_requeues_on_open_without_probe_metadata() {
        let (root, state) = state();
        let source = root.join("clip.mp4");
        std::fs::write(&source, b"bytes").unwrap();
        let project = create_project(&state, "Probe interrupt").unwrap();
        import_video(&state, &project.project_id, &source).unwrap();
        {
            let store = lock(&state.store);
            let mut saved = store.load_project(&project.project_id).unwrap();
            crate::runtime::settle_interrupted(&mut saved);
            store.save_project(&saved, true).unwrap();
        }
        let reopened = open_project(&state, &project.project_id).unwrap();
        assert!(reopened.media[0].probe.is_none());
        assert!(reopened.sequences[0]
            .editor
            .clips
            .iter()
            .all(|clip| clip.source_out_ms == 0));
        assert!(reopened.jobs.iter().any(|job| {
            job.job_type == "probe_media"
                && matches!(job.state, JobState::Retrying | JobState::Queued | JobState::Ready)
        }));
        run_pending(&state, &project.project_id, &mut |_, _| {}).unwrap();
        let probed = open_project(&state, &project.project_id).unwrap();
        assert_eq!(probed.media[0].probe.as_ref().unwrap().duration_ms, 2000);
        assert!(probed.sequences[0]
            .editor
            .clips
            .iter()
            .any(|clip| clip.source_out_ms > 0));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn interrupted_running_job_is_cancelled_on_relaunch() {
        let (root, state) = state();
        let source = root.join("clip.mp4");
        std::fs::write(&source, b"bytes").unwrap();
        let project = create_project(&state, "Crash").unwrap();
        import_video(&state, &project.project_id, &source).unwrap();
        {
            let store = lock(&state.store);
            let mut saved = store.load_project(&project.project_id).unwrap();
            saved.jobs[0].state = JobState::Running;
            store.save_project(&saved, true).unwrap();
        }
        drop(state);
        let relaunched = AppState::open(
            root.clone(),
            Box::new(FakeEngine),
            Box::new(scripted_speech()),
        )
        .unwrap();
        let ids = recover_all(&relaunched);
        assert_eq!(ids, vec![project.project_id.clone()]);
        let settled = lock(&relaunched.store)
            .load_project(&project.project_id)
            .unwrap();
        assert!(settled.jobs.iter().any(|job| {
            job.state == JobState::Cancelled && job.message.contains("Tippy closed")
        }));
        let opened = open_project(&relaunched, &project.project_id).unwrap();
        assert!(opened.jobs.iter().any(|job| {
            job.job_type == "probe_media" && job.state == JobState::Retrying
        }));
        assert!(opened.media[0].probe.is_none());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn intensive_resume_refuses_while_emergency_active() {
        let (root, state) = state();
        let source = root.join("clip.mp4");
        std::fs::write(&source, b"bytes").unwrap();
        let project = create_project(&state, "Emergency").unwrap();
        import_video(&state, &project.project_id, &source).unwrap();
        run_pending(&state, &project.project_id, &mut |_, _| {}).unwrap();
        let media_id = open_project(&state, &project.project_id)
            .unwrap()
            .media[0]
            .media_id
            .clone();
        // Analysis is explicit after media-only import — that is what enqueues intensive jobs.
        start_media_analysis(&state, &project.project_id, &media_id).unwrap();
        {
            let store = lock(&state.store);
            let mut saved = store.load_project(&project.project_id).unwrap();
            for job in &mut saved.jobs {
                if crate::runtime::is_intensive_discovery(&job.job_type) {
                    job.state = JobState::Paused;
                    job.message = "paused for test".into();
                }
            }
            store.save_project(&saved, true).unwrap();
        }
        let mut guard = crate::guard::load_state(&root);
        guard.emergency_active = true;
        guard.crash_recovery = true;
        guard.last_issue = Some("critical_memory".into());
        crate::guard::save_state(&root, &guard).unwrap();
        let intensive = open_project(&state, &project.project_id)
            .unwrap()
            .jobs
            .into_iter()
            .find(|job| crate::runtime::is_intensive_discovery(&job.job_type))
            .expect("intensive job");
        let err = resume_job(&state, &project.project_id, &intensive.job_id).unwrap_err();
        assert!(
            err.to_string().to_lowercase().contains("emergency"),
            "expected emergency refusal, got {err}"
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn killed_writer_keeps_the_last_snapshot() {
        let (root, state) = state();
        let project = create_project(&state, "Autosave").unwrap();
        let dir = root.join("projects").join(&project.project_id);
        std::fs::write(dir.join("project.json"), b"{not-json").unwrap();
        let (recovered, settled) = lock(&state.store)
            .recover_on_launch(&project.project_id)
            .unwrap();
        assert_eq!(recovered.name, "Autosave");
        assert!(!settled);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn real_ffmpeg_import_round_trip() {
        let engine = FfmpegMediaEngine::status();
        assert!(engine.ready, "{}", engine.message);
        std::env::set_var("TIPPY_TEST_MEMORY_PERCENT", "40");
        let root =
            std::env::temp_dir().join(format!("tippy-real-{}", uuid::Uuid::new_v4().simple()));
        let state = AppState::open(
            root.clone(),
            Box::new(FfmpegMediaEngine),
            Box::new(scripted_speech()),
        )
        .unwrap();
        let source = root.join("bars.mp4");
        crate::media::render_color_bars(&source).unwrap();
        let project = create_project(&state, "Color bars").unwrap();
        import_video(&state, &project.project_id, &source).unwrap();
        run_pending(&state, &project.project_id, &mut |_, _| {}).unwrap();
        let loaded = open_project(&state, &project.project_id).unwrap();
        let media = &loaded.media[0];
        assert!(media.probe.as_ref().unwrap().duration_ms >= 1500);
        assert!(media.proxy_path.is_none());
        assert!(media.thumbnail_path.is_none());
        assert!(media.waveform.is_empty());
        assert!(!loaded
            .jobs
            .iter()
            .any(|job| job.job_type == "create_proxy" || job.job_type == "scout_moments"));
        assert_eq!(
            loaded
                .jobs
                .iter()
                .filter(|job| job.job_type == "probe_media" || job.job_type == "create_thumbnail")
                .count(),
            1
        );
        export_video(&state, &loaded.project_id, &media.media_id).unwrap();
        run_pending(&state, &loaded.project_id, &mut |_, _| {}).unwrap();
        let exported = open_project(&state, &loaded.project_id).unwrap();
        assert!(std::path::Path::new(&exported.exports[0].path).is_file());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn editor_save_version_uses_creator_language() {
        let (root, state) = state();
        let source = root.join("clip.mp4");
        std::fs::write(&source, b"original-bytes").unwrap();
        let created = create_project(&state, "Edit").unwrap();
        import_video(&state, &created.project_id, &source).unwrap();
        run_pending(&state, &created.project_id, &mut |_, _| {}).unwrap();
        let project = open_project(&state, &created.project_id).unwrap();
        let assembly = project
            .sequences
            .iter()
            .find(|sequence| sequence.variation.is_empty())
            .unwrap();
        let tracks: Vec<_> = assembly
            .editor
            .clips
            .iter()
            .map(|clip| clip.track.as_str())
            .collect();
        assert_eq!(tracks, vec!["v1", "v2", "a1", "a2"]);
        assert!(!assembly.captions.is_empty());
        let saved = edit_timeline(
            &state,
            &created.project_id,
            TimelineEdit {
                op: "save_version".into(),
                ..TimelineEdit::default()
            },
        )
        .unwrap();
        assert!(saved
            .tippy_context
            .versions
            .iter()
            .any(|version| version.label == "Saved this edit"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn balanced_export_composition_spec_carries_webcam_controls() {
        let settings = AssemblyLayout {
            layout: "balanced".into(),
            facecam: "75,0,25,25".into(),
            gameplay: "0,0,75,100".into(),
            placement_mode: Some("manual".into()),
            webcam_placement: Some("bottom".into()),
            camera_shape: Some("circular".into()),
            camera_size: Some(40.0),
            camera_x: Some(90.0),
            camera_y: Some(10.0),
            caption_font: None,
            caption_color: None,
            caption_position: None,
            caption_outline: None,
            caption_shadow: None,
            audio_gain: None,
            audio_muted: None,
            fade_in_ms: None,
            fade_out_ms: None,
            audio_track: None,
            camera_source: None,
            audio_source: None,
        };
        let spec = build_export_composition_spec(&settings);
        assert_eq!(spec["contractVersion"], "directorCompositionContract.v1");
        assert_eq!(spec["desktopLayout"], "balanced");
        assert_eq!(spec["webcamPlacement"], "bottom");
        assert_eq!(spec["cameraShape"], "circular");
        assert_eq!(spec["facecam"], "75,0,25,25");
        assert_eq!(spec["gameplay"], "0,0,75,100");
        assert_eq!(spec["vertical"]["webcamPanelShare"], 0.35);
        let plan = vertical_plan_from_composition_value(&spec);
        assert_eq!(plan.facecam_stack.as_deref(), Some("bottom"));
    }

    #[test]
    fn automatic_facecam_does_not_invent_generic_top_right() {
        let settings = AssemblyLayout {
            layout: "floating".into(),
            facecam: String::new(),
            gameplay: String::new(),
            placement_mode: Some("automatic".into()),
            webcam_placement: Some("automatic".into()),
            camera_shape: Some("circular".into()),
            camera_size: Some(35.0),
            camera_x: Some(92.0),
            camera_y: Some(8.0),
            caption_font: None,
            caption_color: None,
            caption_position: None,
            caption_outline: None,
            caption_shadow: None,
            audio_gain: None,
            audio_muted: None,
            fade_in_ms: None,
            fade_out_ms: None,
            audio_track: None,
            camera_source: None,
            audio_source: None,
        };
        let spec = build_export_composition_spec(&settings);
        assert_eq!(spec["facecam"], "");
        assert_ne!(spec["facecam"], GENERIC_TOP_RIGHT_CROP);
        assert_eq!(spec["webcam"]["hasFacecam"], false);
    }

    #[test]
    fn generate_refuses_when_engine_sha_mismatches_pin() {
        let flags = crate::flags::FeatureFlags::default();
        let err = crate::engine_pin::require_expected_engine(&flags).unwrap_err();
        assert!(err.contains("Generate refused"));
        assert!(err.contains("expected: 0292bab5"));
        assert!(!err.contains("expected: 5e9fb55e"));
        assert!(!err.contains("expected: 05baf90e"));
        assert!(!err.contains("expected: 53a626b4"));
        assert!(!err.contains("expected: 23e1295f"));
        assert!(!err.contains("expected: 8be1613d"));
        assert!(!err.contains("expected: fc63404b"));
        assert!(!err.contains("expected: 352a423f"));
        assert!(!err.contains("expected: 29cffe26"));
        assert!(!err.contains("expected: af50ef84"));
        assert!(!err.contains("expected: 5edfed96"));
        assert!(!err.contains("expected: d170b1d0"));
        assert!(!err.contains("expected: 9d0b6b61"));
        assert!(!err.contains("expected: d19f4ca5"));
        assert!(!err.contains("expected: c8128e51"));
        assert!(!err.contains("expected: ef6d8bc4"));
        assert!(!err.contains("expected: 89d3db5c"));
        assert!(!err.contains("expected: ffc04213"));
        assert!(!err.contains("expected: 4500291c"));
    }

    #[test]
    fn floating_assembly_json_keeps_circular_mask_shape() {
        let settings = AssemblyLayout {
            layout: "floating".into(),
            facecam: "82.5000,3.3333,15.0000,20.0000".into(),
            gameplay: String::new(),
            placement_mode: Some("manual".into()),
            webcam_placement: Some("automatic".into()),
            camera_shape: Some("rectangular".into()),
            camera_size: Some(35.0),
            camera_x: Some(92.0),
            camera_y: Some(8.0),
            caption_font: None,
            caption_color: None,
            caption_position: None,
            caption_outline: None,
            caption_shadow: None,
            audio_gain: None,
            audio_muted: None,
            fade_in_ms: None,
            fade_out_ms: None,
            audio_track: None,
            camera_source: None,
            audio_source: None,
        };
        let spec = build_export_composition_spec(&settings);
        assert_eq!(spec["maskShape"], "circular");
        assert_eq!(spec["cameraShape"], "circular");
        assert_eq!(spec["webcam"]["maskShape"], "circular");
        assert_eq!(spec["webcam"]["hasFacecam"], true);
        let request = json!({ "compositionSpec": spec });
        assert_eq!(request["compositionSpec"]["maskShape"], "circular");
        assert_eq!(request["compositionSpec"]["webcam"]["maskShape"], "circular");
    }

    #[test]
    fn scanner_export_routes_floating_through_assembly() {
        assert_eq!(canonical_scanner_layout("floating"), Some("floating"));
        assert_eq!(canonical_scanner_layout("gameplay-only"), Some("gameplay"));
        assert_eq!(canonical_scanner_layout("reaction"), None);
        assert_eq!(resolve_vertical_scanner_layout("full", "", None), "floating");
        assert_eq!(
            resolve_vertical_scanner_layout("full", "78,8,18,24", None),
            "floating"
        );
        assert_eq!(
            resolve_vertical_scanner_layout("balanced", "78,8,18,24", None),
            "balanced"
        );
        assert_eq!(
            resolve_vertical_scanner_layout("horizontal-full", "", None),
            "floating"
        );
        assert!(!is_finished_portrait_clip(1080, 1920, "full"));
        assert!(is_finished_portrait_clip(1080, 1920, "gameplay"));
        assert!(is_finished_portrait_clip(1080, 1920, "floating"));
        assert!(is_forbidden_generic_facecam("70,5,28,32"));
        assert!(is_forbidden_generic_facecam("70, 5, 28, 32"));
        assert!(!is_forbidden_generic_facecam("75,0,25,25"));
        let worker = director_assembly_worker(Path::new("/tmp/engine"));
        assert_eq!(worker.file_name().and_then(|name| name.to_str()), Some("desktopAssembly.ts"));
        assert_ne!(worker.file_name().and_then(|name| name.to_str()), Some("desktopDirector.ts"));
    }

    #[test]
    fn close_and_reopen_after_cancel_is_not_crash_recovery() {
        let (root, state) = state();
        let source = root.join("clip.mp4");
        std::fs::write(&source, b"bytes").unwrap();
        let project = create_project(&state, "Cancel close").unwrap();
        let imported = import_video(&state, &project.project_id, &source).unwrap();
        let media_id = imported.media[0].media_id.clone();
        let work = crate::canonical::scanner_work_dir(&root, &project.project_id, &media_id);
        let job = work.join("jobs").join("closehash");
        std::fs::create_dir_all(job.join("analysis-cache").join("key")).unwrap();
        crate::atomic::write_json(
            &work.join("intensive-work.marker.json"),
            &serde_json::json!({
                "schema": "tippy.intensive-marker.v1",
                "pid": 0,
                "startedAt": "2026-12-18T02:00:00.000Z",
                "kind": "analysis",
                "cleanExit": false
            }),
        )
        .unwrap();
        crate::atomic::write_json(
            &job.join("intensive-work.marker.json"),
            &serde_json::json!({
                "schema": "tippy.intensive-marker.v1",
                "pid": 21780,
                "startedAt": "2026-12-18T02:00:00.000Z",
                "kind": "analysis",
                "cleanExit": false
            }),
        )
        .unwrap();
        crate::atomic::write_json(
            &job.join("source-identity.json"),
            &serde_json::json!({ "id": "closehash" }),
        )
        .unwrap();
        {
            let store = lock(&state.store);
            let mut saved = store.load_project(&project.project_id).unwrap();
            saved.jobs[0].state = JobState::Running;
            store.save_project(&saved, true).unwrap();
        }
        shutdown_cancel_all_work(&state).unwrap();
        let nested: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(job.join("intensive-work.marker.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(nested["exitReason"], "user-cancelled");
        drop(state);
        let relaunched = AppState::open(
            root.clone(),
            Box::new(FakeEngine),
            Box::new(scripted_speech()),
        )
        .unwrap();
        let ids = recover_all(&relaunched);
        assert!(ids.is_empty(), "intentional close already settled jobs");
        let guard = crate::guard::on_crash_safe_startup(&root, ids.len());
        assert!(!guard.crash_recovery);
        assert!(!guard.emergency_active);
        if crate::guard::runtime_data_dir() != Some(root.as_path()) {
            let _ = std::fs::remove_dir_all(root);
        }
    }

    fn write_checkpoint_fixture(
        work: &std::path::Path,
        media: &crate::project::MediaAsset,
        last_completed: i64,
        source_path: &str,
        size_bytes: u64,
        status: &str,
        crash_marker: bool,
    ) {
        let job = work.join("jobs").join("resumehash");
        let cache = job.join("analysis-cache").join("key");
        std::fs::create_dir_all(&cache).unwrap();
        crate::atomic::write_json(
            &job.join("source-identity.json"),
            &serde_json::json!({ "id": "resumehash" }),
        )
        .unwrap();
        let marker = if crash_marker {
            serde_json::json!({
                "schema": "tippy.intensive-marker.v1",
                "pid": 2147000111u64,
                "startedAt": "2026-12-18T02:25:38.840Z",
                "kind": "analysis",
                "cleanExit": false
            })
        } else {
            serde_json::json!({
                "schema": "tippy.intensive-marker.v1",
                "pid": 0,
                "startedAt": "2026-12-18T02:25:38.840Z",
                "kind": "analysis",
                "cleanExit": false,
                "exitReason": "user-cancelled"
            })
        };
        crate::atomic::write_json(&job.join("intensive-work.marker.json"), &marker).unwrap();
        crate::atomic::write_json(
            &job.join("longform-stage.json"),
            &serde_json::json!({
                "status": status,
                "lastCompletedIndex": last_completed,
                "windowCount": 42
            }),
        )
        .unwrap();
        crate::atomic::write_json(
            &cache.join("longform-checkpoint.json"),
            &serde_json::json!({
                "version": "tippy.longform-checkpoint.v1",
                "schemaVersion": 3,
                "status": status,
                "lastCompletedIndex": last_completed,
                "identity": {
                    "sourcePath": source_path,
                    "sizeBytes": size_bytes
                }
            }),
        )
        .unwrap();
        for index in 0..=last_completed {
            std::fs::write(cache.join(format!("window-{index}.json")), b"{\"index\":0}").unwrap();
        }
        let _ = media;
    }

    fn insert_canonical_job(
        state: &AppState,
        project_id: &str,
        media_id: &str,
        job_state: JobState,
        error: Option<&str>,
    ) -> String {
        let store = lock(&state.store);
        let mut project = store.load_project(project_id).unwrap();
        let job_id = format!("job_canonical_{}", uuid::Uuid::new_v4().simple());
        project.jobs.push(Job {
            job_id: job_id.clone(),
            project_id: project_id.into(),
            job_type: "canonical_vod_job".into(),
            agent: "vod_intelligence".into(),
            state: job_state,
            progress: 0.45,
            dependencies: vec![],
            created_at: crate::project::now_iso(),
            started_at: Some(crate::project::now_iso()),
            completed_at: Some(crate::project::now_iso()),
            error: error.map(|value| value.into()),
            media_id: media_id.into(),
            message: if job_state == JobState::Failed {
                "Failed".into()
            } else {
                "Cancelled".into()
            },
            subject_id: String::new(),
            explanation: "Running canonical VOD intelligence on your recording.".into(),
        });
        store.save_project(&project, true).unwrap();
        job_id
    }

    fn prepared_canonical_project() -> (PathBuf, AppState, String, crate::project::MediaAsset) {
        crate::guard::record_telemetry_ok();
        let (root, state) = state();
        let source = root.join("clip.mp4");
        std::fs::write(&source, b"bytes").unwrap();
        let project = create_project(&state, "Resume").unwrap();
        let imported = import_video(&state, &project.project_id, &source).unwrap();
        run_pending(&state, &project.project_id, &mut |_, _| {}).unwrap();
        let media = open_project(&state, &project.project_id)
            .unwrap()
            .media[0]
            .clone();
        let _ = imported;
        (root, state, project.project_id, media)
    }

    #[test]
    fn failed_canonical_job_with_checkpoint_resumes_same_job() {
        let (root, state, project_id, media) = prepared_canonical_project();
        let work = crate::canonical::scanner_work_dir(&root, &project_id, &media.media_id);
        write_checkpoint_fixture(
            &work,
            &media,
            7,
            &media.original_path,
            media.source_bytes,
            "cancelled",
            false,
        );
        let job_id = insert_canonical_job(
            &state,
            &project_id,
            &media.media_id,
            JobState::Failed,
            Some("canonical session blocked"),
        );
        let find_ai = start_media_analysis(&state, &project_id, &media.media_id).unwrap_err();
        assert!(find_ai.to_string().contains("will not restart"));
        let resumed = resume_job(&state, &project_id, &job_id).unwrap();
        let job = resumed.jobs.iter().find(|job| job.job_id == job_id).unwrap();
        assert_eq!(job.job_id, job_id);
        assert_eq!(job.state, JobState::Queued);
        assert!((job.progress - 0.45).abs() < f64::EPSILON);
        assert!(work
            .join("jobs")
            .join("resumehash")
            .join("analysis-cache")
            .join("key")
            .join("window-7.json")
            .is_file());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn cancelled_and_crash_checkpoints_resume_after_guard_allows() {
        let (root, state, project_id, media) = prepared_canonical_project();
        let work = crate::canonical::scanner_work_dir(&root, &project_id, &media.media_id);
        write_checkpoint_fixture(
            &work,
            &media,
            7,
            &media.original_path,
            media.source_bytes,
            "running",
            true,
        );
        let job_id = insert_canonical_job(
            &state,
            &project_id,
            &media.media_id,
            JobState::Cancelled,
            None,
        );
        let resumed = resume_job(&state, &project_id, &job_id).unwrap();
        assert_eq!(
            resumed
                .jobs
                .iter()
                .find(|job| job.job_id == job_id)
                .unwrap()
                .state,
            JobState::Queued
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn missing_or_corrupt_checkpoint_refuses_resume_without_restart() {
        let (root, state, project_id, media) = prepared_canonical_project();
        let work = crate::canonical::scanner_work_dir(&root, &project_id, &media.media_id);
        std::fs::create_dir_all(work.join("jobs").join("resumehash")).unwrap();
        let job_id = insert_canonical_job(
            &state,
            &project_id,
            &media.media_id,
            JobState::Failed,
            Some("provider failed"),
        );
        let missing = resume_job(&state, &project_id, &job_id).unwrap_err();
        assert!(missing.to_string().contains("will not restart"));
        let cache = work
            .join("jobs")
            .join("resumehash")
            .join("analysis-cache")
            .join("key");
        std::fs::create_dir_all(&cache).unwrap();
        std::fs::write(cache.join("longform-checkpoint.json"), b"{not-json").unwrap();
        let corrupt = resume_job(&state, &project_id, &job_id).unwrap_err();
        assert!(corrupt.to_string().to_lowercase().contains("unreadable")
            || corrupt.to_string().contains("will not restart"));
        let still = open_project(&state, &project_id).unwrap();
        assert_eq!(
            still.jobs.iter().find(|job| job.job_id == job_id).unwrap().state,
            JobState::Failed
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn recording_identity_mismatch_refuses_resume() {
        let (root, state, project_id, media) = prepared_canonical_project();
        let work = crate::canonical::scanner_work_dir(&root, &project_id, &media.media_id);
        write_checkpoint_fixture(
            &work,
            &media,
            7,
            r"E:\other\foreign.mp4",
            media.source_bytes,
            "cancelled",
            false,
        );
        let job_id = insert_canonical_job(
            &state,
            &project_id,
            &media.media_id,
            JobState::Failed,
            Some("failed"),
        );
        let err = resume_job(&state, &project_id, &job_id).unwrap_err();
        assert!(err.to_string().contains("different recording"));
        let start = start_media_analysis(&state, &project_id, &media.media_id).unwrap_err();
        assert!(start.to_string().contains("will not restart"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn guard_crash_lock_refuses_resume_until_safe_mode() {
        let (root, state, project_id, media) = prepared_canonical_project();
        let work = crate::canonical::scanner_work_dir(&root, &project_id, &media.media_id);
        write_checkpoint_fixture(
            &work,
            &media,
            7,
            &media.original_path,
            media.source_bytes,
            "cancelled",
            true,
        );
        let job_id = insert_canonical_job(
            &state,
            &project_id,
            &media.media_id,
            JobState::Failed,
            Some("crash"),
        );
        let crashed = crate::guard::on_crash_safe_startup(&root, 1);
        assert!(crashed.crash_recovery);
        let err = resume_job(&state, &project_id, &job_id).unwrap_err();
        assert!(
            err.to_string().to_lowercase().contains("guard")
                || err.to_string().to_lowercase().contains("crash")
                || err.to_string().to_lowercase().contains("emergency")
        );
        crate::guard::resume_safe_mode(&root).unwrap();
        crate::guard::record_telemetry_ok();
        let resumed = resume_job(&state, &project_id, &job_id).unwrap();
        assert_eq!(
            resumed
                .jobs
                .iter()
                .find(|job| job.job_id == job_id)
                .unwrap()
                .state,
            JobState::Queued
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn computer_restart_settles_running_job_and_keeps_checkpoint_resume() {
        let (root, state, project_id, media) = prepared_canonical_project();
        let work = crate::canonical::scanner_work_dir(&root, &project_id, &media.media_id);
        write_checkpoint_fixture(
            &work,
            &media,
            7,
            &media.original_path,
            media.source_bytes,
            "running",
            true,
        );
        let job_id = insert_canonical_job(
            &state,
            &project_id,
            &media.media_id,
            JobState::Running,
            None,
        );
        drop(state);
        let relaunched = AppState::open(
            root.clone(),
            Box::new(FakeEngine),
            Box::new(scripted_speech()),
        )
        .unwrap();
        let ids = recover_all(&relaunched);
        assert!(ids.iter().any(|id| id == &project_id));
        let settled = open_project(&relaunched, &project_id).unwrap();
        assert_eq!(
            settled
                .jobs
                .iter()
                .find(|job| job.job_id == job_id)
                .unwrap()
                .state,
            JobState::Cancelled
        );
        crate::guard::record_telemetry_ok();
        let resumed = resume_job(&relaunched, &project_id, &job_id).unwrap();
        assert_eq!(
            resumed
                .jobs
                .iter()
                .find(|job| job.job_id == job_id)
                .unwrap()
                .job_id,
            job_id
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn reopen_hydrates_recovered_webcam_geometry_without_changing_highlights() {
        let (root, state, project_id, media) = prepared_canonical_project();
        let mut project = open_project(&state, &project_id).unwrap();
        project.media[0].webcam_geometry = None;
        project.moments = vec![crate::project::Moment {
            moment_id: "enc_keep".into(),
            media_id: media.media_id.clone(),
            start_ms: 1500,
            end_ms: 7200,
            usable_ms: 5700,
            category: "Recommended".into(),
            quote: "Shield hold".into(),
            explanation: "Payoff after the wait".into(),
            preview_path: Some("frames/w1/sample-18.jpg".into()),
            scores: crate::project::MomentScores {
                hook_strength: 0.8,
                emotion: 0.7,
                clarity: 0.8,
                payoff: 0.9,
                pacing: 0.6,
                standalone_context: 0.8,
            },
        }];
        lock(&state.store).save_project(&project, true).unwrap();
        let job = crate::canonical::scanner_work_dir(&root, &project_id, &media.media_id)
            .join("jobs")
            .join("recovered");
        std::fs::create_dir_all(&job).unwrap();
        std::fs::write(
            job.join("webcam-detection.json"),
            r#"{"state":"uncertain","reason":"YuNet face boxes disagree on corner. Presence is not confirmed."}"#,
        )
        .unwrap();
        let uncertain = open_project(&state, &project_id).unwrap();
        assert!(uncertain.media[0].webcam_geometry.is_none());
        assert_eq!(uncertain.moments[0].moment_id, "enc_keep");
        assert_eq!(uncertain.moments[0].start_ms, 1500);
        assert_eq!(uncertain.moments[0].end_ms, 7200);
        std::fs::write(
            job.join("webcam-detection.json"),
            r#"{"state":"detected","corner":"bottom_right","shape":"rectangular","cropPercent":"74,68,22,24","reason":"Webcam detected at bottom-right (rectangular).","boxes":[{"corner":"bottom_right"},{"corner":"bottom_right"}]}"#,
        )
        .unwrap();
        let recovered = open_project(&state, &project_id).unwrap();
        let geometry = recovered.media[0]
            .webcam_geometry
            .as_ref()
            .expect("recovered crop");
        assert_eq!(geometry.crop, "74,68,22,24");
        assert_eq!(geometry.shape, "rectangular");
        assert_eq!(geometry.corner, "bottom-right");
        assert_eq!(geometry.source, "detected");
        assert_eq!(recovered.moments.len(), 1);
        assert_eq!(recovered.moments[0].moment_id, "enc_keep");
        assert_eq!(recovered.moments[0].start_ms, 1500);
        assert_eq!(recovered.moments[0].end_ms, 7200);
        assert_eq!(recovered.moments[0].category, "Recommended");
        assert_eq!(
            recovered.moments[0].preview_path.as_deref(),
            Some("frames/w1/sample-18.jpg")
        );
        let persisted = open_project(&state, &project_id).unwrap();
        assert_eq!(
            persisted.media[0]
                .webcam_geometry
                .as_ref()
                .map(|item| item.crop.as_str()),
            Some("74,68,22,24")
        );
        let _ = std::fs::remove_dir_all(root);
    }
}
