mod account;
mod actions;
mod ai;
mod atomic;
mod canonical;
mod director_output;
pub mod packaged_runtime;
mod editor;
mod engine_pin;
mod error;
mod flags;
mod guard;
mod guard_auto_admit;
mod highlight_identity;
mod http_framing;
mod job_containment;
mod jobs;
mod keychain;
mod library;
mod log;
mod longform_progress;
mod media;
mod obs_local;
mod preview;
mod preview_window_cache;
mod project;
mod runtime;
mod resources;
mod win_cmd;
mod scout;
mod service;
mod scanner_library;
mod sidecar;
mod shorts;
mod speech;
mod team;
mod worker_memory;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, Url, WindowEvent};
use tauri_plugin_dialog::DialogExt;

use crate::account::LocalAccount;
use crate::ai::TippyReply;
use crate::flags::FeatureFlags;
use crate::media::EngineStatus;
use crate::library::{LibraryFolder, LibrarySnapshot};
use crate::project::Project;
use crate::service::{AppState, Workspace};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppMeta {
    schema_version: u32,
    engine: EngineStatus,
    account: LocalAccount,
    flags: FeatureFlags,
    data_dir: String,
    preview_origin: String,
    streamerstip_react_root: Option<String>,
    vod_scanner_cli: Option<String>,
    engine_identity: crate::engine_pin::EngineIdentity,
    canonical_intelligence: crate::canonical::CanonicalReadiness,
    /// True when TIPPY_GUARD_SIMULATE enables test-only emergency injection.
    guard_simulate_enabled: bool,
    /// True when TIPPY_T1_AUTOMATION enables idle Preview automation helpers.
    t1_automation: bool,
    host_platform: String,
}

#[tauri::command]
fn app_meta(state: State<'_, AppState>) -> AppMeta {
    let data_dir = state
        .store
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .root()
        .display()
        .to_string();
    let identity = engine_pin::validate_startup_engine(&state.flags);
    let react_root = identity.loaded_root.clone();
    let vod_scanner_cli = react_root.as_ref().map(|root| {
        let normalized = root.trim_end_matches(['/', '\\']);
        let sep = if root.contains('\\') { '\\' } else { '/' };
        format!(
            "{normalized}{sep}services{sep}tippy-vod-scanner{sep}src{sep}cli.ts"
        )
    });
    AppMeta {
        schema_version: project::APP_SCHEMA_VERSION,
        engine: state.engine_status(),
        account: state.account.clone(),
        flags: state.flags.clone(),
        data_dir,
        preview_origin: state.preview_origin.clone(),
        streamerstip_react_root: react_root,
        vod_scanner_cli,
        engine_identity: identity,
        canonical_intelligence: canonical::readiness(&state.flags),
        guard_simulate_enabled: guard_simulate_allowed(),
        t1_automation: matches!(
            std::env::var("TIPPY_T1_AUTOMATION").as_deref(),
            Ok("1") | Ok("true") | Ok("TRUE")
        ),
        host_platform: std::env::consts::OS.to_string(),
    }
}

#[tauri::command]
fn guard_get_snapshot(state: State<'_, AppState>) -> Result<guard::GuardSnapshotDto, String> {
    let data_dir = state
        .store
        .lock()
        .map_err(|_| "store_busy".to_string())?
        .root()
        .to_path_buf();
    Ok(guard::snapshot_dto(&guard::load_state(&data_dir)))
}

#[tauri::command]
fn guard_set_profile(
    app: AppHandle,
    state: State<'_, AppState>,
    profile: String,
) -> Result<guard::GuardSnapshotDto, String> {
    let data_dir = state
        .store
        .lock()
        .map_err(|_| "store_busy".to_string())?
        .root()
        .to_path_buf();
    let persisted = guard::set_profile(&data_dir, &profile).map_err(|err| err.to_string())?;
    let snap = guard::snapshot_dto(&persisted);
    let _ = app.emit("tippy://guard/snapshot", &snap);
    Ok(snap)
}

#[tauri::command]
fn guard_acknowledge_emergency(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<guard::GuardSnapshotDto, String> {
    let data_dir = state
        .store
        .lock()
        .map_err(|_| "store_busy".to_string())?
        .root()
        .to_path_buf();
    let persisted =
        guard::acknowledge_emergency(&data_dir).map_err(|err| err.to_string())?;
    let snap = guard::snapshot_dto(&persisted);
    let _ = app.emit("tippy://guard/snapshot", &snap);
    Ok(snap)
}

#[tauri::command]
fn guard_clear_crash_recovery(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<guard::GuardSnapshotDto, String> {
    let data_dir = state
        .store
        .lock()
        .map_err(|_| "store_busy".to_string())?
        .root()
        .to_path_buf();
    let persisted =
        guard::clear_crash_recovery(&data_dir).map_err(|err| err.to_string())?;
    let snap = guard::snapshot_dto(&persisted);
    let _ = app.emit("tippy://guard/snapshot", &snap);
    Ok(snap)
}

#[tauri::command]
fn guard_resume_safe_mode(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<guard::GuardSnapshotDto, String> {
    let data_dir = state
        .store
        .lock()
        .map_err(|_| "store_busy".to_string())?
        .root()
        .to_path_buf();
    let persisted = guard::resume_safe_mode(&data_dir).map_err(|err| err.to_string())?;
    log::log_line(
        &state.log_path,
        "info",
        "Tippy Guard: Resume in Safe Mode cleared crash recovery after admission checks",
    );
    if guard::is_canonical_session_authorized() {
        log::log_line(
            &state.log_path,
            "info",
            "Tippy Guard re-authorized canonical session after Resume in Safe Mode",
        );
    }
    let snap = guard::snapshot_dto(&persisted);
    let _ = app.emit("tippy://guard/snapshot", &snap);
    Ok(snap)
}

#[tauri::command]
fn guard_recovery_status(
    state: State<'_, AppState>,
) -> Result<guard::GuardRecoveryStatusDto, String> {
    let store = state.store.lock().map_err(|_| "store_busy".to_string())?;
    let data_dir = store.root().to_path_buf();
    let ids = store.list_ids().map_err(|err| err.to_string())?;
    let mut projects = Vec::new();
    for id in &ids {
        if let Ok(project) = store.load_project(id) {
            projects.push(project);
        }
    }
    drop(store);
    let mut status = guard::recovery_status(&projects);
    let guard_state = guard::load_state(&data_dir);
    if guard_state.restart_loop_blocked {
        status.recovery_state = "Restart-loop lock active".into();
    } else if guard_state.crash_recovery {
        status.recovery_state = "Crash recovery — intensive work stays blocked until Resume in Safe Mode".into();
    } else if guard_state.emergency_active {
        status.recovery_state = "Emergency stop active".into();
    }
    Ok(status)
}

fn guard_simulate_allowed() -> bool {
    matches!(
        std::env::var("TIPPY_GUARD_SIMULATE").as_deref(),
        Ok("1") | Ok("true") | Ok("TRUE")
    )
}

/// `TIPPY_T1_AUTOMATION` only: validate `t1-open-project.txt` payload.
fn t1_open_project_id_valid(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 80 || !trimmed.starts_with("proj_") {
        return None;
    }
    if trimmed[5..]
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
    {
        Some(trimmed.to_string())
    } else {
        None
    }
}

/// Test-only: spawn a harmless dummy worker, then run real emergency_stop.
/// Gated by TIPPY_GUARD_SIMULATE=1. Never stresses GPU/RAM/disk.
#[tauri::command]
fn guard_simulate_emergency(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<guard::GuardSnapshotDto, String> {
    if !guard_simulate_allowed() {
        return Err("guard_simulate_disabled".into());
    }
    let (dummy_id, dummy_pid) =
        sidecar::spawn_harmless_dummy().map_err(|err| err.to_string())?;
    log::log_line(
        &state.log_path,
        "info",
        &format!("Tippy Guard simulate: dummy worker id={dummy_id} pid={dummy_pid}"),
    );
    let issue = format!(
        "Simulated Tippy Guard critical pressure (test-only). Dummy worker PID {dummy_pid}."
    );
    guard_emergency_stop(app, state, Some(issue))
}

#[tauri::command]
fn guard_emergency_stop(
    app: AppHandle,
    state: State<'_, AppState>,
    issue: Option<String>,
) -> Result<guard::GuardSnapshotDto, String> {
    let issue = issue.unwrap_or_else(|| "Tippy Guard emergency stop".into());
    let data_dir = state
        .store
        .lock()
        .map_err(|_| "store_busy".to_string())?
        .root()
        .to_path_buf();
    let ids = state
        .store
        .lock()
        .map_err(|_| "store_busy".to_string())?
        .list_ids()
        .map_err(|err| err.to_string())?;
    let mut projects = Vec::new();
    for id in &ids {
        if let Ok(project) = state.store.lock().map_err(|_| "store_busy".to_string())?.load_project(id)
        {
            projects.push(project);
        }
    }
    // Flip in-flight media cancel flags so FFmpeg loops exit without waiting on UI.
    if let Ok(cancels) = state.cancels.lock() {
        for flag in cancels.values() {
            flag.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }
    let (persisted, kills) =
        guard::emergency_stop(&data_dir, &mut projects, &issue).map_err(|err| err.to_string())?;
    {
        let store = state.store.lock().map_err(|_| "store_busy".to_string())?;
        for project in &projects {
            store
                .save_project(project, true)
                .map_err(|err| err.to_string())?;
        }
    }
    let snap = guard::snapshot_dto(&persisted);
    let _ = app.emit("tippy://guard/emergency", &snap);
    let _ = app.emit("tippy://guard/snapshot", &snap);
    let _ = app.emit("tippy://guard/kills", &kills);
    log::log_line(
        &state.log_path,
        "info",
        &format!(
            "Tippy Guard emergency stop issue={issue} kills={}",
            kills.len()
        ),
    );
    Ok(snap)
}

#[tauri::command]
fn list_workspace(state: State<'_, AppState>) -> Result<Workspace, String> {
    service::workspace(state.inner()).map_err(|err| err.to_string())
}

#[tauri::command]
fn create_project(state: State<'_, AppState>, name: String) -> Result<Project, String> {
    service::create_project(state.inner(), &name).map_err(|err| err.to_string())
}

#[tauri::command]
fn open_project(app: AppHandle, state: State<'_, AppState>, project_id: String) -> Result<Project, String> {
    let project = service::open_project(state.inner(), &project_id).map_err(|err| err.to_string())?;
    allow_project_source(&app, &project)?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
async fn pick_video(
    app: AppHandle,
    window: tauri::WebviewWindow,
    audio: Option<bool>,
) -> Result<Option<String>, String> {
    // Never call blocking_pick_file from a command: on Windows it deadlocks the
    // UI thread (run_on_main_thread + sync recv) so the dialog never appears and
    // the window goes Not Responding. Use the callback API and wait off-thread.
    let (tx, rx) = std::sync::mpsc::channel();
    let mut picker = app.dialog().file();
    #[cfg(any(windows, target_os = "macos"))]
    {
        picker = picker.set_parent(&window);
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = &window;
    }
    let picker = if audio.unwrap_or(false) {
        picker
            .add_filter(
                "Audio",
                &["wav", "mp3", "m4a", "aac", "flac", "ogg", "opus", "mp4", "mkv"],
            )
            .set_title("Choose audio source")
    } else {
        picker
            .add_filter("Video", &["mp4", "mov", "mkv", "webm", "m4v"])
            .set_title("Import video")
    };
    picker.pick_file(move |file| {
        let _ = tx.send(file);
    });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|err| err.to_string())?
        .map_err(|_| "pick_video_channel_closed".to_string())?;
    match picked {
        Some(path) => Ok(Some(
            path.into_path()
                .map_err(|err| err.to_string())?
                .display()
                .to_string(),
        )),
        None => Ok(None),
    }
}

#[tauri::command]
async fn import_video(
    app: AppHandle,
    project_id: String,
    path: String,
) -> Result<Project, String> {
    // Keep host metrics / store work off the UI and async executor so a wedged
    // nvidia-smi / probe path cannot freeze the WebView invoke channel.
    let app_for_work = app.clone();
    let project_id_for_work = project_id.clone();
    let project = tauri::async_runtime::spawn_blocking(move || {
        let state = app_for_work.state::<AppState>();
        service::import_video(
            state.inner(),
            &project_id_for_work,
            std::path::Path::new(&path),
        )
        .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())??;
    allow_project_source(&app, &project)?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn start_media_analysis(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    media_id: String,
) -> Result<Project, String> {
    let project = service::start_media_analysis(state.inner(), &project_id, &media_id)
        .map_err(|err| err.to_string())?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn recover_analysis_job(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    job_id: String,
) -> Result<Project, String> {
    let project = service::recover_analysis_job(state.inner(), &project_id, &job_id)?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn recover_canonical_moments(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    media_id: String,
) -> Result<Project, String> {
    let project = service::recover_canonical_moments(state.inner(), &project_id, &media_id)
        .map_err(|err| err.to_string())?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn request_preview_window(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    media_id: String,
    start_ms: Option<u64>,
    prefetch: Option<bool>,
) -> Result<Project, String> {
    let project =
        service::request_preview_window(state.inner(), &project_id, &media_id, start_ms, prefetch.unwrap_or(false))
            .map_err(|err| err.to_string())?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn request_playback_proxy(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    media_id: String,
) -> Result<Project, String> {
    let project = service::request_playback_proxy(state.inner(), &project_id, &media_id)
        .map_err(|err| err.to_string())?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn export_video(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    media_id: String,
) -> Result<Project, String> {
    let project = service::export_video(state.inner(), &project_id, &media_id)
        .map_err(|err| err.to_string())?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn cancel_job(
    state: State<'_, AppState>,
    project_id: String,
    job_id: String,
) -> Result<Project, String> {
    service::cancel_job(state.inner(), &project_id, &job_id).map_err(|err| err.to_string())
}

#[tauri::command]
fn pause_job(
    state: State<'_, AppState>,
    project_id: String,
    job_id: String,
) -> Result<Project, String> {
    service::pause_job(state.inner(), &project_id, &job_id).map_err(|err| err.to_string())
}

#[tauri::command]
fn resume_job(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    job_id: String,
) -> Result<Project, String> {
    let data_dir = state
        .store
        .lock()
        .map_err(|_| "store_busy".to_string())?
        .root()
        .to_path_buf();
    let guard_state = guard::load_state(&data_dir);
    if guard_state.restart_loop_blocked {
        return Err(
            "Tippy Guard restart-loop protection is active. Clear it only after the host is stable."
                .into(),
        );
    }
    let project =
        service::resume_job(state.inner(), &project_id, &job_id).map_err(|err| err.to_string())?;
    // Manual resume is allowed even in crash_recovery; clear emergency popup but keep recovery until creator clears.
    let _ = guard::acknowledge_emergency(&data_dir);
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn longform_checkpoint_progress(
    state: State<'_, AppState>,
    project_id: String,
    media_id: String,
) -> Result<Option<service::LongformCheckpointProgressDto>, String> {
    service::longform_checkpoint_progress(state.inner(), &project_id, &media_id)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn retry_job(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    job_id: String,
) -> Result<Project, String> {
    let project =
        service::retry_job(state.inner(), &project_id, &job_id).map_err(|err| err.to_string())?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn submit_tippy(
    app: AppHandle,
    state: State<'_, AppState>,
    text: String,
    project_id: Option<String>,
) -> TippyReply {
    let reply = service::ask_tippy(state.inner(), project_id.as_deref(), &text);
    if reply.handled {
        if let Some(project_id) = project_id.as_deref() {
            kick(&app, project_id);
        }
    }
    reply
}

#[tauri::command]
fn create_short(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    moment_id: String,
) -> Result<Project, String> {
    let project = service::queue_short(state.inner(), &project_id, &moment_id)
        .map_err(|err| err.to_string())?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn undo_short_change(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    sequence_id: String,
) -> Result<Project, String> {
    let project = service::undo_short_change(state.inner(), &project_id, &sequence_id)
        .map_err(|err| err.to_string())?;
    kick(&app, &project_id);
    Ok(project)
}

#[tauri::command]
fn accept_short_changes(
    state: State<'_, AppState>,
    project_id: String,
    sequence_id: String,
) -> Result<Project, String> {
    service::accept_short_changes(state.inner(), &project_id, &sequence_id)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn edit_timeline(
    state: State<'_, AppState>,
    project_id: String,
    edit: editor::TimelineEdit,
) -> Result<Project, String> {
    service::edit_timeline(state.inner(), &project_id, edit).map_err(|err| err.to_string())
}

#[tauri::command]
fn export_short(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    sequence_id: String,
) -> Result<Project, String> {
    let project = service::export_short(state.inner(), &project_id, &sequence_id)
        .map_err(|err| err.to_string())?;
    kick(&app, &project_id);
    Ok(project)
}

fn kick(app: &AppHandle, project_id: &str) {
    let app = app.clone();
    let project_id = project_id.to_string();
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let data_dir = state
            .store
            .lock()
            .unwrap_or_else(|err| err.into_inner())
            .root()
            .to_path_buf();
        let guard_state = guard::load_state(&data_dir);
        let snap = guard::snapshot_dto(&guard_state);
        if snap.intensive_blocked || snap.restart_loop_blocked || !snap.processing_allowed {
            let _ = app.emit("tippy://guard/snapshot", &snap);
            log::log_line(
                &state.log_path,
                "info",
                "Tippy Guard holding intensive jobs; media-only import (probe/thumbnail) still runs",
            );
        }
        let gate = drain_gate(&project_id);
        let _guard = gate.lock().unwrap_or_else(|err| err.into_inner());
        let emitter = app.clone();
        let _ = service::run_pending(state.inner(), &project_id, &mut |_project, event| {
            let _ = emitter.emit("tippy-event", event.clone());
        });
    });
}

fn drain_gate(project_id: &str) -> Arc<Mutex<()>> {
    static GATES: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    let gates = GATES.get_or_init(|| Mutex::new(HashMap::new()));
    let mut map = gates.lock().unwrap_or_else(|err| err.into_inner());
    map.entry(project_id.to_string())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone()
}

#[tauri::command]
fn stat_local_replay(path: String) -> Result<obs_local::ReplayStat, String> {
    obs_local::replay_stat(std::path::Path::new(&path))
}

#[tauri::command]
fn keychain_save(service: String, account: String, secret: String) -> Result<(), String> {
    keychain::save(&service, &account, &secret)
}

#[tauri::command]
fn keychain_load(service: String, account: String) -> Result<String, String> {
    keychain::load(&service, &account)
}

#[tauri::command]
fn keychain_clear(service: String, account: String) -> Result<(), String> {
    keychain::clear(&service, &account)
}

#[tauri::command]
fn sidecar_start(state: State<'_, AppState>, program: String, args: Vec<String>) -> Result<String, String> {
    if args.get(2).map(String::as_str) == Some("job") {
        if !state.flags.desktop_vod_intelligence {
            return Err("desktop_vod_intelligence_disabled".to_string());
        }
        let root = flags::resolved_streamerstip_react_root(&state.flags)
            .ok_or_else(|| "scanner_root_missing".to_string())?;
        let expected = std::path::Path::new(&root).join("services/tippy-vod-scanner/src/cli.ts");
        let cli = args.get(1).ok_or_else(|| "bad_cli".to_string())?;
        let actual = std::fs::canonicalize(cli).map_err(|_| "bad_cli".to_string())?;
        if actual != std::fs::canonicalize(expected).map_err(|_| "bad_cli".to_string())? {
            return Err("bad_cli".to_string());
        }
    }
    sidecar::start(&program, &args)
}

#[tauri::command]
fn sidecar_cancel(id: String) -> Result<(), String> {
    sidecar::cancel(&id)
}

#[tauri::command]
fn sidecar_progress(id: String) -> Option<String> {
    sidecar::progress(&id)
}

#[tauri::command]
async fn sidecar_wait(app: tauri::AppHandle, id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let job = sidecar::scanner_job(&id);
        let output = sidecar::wait(&id)?;
        if let Some(job) = job {
            service::ingest_scanner_job(app.state::<AppState>().inner(), &job)
                .map_err(|err| err.to_string())?;
        }
        Ok(output)
    }).await.map_err(|_| "sidecar_failed".to_string())?
}

#[tauri::command]
fn cancel_director_render(state: State<'_, AppState>, project_id: String) {
    service::cancel_director_render(state.inner(), &project_id);
}

#[tauri::command]
async fn sample_source_layout(app: AppHandle, project_id: String) -> Result<Vec<Vec<u8>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let project = service::open_project(state.inner(), &project_id).map_err(|err| err.to_string())?;
        let media = project.media.first().ok_or("Import a recording first.")?;
        let probe = media.probe.as_ref().ok_or("Wait for the recording to finish probing.")?;
        let mut frames = Vec::new();
        for fraction in [0.12, 0.38, 0.64, 0.88] {
            let seek = format!("{:.3}", probe.duration_ms as f64 / 1000.0 * fraction);
            let mut sample_cmd = std::process::Command::new("ffmpeg");
            sample_cmd.args(["-nostdin", "-v", "error", "-timelimit", "8", "-ss", &seek, "-i", &media.original_path,
                    "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=160:90,format=gray",
                    "-threads", "1", "-f", "rawvideo", "-"]);
            crate::win_cmd::apply_create_no_window(&mut sample_cmd);
            let sample = sample_cmd.output().map_err(|err| err.to_string())?;
            if !sample.status.success() || sample.stdout.len() != 160 * 90 {
                return Err("Studio could not sample the recording layout.".into());
            }
            frames.push(sample.stdout);
        }
        Ok(frames)
    }).await.map_err(|err| err.to_string())?
}

#[tauri::command]
async fn director_export_assembly(
    app: AppHandle, project_id: String, orientation: String, settings: Option<service::AssemblyLayout>,
    preview_only: Option<bool>,
) -> Result<Project, String> {
    tauri::async_runtime::spawn_blocking(move || {
        service::export_assembly(app.state::<AppState>().inner(), &project_id, &orientation, settings.unwrap_or_default(), preview_only.unwrap_or(false))
            .map_err(|err| err.to_string())
    }).await.map_err(|err| err.to_string())?
}

fn allow_project_source(app: &AppHandle, project: &Project) -> Result<(), String> {
    for media in &project.media {
        let source = std::path::Path::new(&media.original_path);
        if source.is_absolute() && source.is_file() {
            app.asset_protocol_scope().allow_file(source).map_err(|err| err.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn project_from_highlight(app: AppHandle, item_id: String, version: Option<String>) -> Result<Project, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let project = service::project_from_highlight(app.state::<AppState>().inner(), &item_id, version.as_deref())
            .map_err(|err| err.to_string())?;
        allow_project_source(&app, &project)?;
        Ok(project)
    }).await.map_err(|err| err.to_string())?
}

#[tauri::command]
async fn save_highlight_bounds(
    app: AppHandle, item_id: String, bounds: Option<library::EncounterBounds>,
) -> Result<LibrarySnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        service::save_highlight_bounds(app.state::<AppState>().inner(), &item_id, bounds)
            .map_err(|err| err.to_string())
    }).await.map_err(|err| err.to_string())?
}

#[tauri::command]
fn decide_highlight(state: State<'_, AppState>, item_id: String, decision: Option<String>, version: Option<String>) -> Result<LibrarySnapshot, String> {
    service::decide_highlight(state.inner(), &item_id, decision, version).map_err(|err| err.to_string())
}

#[tauri::command]
fn record_highlight_feedback(state: State<'_, AppState>, item_id: String, action: String) -> Result<LibrarySnapshot, String> {
    service::record_highlight_feedback(state.inner(), &item_id, &action).map_err(|err| err.to_string())
}

#[tauri::command]
async fn director_export_encounter(
    app: tauri::AppHandle, item_id: String, orientation: String, layout: String, region: String,
    captions: bool, version: Option<String>,
    camera_size: Option<f64>, camera_x: Option<f64>, camera_y: Option<f64>,
    placement_mode: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        service::export_scanner_encounter(app.state::<AppState>().inner(), &item_id, &orientation, &layout,
            &region, captions, version.as_deref(), camera_size, camera_x, camera_y,
            placement_mode.as_deref()).map_err(|error| error.to_string())
    }).await.map_err(|_| "director_worker_failed".to_string())?
}

#[tauri::command]
async fn prepare_playback(app: AppHandle, source_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let copy = service::prepare_playback(state.inner(), &source_path).map_err(|err| err.to_string())?;
        app.asset_protocol_scope().allow_file(&copy).map_err(|err| err.to_string())?;
        Ok(copy.to_string_lossy().into_owned())
    }).await.map_err(|err| err.to_string())?
}

#[tauri::command]
fn list_library(app: AppHandle, state: State<'_, AppState>) -> Result<LibrarySnapshot, String> {
    let snapshot = service::list_library(state.inner()).map_err(|err| err.to_string())?;
    let scope = app.asset_protocol_scope();
    for item in snapshot.items.iter().filter(|item| !item.missing && item.trashed_at.is_none()) {
        for path in std::iter::once(item.source_path.as_str()).chain(item.thumbnail_path.as_deref()) {
            let path = std::path::Path::new(path);
            if path.is_absolute() && path.is_file() {
                scope.allow_file(path).map_err(|err| err.to_string())?;
            }
        }
    }
    Ok(snapshot)
}

#[tauri::command]
fn reveal_library_asset(state: State<'_, AppState>, source_path: String) -> Result<(), String> {
    service::reveal_library_asset(state.inner(), &source_path).map_err(|err| err.to_string())
}

#[tauri::command]
fn create_folder(
    state: State<'_, AppState>,
    name: String,
    parent_id: Option<String>,
) -> Result<LibraryFolder, String> {
    service::create_library_folder(state.inner(), parent_id.as_deref(), &name)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn rename_folder(
    state: State<'_, AppState>,
    folder_id: String,
    name: String,
) -> Result<LibraryFolder, String> {
    service::rename_library_folder(state.inner(), &folder_id, &name).map_err(|err| err.to_string())
}

#[tauri::command]
fn move_folder(
    state: State<'_, AppState>,
    folder_id: String,
    parent_id: Option<String>,
) -> Result<LibraryFolder, String> {
    service::move_library_folder(state.inner(), &folder_id, parent_id.as_deref())
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn delete_folder(state: State<'_, AppState>, folder_id: String) -> Result<LibrarySnapshot, String> {
    service::delete_library_folder(state.inner(), &folder_id).map_err(|err| err.to_string())
}

#[tauri::command]
fn add_item_to_folder(
    state: State<'_, AppState>,
    folder_id: String,
    item_id: String,
) -> Result<LibrarySnapshot, String> {
    service::add_library_item_to_folder(state.inner(), &folder_id, &item_id)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn remove_item_from_folder(
    state: State<'_, AppState>,
    folder_id: String,
    item_id: String,
) -> Result<LibrarySnapshot, String> {
    service::remove_library_item_from_folder(state.inner(), &folder_id, &item_id)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn rename_library_item(
    state: State<'_, AppState>,
    item_id: String,
    title: String,
) -> Result<LibrarySnapshot, String> {
    service::rename_library_item(state.inner(), &item_id, &title).map_err(|err| err.to_string())
}

#[tauri::command]
fn favorite_item(
    state: State<'_, AppState>,
    item_id: String,
    favorite: bool,
) -> Result<LibrarySnapshot, String> {
    service::favorite_library_item(state.inner(), &item_id, favorite).map_err(|err| err.to_string())
}

#[tauri::command]
fn trash_item(state: State<'_, AppState>, item_id: String) -> Result<LibrarySnapshot, String> {
    service::trash_library_item(state.inner(), &item_id).map_err(|err| err.to_string())
}

#[tauri::command]
fn restore_item(state: State<'_, AppState>, item_id: String) -> Result<LibrarySnapshot, String> {
    service::restore_library_item(state.inner(), &item_id).map_err(|err| err.to_string())
}

#[tauri::command]
fn permanently_delete_item(
    state: State<'_, AppState>,
    item_id: String,
) -> Result<LibrarySnapshot, String> {
    service::permanently_delete_library_item(state.inner(), &item_id).map_err(|err| err.to_string())
}

#[tauri::command]
fn relink_item(
    state: State<'_, AppState>,
    item_id: String,
    source_path: String,
) -> Result<LibrarySnapshot, String> {
    service::relink_library_item(state.inner(), &item_id, &source_path)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn search_library(state: State<'_, AppState>, query: String) -> Result<LibrarySnapshot, String> {
    service::search_library(state.inner(), &query).map_err(|err| err.to_string())
}

#[tauri::command]
fn index_project_media(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<LibrarySnapshot, String> {
    service::index_project_media(state.inner(), &project_id).map_err(|err| err.to_string())
}

#[tauri::command]
fn host_resources() -> resources::HostResources {
    // Cached-only IPC read. Probes run on the watchdog thread and publish here.
    resources::cached_host_metrics()
}

#[tauri::command]
fn log_resource_decision(state: State<AppState>, line: String) -> Result<(), String> {
    let path = state.log_path.with_file_name("resource-monitor.jsonl");
    resources::append_decision(&path, &line)
}

fn data_dir(app: &tauri::App) -> Result<PathBuf, Box<dyn std::error::Error>> {
    if let Ok(path) = std::env::var("TIPPY_DATA_DIR") {
        if !path.trim().is_empty() {
            return Ok(PathBuf::from(path));
        }
    }
    Ok(app.path().app_data_dir()?)
}

fn write_canonical_preflight(dir: &Path, state: &AppState) {
    let ready = canonical::readiness(&state.flags);
    let guard_state = guard::load_state(dir);
    let snap = guard::snapshot_dto(&guard_state);
    let payload = json!({
        "schemaVersion": 1,
        "at": project::now_iso(),
        "safeStartup": matches!(
            std::env::var("TIPPY_SAFE_STARTUP").as_deref(),
            Ok("1") | Ok("true") | Ok("TRUE")
        ),
        "sessionAuthorizeEnv": matches!(
            std::env::var("TIPPY_CANONICAL_SESSION_AUTHORIZE").as_deref(),
            Ok("1") | Ok("true") | Ok("TRUE")
        ),
        "effectiveFlags": {
            "desktopVodIntelligence": state.flags.desktop_vod_intelligence
        },
        "canonicalIntelligence": ready,
        "selectedEngine": ready.selected_engine,
        "guard": {
            "profile": snap.profile,
            "level": snap.level,
            "processingAllowed": snap.processing_allowed,
            "intensiveBlocked": snap.intensive_blocked,
            "crashRecovery": snap.crash_recovery,
            "emergencyActive": snap.emergency_active,
            "restartLoopBlocked": snap.restart_loop_blocked,
            "pressureLevel": snap.pressure_level,
            "telemetryHealth": snap.telemetry_health,
            "containmentStatus": snap.containment_status,
            "containmentVerified": snap.containment_verified,
            "sessionAuthorized": guard::is_canonical_session_authorized(),
            "admitKind": guard::CANONICAL_SESSION_ADMIT_KIND
        },
        "dependencies": {
            "scannerCli": ready.scanner_cli,
            "speechPython": ready.speech_python,
            "ocrPython": ready.ocr_python,
            "visionPython": ready.vision_python,
            "directorWorker": ready.director_worker,
            "speechReady": ready.speech_ready,
            "ocrReady": ready.ocr_ready,
            "visionReady": ready.vision_ready,
            "qwenReady": ready.qwen_ready
        }
    });
    let path = dir.join("canonical-preflight.json");
    if let Err(err) = crate::atomic::write_json(&path, &payload) {
        log::log_line(
            &state.log_path,
            "warn",
            &format!("failed to write {}: {err}", path.display()),
        );
    }
}

fn bundled_index_navigate_url(app: &AppHandle) -> Result<tauri::Url, String> {
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(current) = window.url() {
            if current.scheme() == "tauri" {
                return tauri::Url::parse("tauri://localhost/index.html").map_err(|err| err.to_string());
            }
            if current.host_str() == Some("tauri.localhost") {
                let mut index = current;
                index.set_path("/index.html");
                index.set_query(None);
                index.set_fragment(None);
                return Ok(index);
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        return tauri::Url::parse("tauri://localhost/index.html").map_err(|err| err.to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        tauri::Url::parse("http://tauri.localhost/index.html").map_err(|err| err.to_string())
    }
}

fn log_main_webview_document_url(app: &AppHandle, log_path: &Path) {
    let Some(window) = app.get_webview_window("main") else {
        log::log_line(log_path, "warn", "main webview missing at startup");
        return;
    };
    let Ok(url) = window.url() else {
        log::log_line(log_path, "warn", "main webview document URL unavailable at startup");
        return;
    };
    let url_text = url.to_string();
    log::log_line(
        log_path,
        "info",
        &format!("main webview document URL: {url_text}"),
    );
    let dev_server = url_text.contains("localhost:1420") || url_text.contains("127.0.0.1:1420");
    if dev_server {
        log::log_line(
            log_path,
            "error",
            "main webview is on Vite devUrl but no dev server was detected at startup. \
             Rebuild with embedded frontend: npm run build && cargo build --features custom-protocol \
             (custom-protocol is default). A blank white window means the JS bundle never loaded.",
        );
        #[cfg(feature = "custom-protocol")]
        {
            match bundled_index_navigate_url(app) {
                Ok(index_url) => {
                    log::log_line(
                        log_path,
                        "info",
                        &format!("navigating main webview to bundled index ({index_url})"),
                    );
                    if let Err(err) = window.navigate(index_url) {
                        log::log_line(
                            log_path,
                            "error",
                            &format!("failed to navigate main webview to bundled index.html: {err}"),
                        );
                    } else {
                        log::log_line(log_path, "info", "main webview navigated to bundled index.html");
                    }
                }
                Err(err) => log::log_line(
                    log_path,
                    "error",
                    &format!("could not resolve bundled index URL for navigate: {err}"),
                ),
            }
        }
    }
}

#[cfg(test)]
mod launch_regression {
    #[test]
    fn default_features_enable_custom_protocol_embed() {
        assert!(
            cfg!(feature = "custom-protocol"),
            "debug/packaged launches must embed dist (no Vite on :1420)"
        );
    }
}

// Canonical startup runs before the periodic watchdog. Only the receiving
// thread publishes a sample so a late probe cannot change a denied session.
fn startup_sample(
    probe: impl FnOnce() -> resources::HostResources + Send + 'static,
    timeout: std::time::Duration,
) -> Result<resources::HostResources, resources::TelemetryHealth> {
    use resources::TelemetryHealth;
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let start = std::time::Instant::now();
    std::thread::Builder::new()
        .name("guard-startup".into())
        .spawn(move || {
            let _ = tx.send(probe());
        })
        .map_err(|_| TelemetryHealth::Unavailable)?;
    let host = rx.recv_timeout(timeout).map_err(|err| match err {
        std::sync::mpsc::RecvTimeoutError::Timeout => TelemetryHealth::Stale,
        _ => TelemetryHealth::Unavailable,
    })?;
    if start.elapsed() >= timeout {
        return Err(TelemetryHealth::Stale);
    }
    resources::assess_host_pressure(&host)?;
    Ok(host)
}

fn authorize_at_startup() -> Result<(), String> {
    match startup_sample(
        resources::read_host_metrics,
        std::time::Duration::from_secs(5),
    ) {
        Ok(host) => {
            // Healthy telemetry can still indicate high or critical pressure.
            // Keep the live pressure check and every persisted lock in Guard.
            resources::publish_host_metrics_cache(host);
            guard::record_telemetry_ok();
            guard::authorize_canonical_session()
        }
        Err(fault) => {
            guard::record_telemetry_fault(fault);
            Err(format!(
                "Guard startup telemetry {}. Session denied.",
                fault.as_str()
            ))
        }
    }
}

#[cfg(test)]
mod startup_telemetry_tests {
    use super::{resources::*, startup_sample};
    use std::time::Duration;

    fn sample() -> HostResources {
        HostResources {
            memory_measured: true,
            memory_percent: Some(41.7),
            commit_percent: Some(36.7),
            avail_phys_mb: Some(19031.0),
            cpu_percent: None,
            gpu_util_percent: None,
            vram_total_mb: None,
            vram_used_mb: None,
            encoder_util_percent: None,
        }
    }

    #[test]
    fn first_sample_preserves_live_pressure_even_without_gpu() {
        for (pct, expected) in [(41.7, PressureBand::Normal), (99.9, PressureBand::Critical)] {
            let host = startup_sample(
                move || HostResources {
                    memory_percent: Some(pct),
                    ..sample()
                },
                Duration::from_secs(2),
            )
            .unwrap();
            assert_eq!(assess_host_pressure(&host), Ok(expected));
        }
    }

    #[test]
    fn both_startup_paths_prime_guard_before_authorization() {
        // Test builds skip live admission. Check production wiring separately.
        let source = include_str!("lib.rs");
        let startup = source.rsplit_once("pub fn run()").unwrap().1
            .split_once("write_canonical_preflight(&dir").unwrap().0;
        assert_eq!(startup.matches("match authorize_at_startup()").count(), 1);
        assert!(!startup.contains("guard::authorize_canonical_session()"));
        let recover_at = startup.find("service::recover_all(&state)").unwrap();
        let crash_at = startup.find("guard::on_crash_safe_startup").unwrap();
        let auth_at = startup.find("match authorize_at_startup()").unwrap();
        assert!(recover_at < crash_at && crash_at < auth_at);
        let helper = source.split_once("fn authorize_at_startup()").unwrap().1
            .split_once("#[cfg(test)]").unwrap().0;
        let (_, after_publish) = helper.split_once("publish_host_metrics_cache(host)").unwrap();
        let (_, after_health) = after_publish.split_once("record_telemetry_ok()").unwrap();
        assert!(after_health.contains("guard::authorize_canonical_session()"));
    }

    #[test]
    fn missing_and_late_startup_samples_fail_closed() {
        let missing = startup_sample(
            || HostResources {
                memory_measured: false,
                ..sample()
            },
            Duration::from_secs(2),
        );
        assert_eq!(missing.unwrap_err(), TelemetryHealth::Unavailable);
        assert_eq!(
            startup_sample(sample, Duration::ZERO).unwrap_err(),
            TelemetryHealth::Stale
        );
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let dir = data_dir(app)?;
            let mut state = AppState::open(
                dir.clone(),
                Box::new(media::FfmpegMediaEngine),
                Box::new(speech::WhisperCli::discover()),
            )?;
            let safe_startup = matches!(
                std::env::var("TIPPY_SAFE_STARTUP").as_deref(),
                Ok("1") | Ok("true") | Ok("TRUE")
            );
            let session_authorize = matches!(
                std::env::var("TIPPY_CANONICAL_SESSION_AUTHORIZE").as_deref(),
                Ok("1") | Ok("true") | Ok("TRUE")
            );
            if safe_startup {
                // Keep crash-safe defaults: never auto-enable from flags.json alone.
                state.flags.desktop_vod_intelligence = false;
                log::log_line(
                    &state.log_path,
                    "info",
                    "TIPPY_SAFE_STARTUP: intensive VOD intelligence disabled until manually enabled",
                );
            } else if std::env::var_os("TIPPY_PACKAGED_RUNTIME").is_some() {
                state.flags.desktop_vod_intelligence = true;
            }
            let startup_engine = engine_pin::validate_startup_engine(&state.flags);
            log::log_line(
                &state.log_path,
                if startup_engine.matches { "info" } else { "warn" },
                &format!(
                    "engine pin startup expected={} actual={} matches={} source={}",
                    startup_engine.expected_sha,
                    startup_engine.actual_sha.as_deref().unwrap_or("unreadable"),
                    startup_engine.matches,
                    startup_engine.source
                ),
            );
            let data_dir = {
                let store = state.store.lock().expect("store");
                store.root().to_path_buf()
            };
            guard::set_runtime_data_dir(data_dir.clone());
            // Classify cancel / restart / crash before session authorization so
            // crash-safe startup cannot wipe a session that Guard just admitted.
            let ids = service::recover_all(&state);
            let guard_state = guard::on_crash_safe_startup(&data_dir, ids.len());
            if !ids.is_empty() || guard_state.crash_recovery {
                log::log_line(
                    &state.log_path,
                    "info",
                    &format!(
                        "Tippy Guard recovery: {} project(s) settled; crash_recovery={} restart_loop_blocked={}",
                        ids.len(),
                        guard_state.crash_recovery,
                        guard_state.restart_loop_blocked
                    ),
                );
            }
            let _ = app.emit("tippy://guard/snapshot", guard::snapshot_dto(&guard_state));
            let guard_locked = guard_state.crash_recovery
                || guard_state.emergency_active
                || guard_state.restart_loop_blocked;
            let want_session = session_authorize
                || (!safe_startup && state.flags.desktop_vod_intelligence);
            if want_session && !guard_locked {
                match authorize_at_startup() {
                    Ok(()) => {
                        // Process-local only — does not rewrite flags.json / production defaults.
                        state.flags.desktop_vod_intelligence = true;
                        log::log_line(
                            &state.log_path,
                            "info",
                            if safe_startup {
                                "Tippy Guard admitted canonical session authorization for this Preview process"
                            } else {
                                "Tippy Guard admitted canonical session authorization for this process"
                            },
                        );
                    }
                    Err(err) => {
                        guard::mark_canonical_session_blocked(&err);
                        log::log_line(
                            &state.log_path,
                            "warn",
                            &format!(
                                "Canonical session authorization blocked (no Scout fallback while requested): {err}"
                            ),
                        );
                    }
                }
            } else if want_session && guard_locked {
                log::log_line(
                    &state.log_path,
                    "warn",
                    "Canonical session authorization deferred until Tippy Guard crash/emergency/restart-loop lock is cleared",
                );
            }
            write_canonical_preflight(&dir, &state);
            if matches!(
                std::env::var("TIPPY_CANONICAL_PREFLIGHT").as_deref(),
                Ok("1") | Ok("true") | Ok("TRUE")
            ) {
                log::log_line(
                    &state.log_path,
                    "info",
                    "TIPPY_CANONICAL_PREFLIGHT: wrote canonical-preflight.json (no recording import)",
                );
            }
            match preview::serve(dir) {
                Ok(origin) => {
                    log::log_line(&state.log_path, "info", &format!("preview server {origin}"));
                    state.preview_origin = origin;
                }
                Err(err) => {
                    log::log_line(
                        &state.log_path,
                        "error",
                        &format!("preview server failed: {err}"),
                    );
                }
            }
            let status = state.engine_status();
            log::log_line(&state.log_path, "info", &status.message);
            if state.flags.desktop_chat_replay {
                match obs_local::serve(app.handle().clone()) {
                    Ok(origin) => log::log_line(
                        &state.log_path,
                        "info",
                        &format!("OBS chat channel {origin}"),
                    ),
                    Err(err) => log::log_line(
                        &state.log_path,
                        "error",
                        &format!("OBS chat channel failed: {err}"),
                    ),
                }
            } else {
                log::log_line(
                    &state.log_path,
                    "info",
                    "OBS chat channel is off until desktopChatReplay is true",
                );
            }
            // Backend watchdog — independent of React/WebView. Uses native memory counters.
            {
                let handle = app.handle().clone();
                let data_dir = data_dir.clone();
                let log_path = state.log_path.clone();
                let monitor_path = state.log_path.with_file_name("resource-monitor.jsonl");
                std::thread::spawn(move || {
                    let mut last_band = resources::PressureBand::Normal;
                    let mut critical_tripped = false;
                    loop {
                        // Test hook: force pressure without UI (survives WebView kill).
                        let forced = std::fs::read_to_string(data_dir.join("force-pressure.txt"))
                            .ok()
                            .map(|raw| raw.trim().to_ascii_lowercase())
                            .filter(|raw| !raw.is_empty());
                        if forced.as_deref() == Some("clear") {
                            let _ = std::fs::remove_file(data_dir.join("force-pressure.txt"));
                        }
                        // Probe on this non-UI thread only, then publish for IPC.
                        let host = resources::read_host_metrics();
                        resources::publish_host_metrics_cache(host.clone());
                        let assessed = resources::assess_host_pressure(&host);
                        let mut band = match assessed {
                            Ok(b) => {
                                guard::record_telemetry_ok();
                                b
                            }
                            Err(fault) => {
                                guard::record_telemetry_fault(fault);
                                // Fail closed: treat unavailable/stale like High (pause intensive).
                                resources::PressureBand::High
                            }
                        };
                        let telemetry_fault = assessed.is_err();
                        if let Some(raw) = forced.as_deref() {
                            band = match raw {
                                "elevated" => resources::PressureBand::Elevated,
                                "high" => resources::PressureBand::High,
                                "critical" => resources::PressureBand::Critical,
                                "clear" | "normal" => resources::PressureBand::Normal,
                                _ => band,
                            };
                        }
                        let line = resources::native_monitor_line(&host, band);
                        let _ = resources::append_decision(&monitor_path, &line);
                        if telemetry_fault {
                            let issue = "Tippy Guard paused intensive work — host telemetry unavailable or invalid (fail closed).";
                            let _ = guard::set_pressure_label(
                                &data_dir,
                                "telemetry_unavailable",
                                Some(issue),
                            );
                            let app_state = handle.state::<AppState>();
                            let mut projects = Vec::new();
                            if let Ok(ids) = app_state
                                .store
                                .lock()
                                .map_err(|_| ())
                                .and_then(|store| store.list_ids().map_err(|_| ()))
                            {
                                for id in &ids {
                                    if let Ok(project) = app_state
                                        .store
                                        .lock()
                                        .map_err(|_| ())
                                        .and_then(|store| store.load_project(id).map_err(|_| ()))
                                    {
                                        projects.push(project);
                                    }
                                }
                            }
                            let paused = guard::soft_pause_intensive(&mut projects, issue);
                            if let Ok(store) = app_state.store.lock() {
                                for project in &projects {
                                    let _ = store.save_project(project, true);
                                }
                            }
                            let persisted = guard::load_state(&data_dir);
                            let snap = guard::snapshot_dto(&persisted);
                            let _ = handle.emit("tippy://guard/snapshot", &snap);
                            log::log_line(
                                &log_path,
                                "warn",
                                &format!("Tippy Guard telemetry fault pause intensive paused={paused}"),
                            );
                            last_band = band;
                            std::thread::sleep(std::time::Duration::from_secs(2));
                            continue;
                        }
                        let persisted_label = guard::load_state(&data_dir).pressure_level;
                        if !resources::watchdog_should_persist_pressure(
                            band,
                            last_band,
                            persisted_label.as_str(),
                        ) {
                            std::thread::sleep(std::time::Duration::from_secs(2));
                            continue;
                        }
                        let state = handle.state::<AppState>();
                        let Ok(ids) = state
                            .store
                            .lock()
                            .map_err(|_| ())
                            .and_then(|store| store.list_ids().map_err(|_| ()))
                        else {
                            std::thread::sleep(std::time::Duration::from_secs(2));
                            continue;
                        };
                        let mut projects = Vec::new();
                        for id in &ids {
                            if let Ok(project) = state
                                .store
                                .lock()
                                .map_err(|_| ())
                                .and_then(|store| store.load_project(id).map_err(|_| ()))
                            {
                                projects.push(project);
                            }
                        }
                        match band {
                            resources::PressureBand::Normal => {
                                critical_tripped = false;
                                if let Ok(persisted) =
                                    guard::set_pressure_level(&data_dir, band, None)
                                {
                                    let _ = handle
                                        .emit("tippy://guard/snapshot", guard::snapshot_dto(&persisted));
                                }
                            }
                            resources::PressureBand::Elevated => {
                                critical_tripped = false;
                                std::env::set_var("TIPPY_PARALLEL_LIMIT", "1");
                                std::env::set_var("TIPPY_FFMPEG_THREADS", "1");
                                let issue = resources::format_host_pressure_issue(
                                    "elevated — deferring new heavy jobs",
                                    &host,
                                );
                                log::log_line(&log_path, "info", &issue);
                                if let Ok(persisted) =
                                    guard::set_pressure_level(&data_dir, band, Some(&issue))
                                {
                                    let _ = handle
                                        .emit("tippy://guard/snapshot", guard::snapshot_dto(&persisted));
                                }
                            }
                            resources::PressureBand::High => {
                                critical_tripped = false;
                                std::env::set_var("TIPPY_PARALLEL_LIMIT", "1");
                                std::env::set_var("TIPPY_FFMPEG_THREADS", "1");
                                let issue = resources::format_host_pressure_issue(
                                    "high pressure — pausing intensive work",
                                    &host,
                                );
                                log::log_line(&log_path, "warn", &issue);
                                if let Ok(cancels) = state.cancels.lock() {
                                    for flag in cancels.values() {
                                        flag.store(true, std::sync::atomic::Ordering::Relaxed);
                                    }
                                }
                                let _ = sidecar::emergency_stop_all();
                                let paused = guard::soft_pause_intensive(&mut projects, &issue);
                                if let Ok(store) = state.store.lock() {
                                    for project in &projects {
                                        let _ = store.save_project(project, true);
                                    }
                                }
                                if let Ok(persisted) =
                                    guard::set_pressure_level(&data_dir, band, Some(&issue))
                                {
                                    let snap = guard::snapshot_dto(&persisted);
                                    let _ = handle.emit("tippy://guard/snapshot", &snap);
                                    log::log_line(
                                        &log_path,
                                        "info",
                                        &format!("Tippy Guard high pressure paused={paused}"),
                                    );
                                }
                            }
                            resources::PressureBand::Critical => {
                                if critical_tripped {
                                    last_band = band;
                                    std::thread::sleep(std::time::Duration::from_secs(2));
                                    continue;
                                }
                                critical_tripped = true;
                                let issue = resources::format_host_pressure_issue(
                                    "emergency stop — critical pressure",
                                    &host,
                                );
                                log::log_line(&log_path, "warn", &issue);
                                // Best-effort offender attribution (was missing on the 37GB incident).
                                let snapshot = resources::top_process_memory_snapshot(8);
                                log::log_line(&log_path, "warn", &snapshot);
                                if let Ok(cancels) = state.cancels.lock() {
                                    for flag in cancels.values() {
                                        flag.store(true, std::sync::atomic::Ordering::Relaxed);
                                    }
                                }
                                if let Ok((persisted, kills)) =
                                    guard::emergency_stop(&data_dir, &mut projects, &issue)
                                {
                                    if let Ok(store) = state.store.lock() {
                                        for project in &projects {
                                            let _ = store.save_project(project, true);
                                        }
                                    }
                                    let _ = guard::set_pressure_level(
                                        &data_dir,
                                        resources::PressureBand::Critical,
                                        Some(&issue),
                                    );
                                    let snap = guard::snapshot_dto(&persisted);
                                    let _ = handle.emit("tippy://guard/emergency", &snap);
                                    let _ = handle.emit("tippy://guard/snapshot", &snap);
                                    let _ = handle.emit("tippy://guard/kills", &kills);
                                }
                            }
                        }
                        last_band = band;
                        std::thread::sleep(std::time::Duration::from_secs(2));
                    }
                });
            }
            let t1_automation = matches!(
                std::env::var("TIPPY_T1_AUTOMATION").as_deref(),
                Ok("1") | Ok("true") | Ok("TRUE")
            );
            if t1_automation || guard_simulate_allowed() {
                let handle = app.handle().clone();
                let watch_dir = data_dir.clone();
                let log_path = state.log_path.clone();
                std::thread::spawn(move || {
                    loop {
                        let nav = watch_dir.join("t1-navigate.txt");
                        if nav.is_file() {
                            if let Ok(route) = std::fs::read_to_string(&nav) {
                                let route = route.trim().to_string();
                                if !route.is_empty() {
                                    let _ = handle.emit("tippy://t1/navigate", route);
                                }
                            }
                            let _ = std::fs::remove_file(&nav);
                        }
                        if t1_automation {
                            let open_project = watch_dir.join("t1-open-project.txt");
                            if open_project.is_file() {
                                if let Ok(raw) = std::fs::read_to_string(&open_project) {
                                    if let Some(project_id) = t1_open_project_id_valid(&raw) {
                                        log::log_line(
                                            &log_path,
                                            "info",
                                            &format!("T1 automation: open project {project_id}"),
                                        );
                                        let _ =
                                            handle.emit("tippy://t1/open-project", project_id);
                                    } else {
                                        log::log_line(
                                            &log_path,
                                            "warn",
                                            "T1 automation: ignored invalid t1-open-project.txt",
                                        );
                                    }
                                }
                                let _ = std::fs::remove_file(&open_project);
                            }
                        }
                        let theme = watch_dir.join("t1-theme.txt");
                        if theme.is_file() {
                            if let Ok(value) = std::fs::read_to_string(&theme) {
                                let value = value.trim().to_string();
                                if value == "light" || value == "dark" {
                                    let _ = handle.emit("tippy://t1/theme", value);
                                }
                            }
                            let _ = std::fs::remove_file(&theme);
                        }
                        let sidebar = watch_dir.join("t1-sidebar.txt");
                        if sidebar.is_file() {
                            if let Ok(value) = std::fs::read_to_string(&sidebar) {
                                let value = value.trim().to_string();
                                if value == "collapse" || value == "expand" {
                                    let _ = handle.emit("tippy://t1/sidebar", value);
                                }
                            }
                            let _ = std::fs::remove_file(&sidebar);
                        }
                        let sim = watch_dir.join("simulate-emergency.request");
                        if sim.is_file() && guard_simulate_allowed() {
                            let _ = std::fs::remove_file(&sim);
                            log::log_line(
                                &log_path,
                                "info",
                                "Tippy Guard simulate request file seen; emitting tippy://t1/simulate-emergency",
                            );
                            let _ = handle.emit("tippy://t1/simulate-emergency", true);
                        }
                        std::thread::sleep(std::time::Duration::from_millis(250));
                    }
                });
            }
            log_main_webview_document_url(app.handle(), &state.log_path);
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_meta,
            guard_get_snapshot,
            guard_set_profile,
            guard_acknowledge_emergency,
            guard_clear_crash_recovery,
            guard_resume_safe_mode,
            guard_recovery_status,
            guard_emergency_stop,
            guard_simulate_emergency,
            list_workspace,
            create_project,
            open_project,
            pick_video,
            import_video,
            start_media_analysis,
            recover_analysis_job,
            recover_canonical_moments,
            request_preview_window,
            request_playback_proxy,
            export_video,
            cancel_job,
            pause_job,
            resume_job,
            longform_checkpoint_progress,
            retry_job,
            submit_tippy,
            create_short,
            undo_short_change,
            accept_short_changes,
            export_short,
            edit_timeline,
            stat_local_replay,
            keychain_save,
            keychain_load,
            keychain_clear,
            sidecar_start,
            sidecar_cancel,
            sidecar_wait,
            sidecar_progress,
            director_export_encounter,
            save_highlight_bounds,
            project_from_highlight,
            record_highlight_feedback,
            decide_highlight,
            director_export_assembly,
            sample_source_layout,
            cancel_director_render,
            list_library,
            prepare_playback,
            create_folder,
            rename_folder,
            move_folder,
            delete_folder,
            add_item_to_folder,
            remove_item_from_folder,
            rename_library_item,
            favorite_item,
            trash_item,
            restore_item,
            permanently_delete_item,
            relink_item,
            search_library,
            index_project_media,
            reveal_library_asset,
            host_resources,
            log_resource_decision
        ])
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed) {
                if let Some(state) = window.try_state::<AppState>() {
                    match service::shutdown_cancel_all_work(state.inner()) {
                        Ok(report) => {
                            log::log_line(
                                &state.log_path,
                                "info",
                                &format!(
                                    "window close shutdown cancel projects={} kills={} workers_alive={}",
                                    report.projects_settled,
                                    report.kills.len(),
                                    report.workers_alive_after
                                ),
                            );
                        }
                        Err(err) => {
                            log::log_line(
                                &state.log_path,
                                "error",
                                &format!("window close shutdown cancel failed: {err}"),
                            );
                        }
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Tippy Desktop")
        .run(|app_handle, event| {
            if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    let _ = service::shutdown_cancel_all_work(state.inner());
                }
            }
        });
}

#[cfg(test)]
mod hotkey_tests {
    #[test]
    fn the_global_shortcut_plugin_is_linked_and_is_not_registered_here() {
        let builder = tauri_plugin_global_shortcut::Builder::<tauri::Wry>::new();
        let _ = builder;
        assert_eq!(crate::resources::CAPTURE_ACCELERATOR, "CommandOrControl+Shift+F9");
    }
}

#[cfg(test)]
mod pick_video_regression_tests {
    #[test]
    fn pick_video_must_not_call_blocking_pick_file() {
        let src = include_str!("lib.rs");
        let start = src
            .find("async fn pick_video")
            .expect("pick_video command missing");
        let body = &src[start..];
        let end = body
            .find("async fn import_video")
            .expect("import_video should follow pick_video");
        let pick_video = &body[..end];
        assert!(
            !pick_video.contains(".blocking_pick_file"),
            "pick_video must not call .blocking_pick_file (UI-thread deadlock on Windows)"
        );
        assert!(
            pick_video.contains(".pick_file("),
            "pick_video must use the non-blocking pick_file callback API"
        );
        assert!(
            pick_video.contains("set_parent") && pick_video.contains("spawn_blocking"),
            "pick_video must set a parent window and wait off the UI thread"
        );
    }

    #[test]
    fn import_video_command_must_run_off_executor_via_spawn_blocking() {
        let src = include_str!("lib.rs");
        let start = src
            .find("async fn import_video")
            .expect("import_video command must be async");
        let body = &src[start..];
        let end = body
            .find("#[tauri::command]")
            .expect("next command after import_video");
        let import_video = &body[..end];
        assert!(
            import_video.contains("spawn_blocking"),
            "import_video must use spawn_blocking so host probes cannot hang the UI invoke path"
        );
    }

    #[test]
    fn watchdog_must_sync_persisted_pressure_not_only_last_band() {
        let src = include_str!("lib.rs");
        assert!(
            src.contains("watchdog_should_persist_pressure"),
            "watchdog must persist when on-disk pressure disagrees with live band"
        );
        let skip = src
            .find("watchdog_should_persist_pressure")
            .expect("helper call");
        let window = &src[skip.saturating_sub(80)..skip + 180];
        assert!(
            !window.contains("band == last_band && band != resources::PressureBand::Critical"),
            "stale persisted High must not be skipped just because last_band is Normal"
        );
    }

    #[test]
    fn host_resources_command_must_be_cached_only_no_blocking_join() {
        let src = include_str!("lib.rs");
        let start = src
            .find("fn host_resources")
            .expect("host_resources command missing");
        let body = &src[start..];
        let end = body.find("#[tauri::command]").unwrap_or(400);
        let host_resources = &body[..end.min(body.len())];
        assert!(
            !host_resources.contains("spawn_blocking"),
            "host_resources must not spawn_blocking on the IPC path"
        );
        assert!(
            !host_resources.contains("read_host_metrics"),
            "host_resources must not call read_host_metrics on the IPC/UI thread"
        );
        assert!(
            !host_resources.contains("block_on") && !host_resources.contains(".await"),
            "host_resources must not await/block_on on the IPC thread"
        );
        assert!(
            host_resources.contains("cached_host_metrics"),
            "host_resources must return the watchdog cache only"
        );
        assert!(
            src.contains("publish_host_metrics_cache"),
            "watchdog must publish_host_metrics_cache for IPC readers"
        );
    }

    #[test]
    fn t1_automation_opens_project_via_data_dir_file() {
        let src = include_str!("lib.rs");
        assert!(
            src.contains("t1-open-project.txt"),
            "T1 automation must watch t1-open-project.txt"
        );
        assert!(
            src.contains("tippy://t1/open-project"),
            "T1 automation must emit tippy://t1/open-project"
        );
        assert_eq!(
            super::t1_open_project_id_valid("proj_1800936f37dd4910ab890f53c1d3c303"),
            Some("proj_1800936f37dd4910ab890f53c1d3c303".into())
        );
        assert!(super::t1_open_project_id_valid("home").is_none());
    }

    #[test]
    fn kick_must_run_pending_when_intensive_blocked() {
        let src = include_str!("lib.rs");
        let start = src.find("fn kick(").expect("kick present");
        let body = &src[start..];
        let end = body.find("\nfn drain_gate").unwrap_or(body.len());
        let kick = &body[..end];
        assert!(
            kick.contains("run_pending"),
            "kick must drain pending jobs including media-only import"
        );
        let blocked = kick
            .find("intensive_blocked")
            .expect("kick should still consult intensive_blocked");
        assert!(
            !kick[blocked..].contains("return;"),
            "kick must not abort before run_pending when intensive work is blocked"
        );
    }

    #[test]
    fn window_close_and_exit_must_shutdown_cancel_all_work() {
        let src = include_str!("lib.rs");
        assert!(
            src.contains("on_window_event"),
            "window X / close must hook on_window_event"
        );
        assert!(
            src.contains("shutdown_cancel_all_work"),
            "close/quit must call shutdown_cancel_all_work"
        );
        assert!(
            src.contains("RunEvent::Exit") || src.contains("RunEvent::ExitRequested"),
            "File>Quit / process exit must run shutdown cancel"
        );
        assert!(
            src.contains("WindowEvent::CloseRequested") || src.contains("WindowEvent::Destroyed"),
            "CloseRequested/Destroyed must cancel in-flight work"
        );
        let service = include_str!("service.rs");
        assert!(
            service.contains("mark_scanner_job_user_cancelled"),
            "close/quit must mark intensive work user-cancelled so reopen is not crash recovery"
        );
        assert!(
            service.contains("reauthorize_canonical_session_if_unlocked"),
            "Resume Analysis must re-authorize a canonical session after Guard admits"
        );
    }

    #[test]
    fn startup_idle_commands_must_not_probe_host_metrics_inline() {
        // Commands polled at idle / startup must not call read_host_metrics.
        let src = include_str!("lib.rs");
        for name in [
            "fn host_resources",
            "fn log_resource_decision",
            "fn guard_get_snapshot",
            "fn list_workspace",
            "fn app_meta",
        ] {
            let start = src.find(name).unwrap_or_else(|| panic!("{name} missing"));
            let body = &src[start..];
            // Bound to this function only (next top-level fn / attribute).
            let end = body[1..]
                .find("\nfn ")
                .map(|i| i + 1)
                .or_else(|| body.find("\n#[tauri::command]"))
                .unwrap_or(500);
            let cmd = &body[..end.min(body.len()).min(600)];
            assert!(
                !cmd.contains("read_host_metrics"),
                "{name} must not call read_host_metrics on the IPC thread"
            );
            assert!(
                !cmd.contains("nvidia-smi") && !cmd.contains("powershell"),
                "{name} must not spawn nvidia-smi/powershell on the IPC thread"
            );
        }
    }
}
