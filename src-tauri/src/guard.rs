//! Tippy Guard persistence + emergency stop (backend-owned, UI-independent).
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

use crate::atomic::write_json;
use crate::error::{DesktopError, DesktopResult};
use crate::jobs::JobState;
use crate::project::{now_iso, Project};
use crate::resources::{self, PressureBand};
use crate::runtime::is_intensive_discovery;
use crate::sidecar::{self, ProcessKillResult};

pub const GUARD_STATE_FILE: &str = "tippy-guard-state.json";
pub const GUARD_SCHEMA: u32 = 1;
pub const MAX_CRASH_RESTARTS: u32 = 3;
pub const CANONICAL_SESSION_ADMIT_KIND: &str = "canonical_session";

static RUNTIME_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();
/// Test-only: explicit Unavailable inject for admit paths (default surface starts
/// unavailable, so we must not treat that as an intentional inject).
#[cfg(test)]
static TEST_TELEMETRY_UNAVAILABLE_INJECTED: AtomicBool = AtomicBool::new(false);
/// Process-local only: never written into flags.json / production config.
static CANONICAL_SESSION_AUTHORIZED: AtomicBool = AtomicBool::new(false);
static CANONICAL_SESSION_BLOCK_REASON: Mutex<Option<String>> = Mutex::new(None);
/// When true, Browse must not silently fall back to Rust Scout.
static CANONICAL_SCOUT_FALLBACK_FORBIDDEN: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone)]
struct SafetySurface {
    telemetry_health: String,
    containment_status: String,
    containment_verified: bool,
    active_ai_provider: Option<String>,
    processing_stage: Option<String>,
    analysis_windows_completed: Option<u32>,
    analysis_windows_total: Option<u32>,
    last_verified_checkpoint: Option<String>,
    worker_memory_mb: Option<f64>,
    last_telemetry_ok_ms: u64,
}

impl Default for SafetySurface {
    fn default() -> Self {
        Self {
            telemetry_health: "unavailable".into(),
            containment_status: "unverified".into(),
            containment_verified: false,
            active_ai_provider: None,
            processing_stage: None,
            analysis_windows_completed: None,
            analysis_windows_total: None,
            last_verified_checkpoint: None,
            worker_memory_mb: None,
            last_telemetry_ok_ms: 0,
        }
    }
}

fn safety_surface() -> &'static Mutex<SafetySurface> {
    static SURFACE: OnceLock<Mutex<SafetySurface>> = OnceLock::new();
    SURFACE.get_or_init(|| Mutex::new(SafetySurface::default()))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn record_telemetry_ok() {
    #[cfg(test)]
    TEST_TELEMETRY_UNAVAILABLE_INJECTED.store(false, Ordering::SeqCst);
    if let Ok(mut s) = safety_surface().lock() {
        s.telemetry_health = "ok".into();
        s.last_telemetry_ok_ms = now_ms();
    }
}

pub fn record_telemetry_fault(health: resources::TelemetryHealth) {
    #[cfg(test)]
    if matches!(
        health,
        resources::TelemetryHealth::Unavailable | resources::TelemetryHealth::Stale
    ) {
        TEST_TELEMETRY_UNAVAILABLE_INJECTED.store(true, Ordering::SeqCst);
    }
    if let Ok(mut s) = safety_surface().lock() {
        s.telemetry_health = health.as_str().into();
    }
}

#[cfg(test)]
fn test_telemetry_unavailable_injected() -> bool {
    TEST_TELEMETRY_UNAVAILABLE_INJECTED.load(Ordering::SeqCst) && !telemetry_allows_intensive()
}

pub fn record_containment_status(report: &crate::job_containment::JobContainmentReport) {
    if let Ok(mut s) = safety_surface().lock() {
        s.containment_status = report.state.clone();
        s.containment_verified = report.verified;
    }
}

pub fn record_containment_failure(reason: &str) {
    if let Ok(mut s) = safety_surface().lock() {
        s.containment_verified = false;
        s.containment_status = if reason.contains("limits_mismatch") {
            "limits_mismatch".into()
        } else if reason.contains("assign_failed") {
            "assign_failed".into()
        } else {
            "unverified".into()
        };
    }
}

pub fn update_processing_visibility(
    provider: Option<String>,
    stage: Option<String>,
    windows_completed: Option<u32>,
    windows_total: Option<u32>,
    checkpoint: Option<String>,
    worker_memory_mb: Option<f64>,
) {
    if let Ok(mut s) = safety_surface().lock() {
        if provider.is_some() {
            s.active_ai_provider = provider;
        }
        if stage.is_some() {
            s.processing_stage = stage;
        }
        if windows_completed.is_some() {
            s.analysis_windows_completed = windows_completed;
        }
        if windows_total.is_some() {
            s.analysis_windows_total = windows_total;
        }
        if checkpoint.is_some() {
            s.last_verified_checkpoint = checkpoint;
        }
        if worker_memory_mb.is_some() {
            s.worker_memory_mb = worker_memory_mb;
        }
    }
}

fn telemetry_allows_from(surface: &SafetySurface) -> bool {
    if surface.telemetry_health != "ok" {
        return false;
    }
    if surface.last_telemetry_ok_ms == 0 {
        return false;
    }
    now_ms().saturating_sub(surface.last_telemetry_ok_ms) <= resources::TELEMETRY_STALE_MS
}

pub fn telemetry_allows_intensive() -> bool {
    let Ok(s) = safety_surface().lock() else {
        return false;
    };
    telemetry_allows_from(&s)
}

#[cfg(test)]
fn force_telemetry_ok_age_ms(age_ms: u64) {
    if let Ok(mut s) = safety_surface().lock() {
        s.telemetry_health = "ok".into();
        s.last_telemetry_ok_ms = now_ms().saturating_sub(age_ms);
    }
}

pub fn set_runtime_data_dir(path: PathBuf) {
    let _ = RUNTIME_DATA_DIR.set(path);
}

pub fn runtime_data_dir() -> Option<&'static Path> {
    RUNTIME_DATA_DIR.get().map(PathBuf::as_path)
}

pub fn is_canonical_session_authorized() -> bool {
    CANONICAL_SESSION_AUTHORIZED.load(Ordering::SeqCst)
}

pub fn canonical_scout_fallback_forbidden() -> bool {
    CANONICAL_SCOUT_FALLBACK_FORBIDDEN.load(Ordering::SeqCst)
        || is_canonical_session_authorized()
}

pub fn canonical_session_block_reason() -> Option<String> {
    CANONICAL_SESSION_BLOCK_REASON
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
}

pub fn clear_canonical_session(reason: &str) {
    CANONICAL_SESSION_AUTHORIZED.store(false, Ordering::SeqCst);
    // Keep scout_fallback_forbidden sticky: once canonical was requested this
    // process, crash/emergency must not re-enable silent Scout fallback.
    if let Ok(mut slot) = CANONICAL_SESSION_BLOCK_REASON.lock() {
        *slot = Some(reason.to_string());
    }
}

/// Explicit, session-scoped Preview authorization for canonical intelligence.
/// Keeps TIPPY_SAFE_STARTUP intact: this never writes flags.json and still
/// requires intensive Guard admission (pressure / crash / emergency / limits).
pub fn authorize_canonical_session() -> Result<(), String> {
    authorize_canonical_session_at(runtime_data_dir())
}

/// Re-admit a canonical session after Guard is unlocked. Never clears
/// crash / emergency / restart-loop locks that must stay locked.
pub fn reauthorize_canonical_session_if_unlocked(data_dir: &Path) -> Result<(), String> {
    let snap = snapshot_dto(&load_state(data_dir));
    if snap.restart_loop_blocked {
        let reason = snap
            .last_issue
            .unwrap_or_else(|| "Tippy Guard restart-loop lock is active.".into());
        mark_canonical_session_blocked(&reason);
        return Err(reason);
    }
    if snap.crash_recovery || snap.emergency_active {
        let reason = snap.last_issue.unwrap_or_else(|| {
            "Tippy Guard crash recovery / emergency lock blocks canonical session auth.".into()
        });
        mark_canonical_session_blocked(&reason);
        return Err(reason);
    }
    authorize_canonical_session_at(Some(data_dir))
}

pub fn authorize_canonical_session_at(data_dir: Option<&Path>) -> Result<(), String> {
    // Request is active for this process until auth succeeds or crash clears it.
    CANONICAL_SCOUT_FALLBACK_FORBIDDEN.store(true, Ordering::SeqCst);
    if let Some(data_dir) = data_dir {
        let state = load_state(data_dir);
        let snap = snapshot_dto(&state);
        if snap.restart_loop_blocked {
            let reason = snap
                .last_issue
                .unwrap_or_else(|| "Tippy Guard restart-loop lock is active.".into());
            mark_canonical_session_blocked(&reason);
            return Err(reason);
        }
        if snap.crash_recovery || snap.emergency_active {
            let reason = snap.last_issue.unwrap_or_else(|| {
                "Tippy Guard crash recovery / emergency lock blocks canonical session auth.".into()
            });
            mark_canonical_session_blocked(&reason);
            return Err(reason);
        }
        // Honor persisted High/Critical before spawn admit.
        if matches!(snap.pressure_level.as_str(), "high" | "critical") || snap.intensive_blocked {
            let reason = format!(
                "Tippy Guard refused canonical session auth (pressure={}, intensive_blocked={}).",
                snap.pressure_level, snap.intensive_blocked
            );
            mark_canonical_session_blocked(&reason);
            return Err(reason);
        }
    }
    let admit_dir = match data_dir {
        Some(dir) => Some(dir),
        None => runtime_data_dir(),
    };
    if let Err(err) = admit_media_spawn_at(CANONICAL_SESSION_ADMIT_KIND, admit_dir) {
        mark_canonical_session_blocked(&err);
        return Err(err);
    }
    CANONICAL_SESSION_AUTHORIZED.store(true, Ordering::SeqCst);
    CANONICAL_SCOUT_FALLBACK_FORBIDDEN.store(true, Ordering::SeqCst);
    if let Ok(mut slot) = CANONICAL_SESSION_BLOCK_REASON.lock() {
        *slot = None;
    }
    Ok(())
}

/// Mark that canonical was requested this session but could not be authorized.
pub fn mark_canonical_session_blocked(reason: &str) {
    CANONICAL_SESSION_AUTHORIZED.store(false, Ordering::SeqCst);
    CANONICAL_SCOUT_FALLBACK_FORBIDDEN.store(true, Ordering::SeqCst);
    if let Ok(mut slot) = CANONICAL_SESSION_BLOCK_REASON.lock() {
        *slot = Some(reason.to_string());
    }
}

#[cfg(test)]
pub fn reset_canonical_session_for_test() {
    CANONICAL_SESSION_AUTHORIZED.store(false, Ordering::SeqCst);
    CANONICAL_SCOUT_FALLBACK_FORBIDDEN.store(false, Ordering::SeqCst);
    if let Ok(mut slot) = CANONICAL_SESSION_BLOCK_REASON.lock() {
        *slot = None;
    }
}

#[cfg(test)]
pub fn canonical_session_test_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(|err| err.into_inner())
}

fn default_pressure_level() -> String {
    "normal".into()
}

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
    #[serde(default = "default_pressure_level")]
    pub pressure_level: String,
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
            pressure_level: default_pressure_level(),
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
    pub pressure_level: String,
    /// ok | unavailable | stale
    #[serde(default)]
    pub telemetry_health: String,
    /// limits_ok | unverified | assign_failed | ...
    #[serde(default)]
    pub containment_status: String,
    #[serde(default)]
    pub containment_verified: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_ai_provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub processing_stage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub analysis_windows_completed: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub analysis_windows_total: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_verified_checkpoint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worker_memory_mb: Option<f64>,
}

/// Live recovery claims for the emergency popup — never invent "verified".
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GuardRecoveryStatusDto {
    pub project_id: Option<String>,
    pub project_name: Option<String>,
    pub stage: Option<String>,
    pub last_verified_progress: Option<u32>,
    pub processing_stopped: bool,
    pub workers_terminated: bool,
    pub checkpoint_exists: bool,
    pub source_recording_status: String,
    pub recovery_state: String,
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

/// Normalize TIPPY_RESOURCE_PROFILE / UI profile ids to Guard persisted values.
pub fn normalize_profile(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().replace('-', "_").as_str() {
        "automatic" => Some("automatic"),
        "streaming_safe" | "streamingsafe" => Some("streaming_safe"),
        "lightweight" => Some("lightweight"),
        "balanced" => Some("balanced"),
        "high_performance" | "highperformance" => Some("high_performance"),
        _ => None,
    }
}

/// Apply TIPPY_RESOURCE_PROFILE when present so idle Preview launches match the env.
pub fn apply_env_profile(state: &mut GuardPersistedState) -> bool {
    let Ok(raw) = std::env::var("TIPPY_RESOURCE_PROFILE") else {
        return false;
    };
    let Some(profile) = normalize_profile(&raw) else {
        return false;
    };
    if state.profile == profile {
        return false;
    }
    state.profile = profile.to_string();
    true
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
    let _ = apply_env_profile(&mut state);
    state.updated_at = now_iso();
    let _ = save_state(data_dir, &state);
    if state.crash_recovery || state.restart_loop_blocked || state.emergency_active {
        clear_canonical_session(
            "Tippy Guard crash-safe startup cleared canonical session authorization.",
        );
    }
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
    // Keep Paused: dismiss the emergency popup only. Crash recovery / restart-loop
    // locks stay so intensive work remains blocked until Resume Safe Mode clears them.
    state.emergency_active = false;
    state.updated_at = now_iso();
    save_state(data_dir, &state)?;
    Ok(state)
}

/// Resume intensive work in Streaming Safe after real admission checks.
/// Never clears restart-loop lock. Refuses when live host pressure is high/critical.
pub fn resume_safe_mode(data_dir: &Path) -> DesktopResult<GuardPersistedState> {
    let state = load_state(data_dir);
    if state.restart_loop_blocked {
        return Err(DesktopError::Message(
            "Restart-loop protection is still active. Tippy Guard will not resume intensive work until the host is stable and the lock is cleared."
                .into(),
        ));
    }
    #[cfg(test)]
    let live = match state.pressure_level.as_str() {
        "critical" => PressureBand::Critical,
        "high" | "telemetry_unavailable" => PressureBand::High,
        "elevated" => PressureBand::Elevated,
        _ => PressureBand::Normal,
    };
    #[cfg(not(test))]
    let (live, host) = {
        // IPC/UI command path: use watchdog cache only (never read_host_metrics).
        let host = resources::cached_host_metrics();
        match resources::assess_host_pressure(&host) {
            Ok(band) => {
                record_telemetry_ok();
                (band, host)
            }
            Err(fault) => {
                record_telemetry_fault(fault);
                return Err(DesktopError::Message(format!(
                    "Tippy Guard refused Resume in Safe Mode — host telemetry {}.",
                    fault.as_str()
                )));
            }
        }
    };
    #[cfg(not(test))]
    if !telemetry_allows_intensive() {
        return Err(DesktopError::Message(
            "Tippy Guard refused Resume in Safe Mode — telemetry stale or unavailable (fail closed)."
                .into(),
        ));
    }
    if matches!(live, PressureBand::High | PressureBand::Critical) {
        #[cfg(test)]
        {
            return Err(DesktopError::Message(format!(
                "Host pressure is {}. Tippy Guard refused Resume in Safe Mode.",
                live.as_str()
            )));
        }
        #[cfg(not(test))]
        {
            return Err(DesktopError::Message(format!(
                "Host pressure is {} (memory={:?}%, commit={:?}%, avail={:?} MB). Tippy Guard refused Resume in Safe Mode.",
                live.as_str(),
                host.memory_percent,
                host.commit_percent,
                host.avail_phys_mb
            )));
        }
    }
    if matches!(state.pressure_level.as_str(), "high" | "critical") {
        return Err(DesktopError::Message(format!(
            "Persisted Tippy Guard pressure is still {}. Wait for pressure to clear, then try Resume in Safe Mode again.",
            state.pressure_level
        )));
    }
    set_profile(data_dir, "streaming_safe")?;
    let cleared = clear_crash_recovery(data_dir)?;
    // Safe Mode clears the persisted crash lock after admission. Re-establish
    // the process-local canonical session only when Guard now admits it.
    let _ = reauthorize_canonical_session_if_unlocked(data_dir);
    Ok(cleared)
}

/// Probe live recovery claims for the emergency popup (no invented "verified").
pub fn recovery_status(projects: &[Project]) -> GuardRecoveryStatusDto {
    let workers_alive = sidecar::any_worker_alive();
    let paused_or_running: Vec<&Project> = projects
        .iter()
        .filter(|project| {
            project.jobs.iter().any(|job| {
                matches!(
                    job.state,
                    JobState::Running | JobState::Paused | JobState::Queued
                )
            })
        })
        .collect();
    let focus = paused_or_running
        .iter()
        .rev()
        .find(|project| {
            project
                .jobs
                .iter()
                .any(|job| matches!(job.state, JobState::Paused | JobState::Running))
        })
        .copied()
        .or_else(|| projects.last());
    let (project_id, project_name, stage, progress, checkpoint, source) = if let Some(project) = focus
    {
        let job = project
            .jobs
            .iter()
            .rev()
            .find(|job| matches!(job.state, JobState::Paused | JobState::Running))
            .or_else(|| project.jobs.last());
        let stage = job.map(|job| job.message.clone()).filter(|m| !m.trim().is_empty());
        let progress = job.map(|job| (job.progress * 100.0).round().clamp(0.0, 100.0) as u32);
        let media = project.media.first();
        let source = match media {
            Some(asset) if Path::new(&asset.original_path).is_file() => {
                format!("Present ({})", asset.file_name)
            }
            Some(asset) => format!("Missing ({})", asset.file_name),
            None => "No source media on project".into(),
        };
        let checkpoint = project.media.iter().any(|asset| {
            asset
                .proxy_path
                .as_ref()
                .is_some_and(|path| Path::new(path).is_file())
                || !asset.waveform.is_empty()
                || asset.thumbnail_path.as_ref().is_some_and(|path| Path::new(path).is_file())
        });
        (
            Some(project.project_id.clone()),
            Some(project.name.clone()),
            stage,
            progress,
            checkpoint,
            source,
        )
    } else {
        (
            None,
            None,
            None,
            None,
            false,
            "No active project context".into(),
        )
    };
    let recovery_state = {
        // Caller may overlay crash/restart text; default reflects worker probe.
        if workers_alive {
            "Workers still running — intensive work remains paused until cleared".into()
        } else {
            "No live Tippy workers detected".into()
        }
    };
    GuardRecoveryStatusDto {
        project_id,
        project_name,
        stage,
        last_verified_progress: progress,
        processing_stopped: !workers_alive
            && focus.is_some_and(|project| {
                project
                    .jobs
                    .iter()
                    .all(|job| job.state.is_terminal() || matches!(job.state, JobState::Paused))
            }),
        workers_terminated: !workers_alive,
        checkpoint_exists: checkpoint,
        source_recording_status: source,
        recovery_state,
    }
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
    // Pause (resumable) — do not Cancel here; app quit uses cancel_all_inflight_jobs.
    for project in projects.iter_mut() {
        for job in &mut project.jobs {
            if !job.state.is_terminal() {
                job.state = JobState::Paused;
                job.message = format!("Tippy Guard emergency stop: {issue}");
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
    clear_canonical_session(&format!("emergency stop: {issue}"));
    Ok((state, kills))
}

pub fn snapshot_dto(state: &GuardPersistedState) -> GuardSnapshotDto {
    let pressure = state.pressure_level.as_str();
    let surface = safety_surface().lock().ok();
    let telemetry_health = surface
        .as_ref()
        .map(|s| s.telemetry_health.clone())
        .unwrap_or_else(|| "unavailable".into());
    // Unit tests drive pressure via persisted state only; live builds fail closed on telemetry.
    // IMPORTANT: never re-lock safety_surface here (std Mutex is not reentrant) — that
    // self-deadlocks the UI IPC thread on WaitOnAddress (PID 16256 idle hang).
    #[cfg(test)]
    let telemetry_blocks = pressure == "telemetry_unavailable";
    #[cfg(not(test))]
    let telemetry_blocks = telemetry_health != "ok"
        || !surface
            .as_ref()
            .map(|s| telemetry_allows_from(s))
            .unwrap_or(false);
    let containment_verified = surface
        .as_ref()
        .map(|s| s.containment_verified)
        .unwrap_or(false);
    let containment_status = surface
        .as_ref()
        .map(|s| s.containment_status.clone())
        .unwrap_or_else(|| "unverified".into());
    // Intensive blocked when crash/emergency/high/critical OR telemetry unsafe.
    // JO containment is enforced at spawn (register_external_worker), not idle snapshot.
    let intensive_blocked = state.crash_recovery
        || state.emergency_active
        || state.restart_loop_blocked
        || matches!(pressure, "high" | "critical" | "telemetry_unavailable")
        || telemetry_blocks;
    let level = if state.restart_loop_blocked || state.crash_recovery {
        "crash_recovery"
    } else if state.emergency_active || pressure == "critical" {
        "critical"
    } else if pressure == "high" || pressure == "telemetry_unavailable" || telemetry_blocks {
        "high"
    } else if pressure == "elevated" {
        "elevated"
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
        pressure_level: state.pressure_level.clone(),
        telemetry_health,
        containment_status,
        containment_verified,
        active_ai_provider: surface.as_ref().and_then(|s| s.active_ai_provider.clone()),
        processing_stage: surface.as_ref().and_then(|s| s.processing_stage.clone()),
        analysis_windows_completed: surface.as_ref().and_then(|s| s.analysis_windows_completed),
        analysis_windows_total: surface.as_ref().and_then(|s| s.analysis_windows_total),
        last_verified_checkpoint: surface
            .as_ref()
            .and_then(|s| s.last_verified_checkpoint.clone()),
        worker_memory_mb: surface.as_ref().and_then(|s| s.worker_memory_mb),
    }
}

/// Soft pause intensive jobs without crash-recovery counting (high pressure).
pub fn soft_pause_intensive(projects: &mut [Project], issue: &str) -> usize {
    let mut paused = 0usize;
    for project in projects.iter_mut() {
        for job in &mut project.jobs {
            if is_intensive_discovery(&job.job_type) && !job.state.is_terminal() {
                job.state = JobState::Paused;
                job.message = issue.to_string();
                paused += 1;
            }
        }
        if paused > 0 {
            project.touch();
        }
    }
    paused
}

pub fn set_pressure_level(
    data_dir: &Path,
    band: PressureBand,
    issue: Option<&str>,
) -> DesktopResult<GuardPersistedState> {
    set_pressure_label(data_dir, band.as_str(), issue)
}

/// Persist a pressure label including non-band values like `telemetry_unavailable`.
pub fn set_pressure_label(
    data_dir: &Path,
    label: &str,
    issue: Option<&str>,
) -> DesktopResult<GuardPersistedState> {
    let mut state = load_state(data_dir);
    state.pressure_level = label.into();
    if let Some(text) = issue {
        state.last_issue = Some(text.to_string());
    } else if label == "normal" {
        // Clear transient pressure notes only when not in crash/emergency.
        if !state.crash_recovery && !state.emergency_active {
            state.last_issue = None;
        }
    }
    state.updated_at = now_iso();
    save_state(data_dir, &state)?;
    Ok(state)
}

/// Admit media/FFmpeg spawns. Lightweight probe/thumb allowed until critical;
/// intensive work requires Normal/Elevated only (and no crash lock).
pub fn admit_media_spawn(kind: &str) -> Result<(), String> {
    admit_media_spawn_at(kind, runtime_data_dir())
}

fn admit_media_spawn_at(kind: &str, data_dir: Option<&Path>) -> Result<(), String> {
    let Some(data_dir) = data_dir else {
        #[cfg(test)]
        {
            return Ok(());
        }
        #[cfg(not(test))]
        {
            if is_lightweight_media(kind) {
                return Ok(());
            }
            return Err(
                "Tippy Guard data directory is not ready for intensive media work.".into(),
            );
        }
    };
    let state = load_state(data_dir);
    let snap = snapshot_dto(&state);
    // Unit/CI tests must not flake on shared-runner RAM. Honor persisted Guard
    // locks/pressure only; live host metrics still apply in real builds.
    #[cfg(test)]
    let live = match state.pressure_level.as_str() {
        "critical" => PressureBand::Critical,
        "high" | "telemetry_unavailable" => PressureBand::High,
        "elevated" => PressureBand::Elevated,
        _ => PressureBand::Normal,
    };
    #[cfg(not(test))]
    let live = {
        // Called from IPC/job paths — never probe on this thread; stale → Unavailable.
        let host = resources::cached_host_metrics();
        match resources::assess_host_pressure(&host) {
            Ok(band) => {
                record_telemetry_ok();
                band
            }
            Err(fault) => {
                record_telemetry_fault(fault);
                return Err(format!(
                    "Tippy Guard refused {kind} spawn — host telemetry {} (fail closed).",
                    fault.as_str()
                ));
            }
        }
    };
    #[cfg(not(test))]
    if !is_lightweight_media(kind) && !telemetry_allows_intensive() {
        return Err(format!(
            "Tippy Guard refused {kind} spawn — telemetry stale or unavailable (fail closed)."
        ));
    }
    #[cfg(test)]
    if !is_lightweight_media(kind) && test_telemetry_unavailable_injected() {
        return Err(format!(
            "Tippy Guard refused {kind} spawn — telemetry stale or unavailable (fail closed)."
        ));
    }
    if is_lightweight_media(kind) {
        // Missing telemetry is not an emergency. Probe/thumbnail stay admitted
        // unless a real emergency lock or critical RAM pressure is present.
        if snap.emergency_active
            || live == PressureBand::Critical
            || state.pressure_level == "critical"
        {
            return Err(
                "Tippy Guard blocked media spawn under critical pressure or emergency lock.".into(),
            );
        }
        return Ok(());
    }
    if snap.intensive_blocked
        || live == PressureBand::High
        || live == PressureBand::Critical
        || matches!(
            state.pressure_level.as_str(),
            "high" | "critical" | "telemetry_unavailable"
        )
    {
        return Err(format!(
            "Tippy Guard refused {kind} spawn (pressure={}, intensive_blocked={}).",
            live.as_str(),
            snap.intensive_blocked
        ));
    }
    Ok(())
}

fn is_lightweight_media(kind: &str) -> bool {
    matches!(
        kind,
        "ffprobe"
            | "probe"
            | "probe_media"
            | "thumbnail"
            | "create_thumbnail"
            | "sidecar_meta"
    )
}

pub fn stage_timeout_ms(job_type: &str) -> u64 {
    match job_type {
        "canonical_vod_job" => 30 * 60 * 1000,
        "transcribe_media" | "create_proxy" | "extract_audio" => 15 * 60 * 1000,
        _ => 3 * 60 * 1000,
    }
}

/// Heartbeat grace before a quiet-but-alive worker is treated as stalled.
pub fn heartbeat_grace_ms(job_type: &str) -> u64 {
    stage_timeout_ms(job_type).saturating_add(30_000)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StallDecision {
    Healthy,
    ModelLoading,
    WaitingResources,
    WorkerActive,
    Stalled,
}

#[derive(Debug, Clone, PartialEq)]
pub struct StallSignals {
    pub job_type: String,
    pub progress: f64,
    pub worker_alive: bool,
    pub heartbeat_age_ms: Option<u64>,
    pub stage_elapsed_ms: u64,
    pub has_partial_output: bool,
    pub model_loading: bool,
    pub waiting_for_resources: bool,
}

/// Classify stall without using zero/flat progress alone.
pub fn evaluate_stall(signals: &StallSignals) -> StallDecision {
    if signals.model_loading {
        return StallDecision::ModelLoading;
    }
    if signals.waiting_for_resources {
        return StallDecision::WaitingResources;
    }
    if signals.worker_alive {
        let grace = heartbeat_grace_ms(&signals.job_type);
        match signals.heartbeat_age_ms {
            Some(age) if age > grace && !signals.has_partial_output => StallDecision::Stalled,
            _ => StallDecision::WorkerActive,
        }
    } else if signals.has_partial_output && signals.stage_elapsed_ms < stage_timeout_ms(&signals.job_type)
    {
        StallDecision::Healthy
    } else if signals.stage_elapsed_ms >= stage_timeout_ms(&signals.job_type)
        && !signals.has_partial_output
    {
        StallDecision::Stalled
    } else if signals.progress > 0.0 || signals.stage_elapsed_ms < 60_000 {
        // Fresh start / early progress — not stalled yet.
        StallDecision::Healthy
    } else {
        StallDecision::Stalled
    }
}

fn stage_elapsed_ms(started_at: &Option<String>) -> u64 {
    let Some(raw) = started_at else {
        return 0;
    };
    match chrono::DateTime::parse_from_rfc3339(raw) {
        Ok(started) => {
            let elapsed = chrono::Utc::now() - started.with_timezone(&chrono::Utc);
            elapsed.num_milliseconds().max(0) as u64
        }
        Err(_) => 0,
    }
}

fn default_stall_signals(job: &crate::jobs::Job) -> StallSignals {
    let worker_alive = sidecar::any_worker_alive();
    let heartbeat_age_ms = if worker_alive {
        Some(0)
    } else {
        None
    };
    StallSignals {
        job_type: job.job_type.clone(),
        progress: job.progress,
        worker_alive,
        heartbeat_age_ms,
        stage_elapsed_ms: stage_elapsed_ms(&job.started_at),
        has_partial_output: false,
        model_loading: job.message.to_lowercase().contains("loading model")
            || job.message.to_lowercase().contains("model load"),
        waiting_for_resources: job.message.to_lowercase().contains("waiting for resources")
            || job.state == JobState::WaitingForTool,
    }
}

/// Pause only jobs classified as genuinely stalled (not zero-progress alone).
pub fn pause_stalled_jobs(project: &mut Project) -> usize {
    pause_stalled_jobs_with(project, default_stall_signals)
}

pub fn pause_stalled_jobs_with<F>(project: &mut Project, mut signals_for: F) -> usize
where
    F: FnMut(&crate::jobs::Job) -> StallSignals,
{
    let mut paused = 0usize;
    for job in &mut project.jobs {
        if job.state != JobState::Running {
            continue;
        }
        let signals = signals_for(job);
        if evaluate_stall(&signals) != StallDecision::Stalled {
            continue;
        }
        job.state = JobState::Paused;
        job.message =
            "Tippy Guard paused a stalled stage (no worker heartbeat or output past deadline). Resume manually."
                .into();
        paused += 1;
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
    fn high_pressure_blocks_intensive_without_crash_count() {
        let state = GuardPersistedState {
            pressure_level: "high".into(),
            ..GuardPersistedState::default()
        };
        let snap = snapshot_dto(&state);
        assert_eq!(snap.level, "high");
        assert!(snap.intensive_blocked);
        assert!(!snap.crash_recovery);
    }

    #[test]
    fn telemetry_unavailable_pressure_blocks_intensive() {
        let state = GuardPersistedState {
            pressure_level: "telemetry_unavailable".into(),
            ..GuardPersistedState::default()
        };
        let snap = snapshot_dto(&state);
        assert!(snap.intensive_blocked);
        assert!(!snap.processing_allowed);
        assert_eq!(snap.level, "high");
    }

    #[test]
    fn admit_lightweight_probe_during_crash_recovery() {
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-light-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        set_runtime_data_dir(dir.clone());
        let mut state = GuardPersistedState::default();
        state.crash_recovery = true;
        state.emergency_active = false;
        state.pressure_level = "normal".into();
        save_state(&dir, &state).unwrap();
        admit_media_spawn("ffprobe").expect("probe stays lightweight during crash recovery");
        admit_media_spawn("create_thumbnail").expect("thumbnail stays lightweight during crash recovery");
        let err = admit_media_spawn("canonical_vod_job").unwrap_err();
        assert!(
            err.to_lowercase().contains("intensive")
                || err.to_lowercase().contains("refused")
                || err.to_lowercase().contains("blocked"),
            "got {err}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn admit_lightweight_probe_when_telemetry_unavailable_persisted() {
        // CI hosts report real native RAM. Inject Unavailable explicitly — do not
        // assume a fresh RUNTIME_DATA_DIR OnceLock or empty host cache.
        let _lock = canonical_session_test_lock();
        resources::clear_host_metrics_cache_for_test();
        record_telemetry_fault(resources::TelemetryHealth::Unavailable);
        let dir = runtime_data_dir()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| {
                let created = std::env::temp_dir().join(format!(
                    "tippy-guard-light-telem-{}",
                    uuid::Uuid::new_v4().simple()
                ));
                std::fs::create_dir_all(&created).unwrap();
                set_runtime_data_dir(created.clone());
                created
            });
        std::fs::create_dir_all(&dir).unwrap();
        let mut state = load_state(&dir);
        state.pressure_level = "telemetry_unavailable".into();
        state.crash_recovery = false;
        state.emergency_active = false;
        state.restart_loop_blocked = false;
        save_state(&dir, &state).unwrap();
        admit_media_spawn("ffprobe").expect("missing telemetry is not an emergency for probe");
        let err = admit_media_spawn("canonical_vod_job").unwrap_err();
        assert!(
            err.to_lowercase().contains("telemetry")
                || err.to_lowercase().contains("refused")
                || err.to_lowercase().contains("pressure"),
            "got {err}"
        );
        // Restore shared OnceLock dir so later media/service tests are not stuck High.
        let mut restored = load_state(&dir);
        restored.pressure_level = "normal".into();
        restored.crash_recovery = false;
        restored.emergency_active = false;
        restored.restart_loop_blocked = false;
        restored.last_issue = None;
        save_state(&dir, &restored).unwrap();
        record_telemetry_ok();
    }

    #[test]
    fn admit_refuses_intensive_when_telemetry_unavailable_persisted() {
        let _lock = canonical_session_test_lock();
        resources::clear_host_metrics_cache_for_test();
        record_telemetry_fault(resources::TelemetryHealth::Unavailable);
        let dir = runtime_data_dir()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| {
                let created = std::env::temp_dir().join(format!(
                    "tippy-guard-telem-{}",
                    uuid::Uuid::new_v4().simple()
                ));
                std::fs::create_dir_all(&created).unwrap();
                set_runtime_data_dir(created.clone());
                created
            });
        std::fs::create_dir_all(&dir).unwrap();
        let mut state = load_state(&dir);
        state.pressure_level = "telemetry_unavailable".into();
        state.crash_recovery = false;
        state.emergency_active = false;
        state.restart_loop_blocked = false;
        save_state(&dir, &state).unwrap();
        let err = admit_media_spawn("canonical_vod_job").unwrap_err();
        assert!(
            err.to_lowercase().contains("telemetry")
                || err.to_lowercase().contains("refused")
                || err.to_lowercase().contains("pressure"),
            "got {err}"
        );
        let mut restored = load_state(&dir);
        restored.pressure_level = "normal".into();
        restored.crash_recovery = false;
        restored.emergency_active = false;
        restored.restart_loop_blocked = false;
        restored.last_issue = None;
        save_state(&dir, &restored).unwrap();
        record_telemetry_ok();
    }

    #[test]
    fn stale_telemetry_is_not_ok_for_intensive() {
        force_telemetry_ok_age_ms(resources::TELEMETRY_STALE_MS + 5_000);
        assert!(!telemetry_allows_intensive());
        record_telemetry_ok();
        assert!(telemetry_allows_intensive());
        record_telemetry_fault(resources::TelemetryHealth::Unavailable);
        assert!(!telemetry_allows_intensive());
        record_telemetry_ok();
    }

    #[test]
    fn snapshot_dto_must_not_reenter_safety_surface_via_telemetry_allows() {
        // Regression for PID 16256 idle hang: snapshot_dto held safety_surface then
        // called telemetry_allows_intensive() which locked the same non-reentrant Mutex.
        let src = include_str!("guard.rs");
        let start = src
            .find("pub fn snapshot_dto")
            .expect("snapshot_dto present");
        let body = &src[start..];
        let end = body
            .find("\npub fn soft_pause_intensive")
            .unwrap_or(body.len());
        let snap = &body[..end];
        assert!(
            !snap.contains("telemetry_allows_intensive()"),
            "snapshot_dto must not call telemetry_allows_intensive while holding safety_surface"
        );
        assert!(
            snap.contains("telemetry_allows_from"),
            "snapshot_dto must use telemetry_allows_from on the already-locked surface"
        );
        record_telemetry_ok();
        let snap = snapshot_dto(&GuardPersistedState::default());
        assert!(!snap.telemetry_health.is_empty());
    }

    #[test]
    fn containment_failure_surface_is_unverified() {
        record_containment_failure("assign_failed:AssignProcessToJobObject");
        let snap = snapshot_dto(&GuardPersistedState::default());
        assert!(!snap.containment_verified);
        assert_eq!(snap.containment_status, "assign_failed");
        record_containment_failure("limits_mismatch:process_limit_mismatch");
        let snap2 = snapshot_dto(&GuardPersistedState::default());
        assert!(!snap2.containment_verified);
        assert_eq!(snap2.containment_status, "limits_mismatch");
    }

    #[test]
    fn critical_available_memory_pressure_still_blocks_intensive() {
        // Production admit_media_spawn classifies live avail_phys; persisted
        // critical mirrors that band and must keep intensive work refused.
        let state = GuardPersistedState {
            pressure_level: "critical".into(),
            ..GuardPersistedState::default()
        };
        let snap = snapshot_dto(&state);
        assert_eq!(snap.level, "critical");
        assert!(snap.intensive_blocked);
        assert!(!snap.processing_allowed);
        assert!(!snap.crash_recovery);
        let live = crate::resources::classify_pressure(
            Some(96.8),
            Some(96.8),
            Some(1_024.0),
        );
        assert_eq!(live, Some(crate::resources::PressureBand::Critical));
        assert!(snap.intensive_blocked);
    }

    #[test]
    fn env_resource_profile_overrides_default_on_startup() {
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-env-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        std::env::set_var("TIPPY_RESOURCE_PROFILE", "streaming_safe");
        let state = on_crash_safe_startup(&dir, 0);
        assert_eq!(state.profile, "streaming_safe");
        std::env::remove_var("TIPPY_RESOURCE_PROFILE");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn zero_progress_alone_does_not_pause() {
        let mut project = Project::create("Stall", "owner_1");
        Orchestrator.enqueue(&mut project, "media_1", &plan_import());
        project.jobs[0].state = JobState::Running;
        project.jobs[0].progress = 0.0;
        project.jobs[0].started_at = Some(now_iso());
        assert_eq!(pause_stalled_jobs(&mut project), 0);
    }

    #[test]
    fn past_deadline_without_worker_or_output_pauses() {
        let signals = StallSignals {
            job_type: "transcribe_media".into(),
            progress: 0.0,
            worker_alive: false,
            heartbeat_age_ms: None,
            stage_elapsed_ms: stage_timeout_ms("transcribe_media") + 1,
            has_partial_output: false,
            model_loading: false,
            waiting_for_resources: false,
        };
        assert_eq!(evaluate_stall(&signals), StallDecision::Stalled);
        let mut project = Project::create("Stall", "owner_1");
        Orchestrator.enqueue(&mut project, "media_1", &plan_import());
        project.jobs[0].state = JobState::Running;
        project.jobs[0].progress = 0.0;
        let paused = pause_stalled_jobs_with(&mut project, |_| signals.clone());
        assert!(paused >= 1);
        assert_eq!(project.jobs[0].state, JobState::Paused);
    }

    #[test]
    fn alive_worker_with_fresh_heartbeat_stays_running() {
        let signals = StallSignals {
            job_type: "transcribe_media".into(),
            progress: 0.0,
            worker_alive: true,
            heartbeat_age_ms: Some(1_000),
            stage_elapsed_ms: 10 * 60 * 1000,
            has_partial_output: false,
            model_loading: false,
            waiting_for_resources: false,
        };
        assert_eq!(evaluate_stall(&signals), StallDecision::WorkerActive);
    }

    #[test]
    fn model_loading_is_not_stalled() {
        let signals = StallSignals {
            job_type: "transcribe_media".into(),
            progress: 0.0,
            worker_alive: true,
            heartbeat_age_ms: Some(120_000),
            stage_elapsed_ms: 120_000,
            has_partial_output: false,
            model_loading: true,
            waiting_for_resources: false,
        };
        assert_eq!(evaluate_stall(&signals), StallDecision::ModelLoading);
    }

    #[test]
    fn acknowledge_dismisses_popup_while_keeping_crash_recovery() {
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-ack-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let mut state = GuardPersistedState::default();
        state.crash_recovery = true;
        state.emergency_active = true;
        state.last_issue = Some("unexpected stop".into());
        save_state(&dir, &state).unwrap();
        let next = acknowledge_emergency(&dir).unwrap();
        assert!(!next.emergency_active, "Keep Paused must dismiss popup");
        assert!(next.crash_recovery, "intensive lock must remain");
        let snap = snapshot_dto(&next);
        assert!(snap.intensive_blocked);
        assert!(!snap.processing_allowed);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resume_safe_mode_clears_crash_recovery_when_pressure_normal() {
        let _lock = canonical_session_test_lock();
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-resume-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let mut state = GuardPersistedState::default();
        state.crash_recovery = true;
        state.emergency_active = true;
        state.pressure_level = "normal".into();
        save_state(&dir, &state).unwrap();
        let next = resume_safe_mode(&dir).unwrap();
        assert!(!next.crash_recovery);
        assert!(!next.emergency_active);
        assert_eq!(next.profile, "streaming_safe");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn crash_startup_then_safe_mode_reauthorizes_canonical_session() {
        let _lock = canonical_session_test_lock();
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-reauth-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        reset_canonical_session_for_test();
        record_telemetry_ok();
        authorize_canonical_session_at(Some(dir.as_path())).unwrap();
        assert!(is_canonical_session_authorized());
        let crashed = on_crash_safe_startup(&dir, 1);
        assert!(crashed.crash_recovery);
        assert!(!is_canonical_session_authorized());
        assert_eq!(
            canonical_session_block_reason().as_deref(),
            Some("Tippy Guard crash-safe startup cleared canonical session authorization.")
        );
        let refused = reauthorize_canonical_session_if_unlocked(&dir).expect_err("crash lock stays");
        assert!(!refused.is_empty());
        assert!(load_state(&dir).crash_recovery);
        assert!(load_state(&dir).emergency_active);
        assert!(!is_canonical_session_authorized());
        record_telemetry_ok();
        let next = resume_safe_mode(&dir).unwrap();
        assert!(!next.crash_recovery);
        assert!(!next.emergency_active);
        assert!(is_canonical_session_authorized());
        assert!(canonical_session_block_reason().is_none());
        reset_canonical_session_for_test();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cancel_or_restart_startup_does_not_clear_or_block_session_auth() {
        let _lock = canonical_session_test_lock();
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-cancel-restart-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        reset_canonical_session_for_test();
        record_telemetry_ok();
        let clean = on_crash_safe_startup(&dir, 0);
        assert!(!clean.crash_recovery);
        assert!(!clean.emergency_active);
        assert!(!clean.restart_loop_blocked);
        authorize_canonical_session_at(Some(dir.as_path())).unwrap();
        assert!(is_canonical_session_authorized());
        reauthorize_canonical_session_if_unlocked(&dir).unwrap();
        assert!(is_canonical_session_authorized());
        reset_canonical_session_for_test();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn restart_loop_stays_locked_and_session_auth_stays_refused() {
        let _lock = canonical_session_test_lock();
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-loop-session-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let mut state = GuardPersistedState::default();
        state.crash_recovery = true;
        state.emergency_active = true;
        state.restart_loop_blocked = true;
        state.last_issue = Some("restart-loop lock".into());
        save_state(&dir, &state).unwrap();
        reset_canonical_session_for_test();
        let err = resume_safe_mode(&dir).expect_err("restart loop must refuse Safe Mode");
        assert!(err.to_string().to_lowercase().contains("restart-loop"));
        assert!(load_state(&dir).restart_loop_blocked);
        assert!(load_state(&dir).crash_recovery);
        let auth = reauthorize_canonical_session_if_unlocked(&dir)
            .expect_err("restart loop must refuse session auth");
        assert!(auth.to_lowercase().contains("restart"));
        assert!(!is_canonical_session_authorized());
        reset_canonical_session_for_test();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resume_safe_mode_refuses_restart_loop_lock() {
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-resume-loop-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let mut state = GuardPersistedState::default();
        state.crash_recovery = true;
        state.restart_loop_blocked = true;
        save_state(&dir, &state).unwrap();
        let err = resume_safe_mode(&dir).expect_err("restart loop must refuse resume");
        assert!(err.to_string().to_lowercase().contains("restart-loop"));
        let persisted = load_state(&dir);
        assert!(persisted.crash_recovery);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn first_crash_blocks_intensive_until_manual_clear() {
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-first-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let state = on_crash_safe_startup(&dir, 1);
        let snap = snapshot_dto(&state);
        assert!(state.crash_recovery);
        assert_eq!(state.unclean_exit_count, 1);
        assert!(!state.restart_loop_blocked);
        assert!(snap.intensive_blocked);
        assert!(!snap.processing_allowed);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn safe_startup_session_auth_still_requires_guard_admit() {
        let _lock = canonical_session_test_lock();
        let dir = std::env::temp_dir().join(format!(
            "tippy-guard-session-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let mut state = GuardPersistedState::default();
        state.crash_recovery = true;
        state.emergency_active = true;
        state.last_issue = Some("crash lock".into());
        save_state(&dir, &state).unwrap();
        reset_canonical_session_for_test();
        let err = authorize_canonical_session_at(Some(dir.as_path()))
            .expect_err("crash lock must refuse session auth");
        assert!(err.to_lowercase().contains("crash") || err.to_lowercase().contains("emergency"));
        assert!(!is_canonical_session_authorized());
        assert!(canonical_scout_fallback_forbidden());
        assert!(canonical_session_block_reason().is_some());
        reset_canonical_session_for_test();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn blocked_canonical_session_forbids_scout_fallback() {
        let _lock = canonical_session_test_lock();
        reset_canonical_session_for_test();
        mark_canonical_session_blocked("deps missing");
        assert!(!is_canonical_session_authorized());
        assert!(canonical_scout_fallback_forbidden());
        assert_eq!(
            canonical_session_block_reason().as_deref(),
            Some("deps missing")
        );
        reset_canonical_session_for_test();
    }
}
