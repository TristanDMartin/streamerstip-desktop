//! Tippy Guard persistence + emergency stop (backend-owned, UI-independent).
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::atomic::write_json;
use crate::error::{DesktopError, DesktopResult};
use crate::jobs::JobState;
use crate::project::{now_iso, Project};
use crate::runtime::{pause_intensive_import_for_large_source, settle_interrupted, LARGE_SOURCE_BYTES};
use crate::sidecar::{self, ProcessKillResult};

pub const GUARD_STATE_FILE: &str = "tippy-guard-state.json";
pub const GUARD_SCHEMA: u32 = 1;
pub const MAX_CRASH_RESTARTS: u32 = 3;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GuardPersistedState {
    pub schema_version: u32,
    pub profile: String,
    pub crash_recovery: bool,
    pub emergency_active: bool,
    pub unclean_exit_count: u32,
    pub restart_loop_blocked: bool,
    pub last_issue: Option<String>,
    pub last_emergency_at: Option<String>,
    pub updated_at: String,
}

impl Default for GuardPersistedState {
    fn default() -> Self {
        Self {
            schema_version: GUARD_SCHEMA,
            profile: "automatic".into(),
            crash_recovery: false,
            emergency_active: false,
            unclean_exit_count: 0,
            restart_loop_blocked: false,
            last_issue: None,
            last_emergency_at: None,
            updated_at: now_iso(),
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GuardSnapshotDto {
    pub schema_version: u32,
    pub policy: &'static str,
    pub profile: String,
    pub level: String,
    pub crash_recovery: bool,
    pub emergency_active: bool,
    pub processing_allowed: bool,
    pub intensive_blocked: bool,
    pub restart_loop_blocked: bool,
    pub unclean_exit_count: u32,
    pub last_issue: Option<String>,
    pub last_heartbeat_at: String,
    pub message: String,
}

fn state_path(data_dir: &Path) -> PathBuf {
    data_dir.join(GUARD_STATE_FILE)
}

pub fn load_state(data_dir: &Path) -> GuardPersistedState {
    let path = state_path(data_dir);
    if !path.exists() {
        return GuardPersistedState::default();
    }
    fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn save_state(data_dir: &Path, state: &GuardPersistedState) -> DesktopResult<()> {
    write_json(&state_path(data_dir), state).map_err(DesktopError::from)
}

/// Called on app setup before any auto-work. Marks unclean exit if prior session
/// left the intensive marker / had running jobs settled.
pub fn on_crash_safe_startup(data_dir: &Path, recovered_projects: usize) -> GuardPersistedState {
    let mut state = load_state(data_dir);
    if recovered_projects > 0 || state.emergency_active {
        state.unclean_exit_count = state.unclean_exit_count.saturating_add(1);
        state.crash_recovery = true;
        state.emergency_active = true;
        state.last_issue = Some(
            "Tippy restarted after an unexpected stop. Intensive work stays paused."
                .into(),
        );
        state.last_emergency_at = Some(now_iso());
        if state.unclean_exit_count >= MAX_CRASH_RESTARTS {
            state.restart_loop_blocked = true;
            state.last_issue = Some(format!(
                "Tippy Guard blocked automatic intensive work after {} unexpected stops. Resume only manually.",
                state.unclean_exit_count
            ));
        }
    }
    state.updated_at = now_iso();
    let _ = save_state(data_dir, &state);
    state
}

pub fn set_profile(data_dir: &Path, profile: &str) -> DesktopResult<GuardPersistedState> {
    let allowed = [
        "automatic",
        "streaming_safe",
        "lightweight",
        "balanced",
        "high_performance",
    ];
    if !allowed.contains(&profile) {
        return Err(DesktopError::Message("Unknown Tippy Guard profile.".into()));
    }
    let mut state = load_state(data_dir);
    state.profile = profile.to_string();
    state.updated_at = now_iso();
    save_state(data_dir, &state)?;
    Ok(state)
}

pub fn acknowledge_emergency(data_dir: &Path) -> DesktopResult<GuardPersistedState> {
    let mut state = load_state(data_dir);
    // Acknowledgement dismisses the popup flag only; crash_recovery / restart loop stay until cleared.
    state.emergency_active = state.crash_recovery || state.restart_loop_blocked;
    state.updated_at = now_iso();
    save_state(data_dir, &state)?;
    Ok(state)
}

pub fn clear_crash_recovery(data_dir: &Path) -> DesktopResult<GuardPersistedState> {
    let mut state = load_state(data_dir);
    if state.restart_loop_blocked {
        return Err(DesktopError::Message(
            "Restart-loop protection is still active. Fix the host issue, then clear the Tippy Guard lock manually."
                .into(),
        ));
    }
    state.crash_recovery = false;
    state.emergency_active = false;
    state.unclean_exit_count = 0;
    state.last_issue = None;
    state.updated_at = now_iso();
    save_state(data_dir, &state)?;
    Ok(state)
}

/// Backend emergency stop: kill all sidecar trees, pause intensive jobs, persist Guard state.
pub fn emergency_stop(
    data_dir: &Path,
    projects: &mut [Project],
    issue: &str,
) -> DesktopResult<(GuardPersistedState, Vec<ProcessKillResult>)> {
    let kills = sidecar::emergency_stop_all();
    for project in projects.iter_mut() {
        let _ = settle_interrupted(project);
        for job in &mut project.jobs {
            if matches!(
                job.job_type.as_str(),
                "create_proxy"
                    | "extract_audio"
                    | "detect_silence"
                    | "detect_scenes"
                    | "transcribe_media"
                    | "scout_moments"
                    | "create_short"
                    | "create_export"
                    | "package_content"
            ) && !job.state.is_terminal()
            {
                job.state = JobState::Paused;
                job.message = format!("Tippy Guard emergency stop: {issue}");
            }
        }
        // Keep large-source deferral semantics if media is huge.
        if let Some(media) = project.media.first() {
            if let Ok(meta) = fs::metadata(&media.original_path) {
                if meta.len() >= LARGE_SOURCE_BYTES {
                    let _ = pause_intensive_import_for_large_source(project, meta.len());
                }
            }
        }
        project.touch();
    }
    let mut state = load_state(data_dir);
    state.emergency_active = true;
    state.crash_recovery = true;
    state.last_issue = Some(issue.to_string());
    state.last_emergency_at = Some(now_iso());
    state.updated_at = now_iso();
    save_state(data_dir, &state)?;
    Ok((state, kills))
}

pub fn snapshot_dto(state: &GuardPersistedState) -> GuardSnapshotDto {
    let intensive_blocked =
        state.crash_recovery || state.emergency_active || state.restart_loop_blocked;
    let level = if state.restart_loop_blocked || state.crash_recovery {
        "crash_recovery"
    } else if state.emergency_active {
        "critical"
    } else {
        "normal"
    };
    GuardSnapshotDto {
        schema_version: GUARD_SCHEMA,
        policy: "tippy.guard.v1",
        profile: state.profile.clone(),
        level: level.into(),
        crash_recovery: state.crash_recovery,
        emergency_active: state.emergency_active,
        processing_allowed: !intensive_blocked,
        intensive_blocked,
        restart_loop_blocked: state.restart_loop_blocked,
        unclean_exit_count: state.unclean_exit_count,
        last_issue: state.last_issue.clone(),
        last_heartbeat_at: now_iso(),
        message: state
            .last_issue
            .clone()
            .unwrap_or_else(|| "Tippy Guard ready.".into()),
    }
}

pub fn stage_timeout_ms(job_type: &str) -> u64 {
    match job_type {
        "transcribe_media" | "create_proxy" | "extract_audio" => 15 * 60 * 1000,
        _ => 3 * 60 * 1000,
    }
}

/// Pause Running jobs that never reported progress (stalled stage handling).
pub fn pause_stalled_jobs(project: &mut Project) -> usize {
    let mut paused = 0usize;
    for job in &mut project.jobs {
        if job.state == JobState::Running && job.progress < 0.01 {
            job.state = JobState::Paused;
            job.message =
                "Tippy Guard paused a stalled stage (no verified progress). Resume manually."
                    .into();
            paused += 1;
        }
    }
    paused
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::Project;
    use crate::runtime::{plan_import, Orchestrator};

    #[test]
    fn restart_loop_blocks_after_max_crashes() {
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let mut state = GuardPersistedState::default();
        state.emergency_active = true;
        save_state(&dir, &state).unwrap();
        let mut last = GuardPersistedState::default();
        for _ in 0..MAX_CRASH_RESTARTS {
            last = on_crash_safe_startup(&dir, 1);
        }
        assert!(last.restart_loop_blocked);
        assert!(last.crash_recovery);
        assert!(last.unclean_exit_count >= MAX_CRASH_RESTARTS);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn snapshot_reports_intensive_blocked_in_crash_recovery() {
        let state = GuardPersistedState {
            crash_recovery: true,
            emergency_active: true,
            ..GuardPersistedState::default()
        };
        let snap = snapshot_dto(&state);
        assert_eq!(snap.level, "crash_recovery");
        assert!(snap.intensive_blocked);
        assert!(!snap.processing_allowed);
    }

    #[test]
    fn pause_stalled_zero_progress_running_jobs() {
        let mut project = Project::create("Stall", "owner_1");
        Orchestrator.enqueue(&mut project, "media_1", &plan_import());
        project.jobs[0].state = JobState::Running;
        project.jobs[0].progress = 0.0;
        project.jobs[0].started_at = Some(now_iso());
        assert!(pause_stalled_jobs(&mut project) >= 1);
        assert_eq!(project.jobs[0].state, JobState::Paused);
    }
}
