use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::Duration;

struct Running {
    child: Child,
    scanner: Option<crate::scanner_library::ScannerJob>,
    output: JoinHandle<Vec<u8>>,
    progress: Arc<Mutex<Option<String>>>,
}

static JOBS: OnceLock<Mutex<HashMap<String, Running>>> = OnceLock::new();
static EXTERNAL_PIDS: OnceLock<Mutex<HashMap<u32, ()>>> = OnceLock::new();

fn jobs() -> &'static Mutex<HashMap<String, Running>> {
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn external_pids() -> &'static Mutex<HashMap<u32, ()>> {
    EXTERNAL_PIDS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Track FFmpeg (and similar) children that are not sidecar.js workers so Guard can kill them.
/// Returns Err when Job Object assign/verify fails — caller must not continue intensive work.
pub fn register_external_worker(pid: u32) -> Result<crate::job_containment::JobContainmentReport, String> {
    if pid == 0 {
        return Err("assign_failed:pid_zero".into());
    }
    let report = assign_to_kill_job(pid)?;
    crate::guard::record_containment_status(&report);
    if let Ok(mut map) = external_pids().lock() {
        map.insert(pid, ());
    }
    Ok(report)
}

/// Assign worker to Tippy kill-job, read back 8/10 GiB limits, verify membership.
/// Never silently ignores failures — caller must refuse / kill on Err.
pub fn assign_and_verify_worker_job(
    pid: u32,
) -> Result<crate::job_containment::JobContainmentReport, String> {
    #[cfg(windows)]
    {
        windows_assign_and_verify_worker_job(pid)
    }
    #[cfg(not(windows))]
    {
        let _ = pid;
        // Job Objects are Windows-only; non-Windows CI uses this explicit marker.
        let mut report = crate::job_containment::report_limits_ok(
            crate::job_containment::EXPECT_PROCESS_LIMIT_BYTES,
            crate::job_containment::EXPECT_JOB_LIMIT_BYTES,
        );
        report.state = "platform_no_job_object".into();
        report.in_job = false;
        report.note =
            "Job Object containment is Windows-only; non-Windows build skips JO".into();
        Ok(report)
    }
}

#[cfg(windows)]
fn windows_assign_and_verify_worker_job(
    pid: u32,
) -> Result<crate::job_containment::JobContainmentReport, String> {
    use crate::job_containment::{
        evaluate_job_limits, report_limits_ok, EXPECT_JOB_LIMIT_BYTES, EXPECT_PROCESS_LIMIT_BYTES,
    };
    use std::ptr;
    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(attr: *mut std::ffi::c_void, name: *const u16) -> *mut std::ffi::c_void;
        fn SetInformationJobObject(
            job: *mut std::ffi::c_void,
            info_class: u32,
            info: *mut std::ffi::c_void,
            length: u32,
        ) -> i32;
        fn QueryInformationJobObject(
            job: *mut std::ffi::c_void,
            info_class: u32,
            info: *mut std::ffi::c_void,
            length: u32,
            ret_len: *mut u32,
        ) -> i32;
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut std::ffi::c_void;
        fn AssignProcessToJobObject(
            job: *mut std::ffi::c_void,
            process: *mut std::ffi::c_void,
        ) -> i32;
        fn IsProcessInJob(
            process: *mut std::ffi::c_void,
            job: *mut std::ffi::c_void,
            result: *mut i32,
        ) -> i32;
        fn CloseHandle(handle: *mut std::ffi::c_void) -> i32;
    }
    const LIMIT_PROCESS_MEMORY: u32 = 0x100;
    const LIMIT_JOB_MEMORY: u32 = 0x200;
    const LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;
    // JOBOBJECT_BASIC_LIMIT_INFORMATION is 64 bytes on x64 (LimitFlags @ 16).
    // IO_COUNTERS is 48 bytes. Extended limit info is therefore 144 bytes.
    #[repr(C)]
    struct JobObjectExtendedLimitInformation {
        basic: [u8; 64],
        io_info: [u8; 48],
        max_process_memory: usize,
        max_job_memory: usize,
        peak_process_memory: usize,
        peak_job_memory: usize,
    }
    fn empty_job_info() -> JobObjectExtendedLimitInformation {
        JobObjectExtendedLimitInformation {
            basic: [0; 64],
            io_info: [0; 48],
            max_process_memory: 0,
            max_job_memory: 0,
            peak_process_memory: 0,
            peak_job_memory: 0,
        }
    }
    if pid == 0 {
        return Err("assign_failed:pid_zero".into());
    }
    debug_assert_eq!(
        std::mem::size_of::<JobObjectExtendedLimitInformation>(),
        144,
        "JO extended limit layout must match Windows x64"
    );
    static JOB: OnceLock<usize> = OnceLock::new();
    let job_ptr = *JOB.get_or_init(|| unsafe {
        let job = CreateJobObjectW(ptr::null_mut(), ptr::null());
        if job.is_null() {
            return 0;
        }
        let mut info = empty_job_info();
        info.max_process_memory = EXPECT_PROCESS_LIMIT_BYTES as usize;
        info.max_job_memory = EXPECT_JOB_LIMIT_BYTES as usize;
        let flags: u32 = LIMIT_PROCESS_MEMORY | LIMIT_JOB_MEMORY | LIMIT_KILL_ON_JOB_CLOSE;
        info.basic[16..20].copy_from_slice(&flags.to_le_bytes());
        let ok = SetInformationJobObject(
            job,
            9,
            &mut info as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
        );
        if ok == 0 {
            let _ = CloseHandle(job);
            return 0;
        }
        // Read back limits immediately after set — refuse silent misconfig.
        let mut verify = empty_job_info();
        let mut ret = 0u32;
        let qok = QueryInformationJobObject(
            job,
            9,
            &mut verify as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
            &mut ret,
        );
        if qok == 0 {
            let _ = CloseHandle(job);
            return 0;
        }
        let flag_bytes = &verify.basic[16..20];
        let got_flags = u32::from_le_bytes([flag_bytes[0], flag_bytes[1], flag_bytes[2], flag_bytes[3]]);
        let has_proc = (got_flags & LIMIT_PROCESS_MEMORY) != 0;
        let has_job = (got_flags & LIMIT_JOB_MEMORY) != 0;
        if evaluate_job_limits(
            verify.max_process_memory as u64,
            verify.max_job_memory as u64,
            has_proc,
            has_job,
        )
        .is_err()
        {
            let _ = CloseHandle(job);
            return 0;
        }
        job as usize
    });
    if job_ptr == 0 {
        return Err("limits_mismatch_or_job_create_failed".into());
    }
    unsafe {
        let process = OpenProcess(0x1F0FFF, 0, pid);
        if process.is_null() {
            return Err("assign_failed:open_process".into());
        }
        let assigned = AssignProcessToJobObject(job_ptr as *mut std::ffi::c_void, process);
        if assigned == 0 {
            let _ = CloseHandle(process);
            return Err("assign_failed:AssignProcessToJobObject".into());
        }
        let mut in_job: i32 = 0;
        let ok = IsProcessInJob(process, job_ptr as *mut std::ffi::c_void, &mut in_job);
        let _ = CloseHandle(process);
        if ok == 0 || in_job == 0 {
            return Err("containment_unverified:IsProcessInJob".into());
        }
        // Re-query job limits after assign.
        let mut verify = empty_job_info();
        let mut ret = 0u32;
        let qok = QueryInformationJobObject(
            job_ptr as *mut std::ffi::c_void,
            9,
            &mut verify as *mut _ as *mut std::ffi::c_void,
            std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
            &mut ret,
        );
        if qok == 0 {
            return Err("query_failed:QueryInformationJobObject".into());
        }
        let flag_bytes = &verify.basic[16..20];
        let got_flags = u32::from_le_bytes([flag_bytes[0], flag_bytes[1], flag_bytes[2], flag_bytes[3]]);
        evaluate_job_limits(
            verify.max_process_memory as u64,
            verify.max_job_memory as u64,
            (got_flags & LIMIT_PROCESS_MEMORY) != 0,
            (got_flags & LIMIT_JOB_MEMORY) != 0,
        )
        .map_err(|e| format!("limits_mismatch:{e}"))?;
        Ok(report_limits_ok(
            verify.max_process_memory as u64,
            verify.max_job_memory as u64,
        ))
    }
}

fn assign_to_kill_job(pid: u32) -> Result<crate::job_containment::JobContainmentReport, String> {
    assign_and_verify_worker_job(pid)
}

#[cfg(windows)]
fn resume_suspended_process(pid: u32) -> Result<(), String> {
    use std::ptr;
    #[link(name = "ntdll")]
    extern "system" {
        fn NtResumeProcess(process: *mut std::ffi::c_void) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut std::ffi::c_void;
        fn CloseHandle(handle: *mut std::ffi::c_void) -> i32;
    }
    unsafe {
        let process = OpenProcess(0x1F0FFF, 0, pid);
        if process.is_null() {
            return Err("open_process_for_resume".into());
        }
        let status = NtResumeProcess(process);
        let _ = CloseHandle(process);
        if status < 0 {
            return Err(format!("NtResumeProcess_ntstatus=0x{:08X}", status as u32));
        }
        let _ = ptr::null::<()>();
        Ok(())
    }
}

pub fn unregister_external_worker(pid: u32) {
    if let Ok(mut map) = external_pids().lock() {
        map.remove(&pid);
    }
}

fn terminate_pid_tree(pid: u32) {
    if pid == 0 {
        return;
    }
    #[cfg(windows)]
    if let Ok(root) = std::env::var("SystemRoot") {
        let taskkill = std::path::Path::new(&root).join("System32").join("taskkill.exe");
        let mut kill_cmd = Command::new(taskkill);
        kill_cmd
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        crate::win_cmd::apply_create_no_window(&mut kill_cmd);
        let _ = kill_cmd.status();
    }
    #[cfg(unix)]
    {
        let _ = Command::new("kill")
            .args(["-KILL", "--", &format!("-{pid}")])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

static EXPLICIT_CANONICAL_RESUME: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

pub fn mark_explicit_canonical_resume() {
    EXPLICIT_CANONICAL_RESUME.store(true, std::sync::atomic::Ordering::SeqCst);
}

pub fn take_explicit_canonical_resume() -> bool {
    EXPLICIT_CANONICAL_RESUME.swap(false, std::sync::atomic::Ordering::SeqCst)
}

#[cfg(test)]
pub(crate) fn kill_test_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|err| err.into_inner())
}

pub fn start(program: &str, args: &[String]) -> Result<String, String> {
    start_checked(program, args, None, false)
}

/// User-clicked Resume Analysis. Engine crash markers still require this
/// explicit authorization; first Find AI must not set it.
pub fn start_explicit_resume(program: &str, args: &[String]) -> Result<String, String> {
    start_checked(program, args, None, true)
}

pub(crate) fn start_recovery(args: &[String], job_id: &str) -> Result<String, String> {
    if !crate::guard::is_canonical_session_authorized() || args.get(2).map(String::as_str) != Some("job") {
        return Err("Unauthorized recovery".into());
    }
    start_checked("node", args, Some(job_id), true)
}

fn start_checked(
    program: &str,
    args: &[String],
    recovery: Option<&str>,
    manual_resume: bool,
) -> Result<String, String> {
    validate(program, args)?;
    let scanner = if args.get(2).map(String::as_str) == Some("job") {
        let options = parse_job_options(&args[3..])?;
        Some(crate::scanner_library::ScannerJob {
            source: options.file.into(),
            root: options.out.into(),
            owner: options.owner,
            audio_track: options.audio_track,
        })
    } else {
        None
    };
    // Every scanner sidecar spawn is Guard-admitted (job/scan/edit are intensive;
    // authorize/review/label stay lightweight but still refused under emergency/critical).
    let admit_kind = sidecar_admit_kind(args.get(2).map(String::as_str));
    crate::guard::admit_media_spawn(admit_kind).map_err(|err| format!("guard_refused:{err}"))?;
    let mut command = Command::new(program);
    if let Some(id) = recovery {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let runner = exe.with_file_name("recover-longform.mjs");
        let code = std::fs::read(&runner).map_err(|e| e.to_string())?;
        if code.as_slice() != include_bytes!("../../scripts/windows/recover-longform.mjs") {
            return Err("Recovery module does not match this build".into());
        }
        command.arg(&args[0]).arg(runner).arg(id).args(&args[1..]);
    } else {
        command.args(args);
    }
    command
        .env("HF_HUB_OFFLINE", "1")
        .env("TRANSFORMERS_OFFLINE", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if manual_resume {
        command.env("TIPPY_MANUAL_INTENSIVE_RESUME", "1");
    } else {
        command.env_remove("TIPPY_MANUAL_INTENSIVE_RESUME");
    }
    // Windows: hidden + suspended so containment is verified before the worker runs.
    crate::win_cmd::apply_create_no_window_suspended(&mut command);
    let mut child = command.spawn().map_err(|_| "sidecar_failed".to_string())?;
    let pid = child.id();
    match register_external_worker(pid) {
        Ok(_report) => {
            #[cfg(windows)]
            if let Err(err) = resume_suspended_process(pid) {
                terminate_tree(&mut child);
                crate::guard::record_containment_failure(&err);
                return Err(format!("guard_refused:containment_resume:{err}"));
            }
        }
        Err(err) => {
            terminate_tree(&mut child);
            crate::guard::record_containment_failure(&err);
            return Err(format!("guard_refused:containment:{err}"));
        }
    }
    let mut stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    let progress = Arc::new(Mutex::new(None));
    let update = Arc::clone(&progress);
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if let Some(event) = crate::longform_progress::parse_longform_progress_line(&line) {
                let vis = crate::longform_progress::visibility_from_longform_event(&event);
                if let Ok(mut current) = update.lock() {
                    *current = vis.stage.clone().or_else(|| Some(line.chars().take(500).collect()));
                }
                crate::guard::update_processing_visibility(
                    vis.provider,
                    vis.stage,
                    vis.windows_completed,
                    vis.windows_total,
                    vis.checkpoint,
                    None,
                );
                continue;
            }
            if let Some(stage) = line.strip_prefix("progress ") {
                let trimmed: String = stage.chars().take(500).collect();
                if let Ok(mut current) = update.lock() {
                    *current = Some(trimmed.clone());
                }
                let provider = if trimmed.to_ascii_lowercase().contains("whisper")
                    || trimmed.to_ascii_lowercase().contains("speech")
                {
                    Some("fasterWhisper".into())
                } else if trimmed.to_ascii_lowercase().contains("ocr") {
                    Some("rapidOcr".into())
                } else if trimmed.to_ascii_lowercase().contains("siglip") {
                    Some("siglip".into())
                } else if trimmed.to_ascii_lowercase().contains("yunet")
                    || trimmed.to_ascii_lowercase().contains("face")
                {
                    Some("yunet".into())
                } else if trimmed.to_ascii_lowercase().contains("qwen") {
                    Some("qwen".into())
                } else {
                    None
                };
                crate::guard::update_processing_visibility(
                    provider,
                    Some(trimmed),
                    None,
                    None,
                    None,
                    None,
                );
            }
        }
    });
    let output = thread::spawn(move || {
        let mut captured = Vec::new();
        let mut buffer = [0; 8192];
        while let Ok(count) = stdout.read(&mut buffer) {
            if count == 0 { break; }
            let remaining = 65_536usize.saturating_sub(captured.len());
            captured.extend_from_slice(&buffer[..remaining.min(count)]);
        }
        captured
    });
    let id = uuid::Uuid::new_v4().simple().to_string();
    jobs().lock().map_err(|_| "sidecar_busy".to_string())?
        .insert(id.clone(), Running { child, scanner, output, progress });
    Ok(id)
}

/// Resolve scanner-work (--out) and nested jobs/<hash>/ folders that may hold
/// intensive markers / longform checkpoints. Must match engine
/// `resolveIntensiveArtifactDirs` (DF-86e).
pub fn resolve_intensive_artifact_dirs(out_dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut dirs = vec![out_dir.to_path_buf()];
    let jobs = out_dir.join("jobs");
    let Ok(entries) = std::fs::read_dir(&jobs) else {
        return dirs;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let looks_like_job = path.join("intensive-work.marker.json").is_file()
            || path.join("source-identity.json").is_file()
            || path.join("analysis-cache").is_dir()
            || path.join("job.json").is_file();
        if looks_like_job {
            dirs.push(path);
        }
    }
    dirs
}

fn patch_intensive_marker_user_cancelled(job_dir: &std::path::Path, now: &str) {
    let marker_path = job_dir.join("intensive-work.marker.json");
    let prior = std::fs::read_to_string(&marker_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok());
    let pid = prior
        .as_ref()
        .and_then(|value| value.get("pid"))
        .and_then(|value| value.as_u64())
        .unwrap_or(0);
    let started_at = prior
        .as_ref()
        .and_then(|value| value.get("startedAt"))
        .and_then(|value| value.as_str())
        .map(str::to_string)
        .unwrap_or_else(|| now.to_string());
    let kind = prior
        .as_ref()
        .and_then(|value| value.get("kind"))
        .and_then(|value| value.as_str())
        .unwrap_or("analysis")
        .to_string();
    let job_id = prior
        .as_ref()
        .and_then(|value| value.get("jobId"))
        .and_then(|value| value.as_str())
        .map(str::to_string);
    let mut marker = serde_json::json!({
        "schema": "tippy.intensive-marker.v1",
        "pid": pid,
        "startedAt": started_at,
        "kind": kind,
        "cleanExit": false,
        "exitReason": "user-cancelled",
    });
    if let Some(id) = job_id {
        marker["jobId"] = serde_json::Value::String(id);
    }
    let _ = crate::atomic::write_json(&marker_path, &marker);
}

/// Replace one JSON string field in the original document bytes.
/// Cancel must not round-trip identity through serde_json::Value (BTreeMap alphabetizes keys).
fn replace_json_quoted_field(raw: &str, key: &str, new_value: &str) -> Option<String> {
    let key_token = format!("\"{key}\"");
    let mut search_from = 0usize;
    while let Some(rel) = raw[search_from..].find(&key_token) {
        let key_at = search_from + rel;
        let mut idx = key_at + key_token.len();
        let bytes = raw.as_bytes();
        while idx < bytes.len() && bytes[idx].is_ascii_whitespace() {
            idx += 1;
        }
        if idx >= bytes.len() || bytes[idx] != b':' {
            search_from = key_at + 1;
            continue;
        }
        idx += 1;
        while idx < bytes.len() && bytes[idx].is_ascii_whitespace() {
            idx += 1;
        }
        if idx >= bytes.len() || bytes[idx] != b'"' {
            search_from = key_at + 1;
            continue;
        }
        let value_start = idx;
        idx += 1;
        while idx < bytes.len() {
            if bytes[idx] == b'\\' {
                idx = idx.saturating_add(2);
                continue;
            }
            if bytes[idx] == b'"' {
                let value_end = idx + 1;
                let encoded = serde_json::to_string(new_value).ok()?;
                let mut out = String::with_capacity(raw.len() + encoded.len());
                out.push_str(&raw[..value_start]);
                out.push_str(&encoded);
                out.push_str(&raw[value_end..]);
                return Some(out);
            }
            idx += 1;
        }
        return None;
    }
    None
}

fn patch_checkpoint_cancelled_preserving_identity(raw: &str, now: &str) -> Option<String> {
    let parsed = serde_json::from_str::<serde_json::Value>(raw).ok()?;
    let status = parsed
        .get("status")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    if status == "completed" || status == "cancelled" {
        return None;
    }
    let with_status = replace_json_quoted_field(raw, "status", "cancelled")?;
    if with_status.contains("\"updatedAt\"") {
        replace_json_quoted_field(&with_status, "updatedAt", now)
    } else {
        Some(with_status)
    }
}

fn patch_longform_checkpoints_cancelled(job_dir: &std::path::Path, now: &str) {
    let cache_root = job_dir.join("analysis-cache");
    let Ok(entries) = std::fs::read_dir(&cache_root) else {
        return;
    };
    for entry in entries.flatten() {
        let checkpoint = entry.path().join("longform-checkpoint.json");
        if !checkpoint.is_file() {
            continue;
        }
        let Ok(raw) = std::fs::read_to_string(&checkpoint) else {
            continue;
        };
        let Some(patched) = patch_checkpoint_cancelled_preserving_identity(&raw, now) else {
            continue;
        };
        let _ = crate::atomic::atomic_write(&checkpoint, patched.as_bytes());
    }
}

/// Windows can end the worker before its abort handler updates the stage summary.
/// Only reconcile the running window stage and never infer progress across cache keys.
fn settle_cancelled_stage(dir: &std::path::Path, now: &str) {
    let path = dir.join("longform-stage.json");
    let Some(mut stage) = std::fs::read(&path).ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
    else { return };
    if stage["stage"] != "windows" || stage["status"] != "running" {
        return;
    }
    let checkpoints: Vec<_> = std::fs::read_dir(dir.join("analysis-cache"))
        .into_iter().flatten().flatten()
        .filter_map(|entry| {
            let bytes = std::fs::read(entry.path().join("longform-checkpoint.json")).ok()?;
            let cp = serde_json::from_slice::<serde_json::Value>(&bytes).ok()?;
            if cp["status"] != "cancelled" || cp["cacheKey"].as_str().is_none()
                || (!stage["cacheKey"].is_null() && stage["cacheKey"] != cp["cacheKey"]) {
                return None;
            }
            Some(cp)
        }).collect();
    if let [cp] = checkpoints.as_slice() {
        if let Some(index) = cp["lastCompletedIndex"].as_i64() {
            stage["lastCompletedIndex"] = index.into();
            stage["cacheKey"] = cp["cacheKey"].clone();
        }
    }
    stage["status"] = "cancelled".into();
    stage["updatedAt"] = now.into();
    let _ = crate::atomic::write_json(&path, &stage);
}

/// Mark intentional cancel on every intensive artifact dir before hard-kill.
/// Distinguishes user cancel from a dead-process crash marker (DF-86d/e).
/// Patches scanner-work/ and nested jobs/<hash>/ so engine admission sees exitReason.
pub fn mark_scanner_job_user_cancelled(out_dir: &std::path::Path) {
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    for dir in resolve_intensive_artifact_dirs(out_dir) {
        patch_intensive_marker_user_cancelled(&dir, &now);
        patch_longform_checkpoints_cancelled(&dir, &now);
        settle_cancelled_stage(&dir, &now);
    }
}

pub fn cancel(id: &str) -> Result<(), String> {
    let mut map = jobs().lock().map_err(|_| "sidecar_busy".to_string())?;
    let mut running = map.remove(id).ok_or_else(|| "sidecar_missing".to_string())?;
    drop(map);
    if let Some(scanner) = running.scanner.as_ref() {
        mark_scanner_job_user_cancelled(&scanner.root);
    }
    terminate_tree(&mut running.child);
    Ok(())
}

pub(crate) fn terminate_tree(child: &mut Child) {
    let pid = child.id();
    terminate_pid_tree(pid);
    let _ = child.kill();
    let _ = child.wait();
}

#[derive(Debug, Clone, serde::Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProcessKillResult {
    pub pid: u32,
    pub requested: bool,
    pub verified_dead: bool,
}

fn process_is_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(windows)]
    {
        let mut list_cmd = Command::new("tasklist");
        list_cmd.args(["/FI", &format!("PID eq {pid}"), "/NH"]);
        crate::win_cmd::apply_create_no_window(&mut list_cmd);
        match list_cmd.output() {
            Ok(output) => String::from_utf8_lossy(&output.stdout).contains(&pid.to_string()),
            Err(_) => false,
        }
    }
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        std::path::Path::new(&format!("/proc/{pid}")).exists()
    }
    #[cfg(all(unix, not(any(target_os = "linux", target_os = "android"))))]
    {
        // macOS/BSD have no /proc; kill -0 probes existence without signaling.
        Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }
}

/// Harmless long-lived child for Guard emergency-stop tests (no media/models).
/// Caller must gate on TIPPY_GUARD_SIMULATE.
pub fn spawn_harmless_dummy() -> Result<(String, u32), String> {
    #[cfg(windows)]
    let child = {
        let mut dummy = Command::new("cmd");
        dummy
            .args(["/C", "ping", "-n", "180", "127.0.0.1", ">NUL"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        crate::win_cmd::apply_create_no_window(&mut dummy);
        dummy
            .spawn()
            .map_err(|err| format!("dummy_spawn_failed:{err}"))?
    };
    #[cfg(not(windows))]
    let child = Command::new("sleep")
        .arg("180")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| format!("dummy_spawn_failed:{err}"))?;
    let pid = child.id();
    let output = thread::spawn(|| Vec::new());
    let progress = Arc::new(Mutex::new(None));
    let id = format!("dummy-{}", uuid::Uuid::new_v4().simple());
    jobs()
        .lock()
        .map_err(|_| "sidecar_busy".to_string())?
        .insert(
            id.clone(),
            Running {
                child,
                scanner: None,
                output,
                progress,
            },
        );
    Ok((id, pid))
}

/// Emergency stop all sidecar workers and registered FFmpeg trees; returns verified kill results.
pub fn emergency_stop_all() -> Vec<ProcessKillResult> {
    let mut results = Vec::new();
    if let Ok(mut map) = jobs().lock() {
        let ids: Vec<String> = map.keys().cloned().collect();
        for id in ids {
            if let Some(mut running) = map.remove(&id) {
                let pid = running.child.id();
                terminate_tree(&mut running.child);
                results.push(ProcessKillResult {
                    pid,
                    requested: true,
                    verified_dead: !process_is_alive(pid),
                });
            }
        }
    }
    if let Ok(mut externals) = external_pids().lock() {
        let pids: Vec<u32> = externals.keys().copied().collect();
        for pid in pids {
            terminate_pid_tree(pid);
            externals.remove(&pid);
            results.push(ProcessKillResult {
                pid,
                requested: true,
                verified_dead: !process_is_alive(pid),
            });
        }
    }
    results
}

/// True when at least one sidecar child process is still alive.
pub fn any_worker_alive() -> bool {
    let Ok(mut map) = jobs().lock() else {
        return false;
    };
    map.values_mut().any(|running| {
        match running.child.try_wait() {
            Ok(None) => true,
            Ok(Some(_)) => false,
            Err(_) => process_is_alive(running.child.id()),
        }
    })
}

pub fn scanner_job(id: &str) -> Option<crate::scanner_library::ScannerJob> {
    jobs().lock().ok()?.get(id)?.scanner.clone()
}

pub fn progress(id: &str) -> Option<String> {
    let map = jobs().lock().ok()?;
    let running = map.get(id)?;
    let current = running.progress.lock().ok()?;
    current.clone()
}

pub fn wait(id: &str) -> Result<String, String> {
    loop {
        let mut map = jobs().lock().map_err(|_| "sidecar_busy".to_string())?;
        let running = map.get_mut(id).ok_or_else(|| "sidecar_missing".to_string())?;
        if let Some(status) = running.child.try_wait().map_err(|_| "sidecar_failed".to_string())? {
            let running = map.remove(id).ok_or_else(|| "sidecar_missing".to_string())?;
            drop(map);
            let output = running.output.join().map_err(|_| "sidecar_failed".to_string())?;
            return if status.success() || (running.scanner.is_some() && status.code() == Some(2) && !output.is_empty()) { Ok(String::from_utf8_lossy(&output).into_owned()) }
                else { Err(format!("sidecar_exit:{}", status.code().unwrap_or(-1))) };
        }
        drop(map);
        thread::sleep(Duration::from_millis(100));
    }
}

pub fn sidecar_admit_kind(command: Option<&str>) -> &'static str {
    match command {
        Some("job") | Some("scan") | Some("edit") => "sidecar_job",
        Some("authorize") | Some("review") | Some("label") => "sidecar_meta",
        _ => "sidecar_job",
    }
}

fn validate(program: &str, args: &[String]) -> Result<(), String> {
    if !is_node(program) {
        return Err("bad_node".to_string());
    }
    if args.len() < 3 || args[0] != "--experimental-strip-types" || !is_scanner_cli(&args[1]) {
        return Err("bad_cli".to_string());
    }
    let command = args[2].as_str();
    if !matches!(command, "authorize" | "scan" | "review" | "edit" | "label" | "job") {
        return Err("bad_command".to_string());
    }
    if command == "job" {
        parse_job_options(&args[3..])?;
    }
    for arg in args {
        let lower = arg.to_ascii_lowercase();
        if lower.contains("://") || lower.contains("twitch.tv") || arg.chars().any(|ch| matches!(ch, '\n' | '\r') || (command != "job" && matches!(ch, ';' | '|' | '&'))) {
            return Err("remote_refused".to_string());
        }
    }
    Ok(())
}

fn is_node(program: &str) -> bool {
    if program == "node" {
        return true;
    }
    let absolute = program.starts_with('/') || (program.len() > 2 && program.as_bytes()[1] == b':');
    absolute && (program.ends_with("/node") || program.ends_with("\\node.exe") || program.ends_with("/node.exe"))
}

/// Optional override for the `streamerstipReact` checkout path (VOD scanner lives there).
pub fn streamerstip_react_root_from_env() -> Option<String> {
    std::env::var("TIPPY_STREAMERSTIP_REACT_ROOT")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn is_scanner_cli(path: &str) -> bool {
    let absolute = path.starts_with('/') || (path.len() > 2 && path.as_bytes()[1] == b':');
    absolute && path.replace('\\', "/").ends_with("services/tippy-vod-scanner/src/cli.ts")
}

struct JobOptions {
    file: String,
    out: String,
    owner: String,
    audio_track: u32,
}

fn parse_job_options(options: &[String]) -> Result<JobOptions, String> {
    let mut file = None;
    let mut out = None;
    let mut owner = None;
    let mut desktop_local = false;
    let mut consent = None;
    let mut audio_track = None;
    let mut lightweight = false;
    let mut content_profile = None;
    let mut claude_mock = false;
    let mut index = 0;
    while index < options.len() {
        let key = options[index].as_str();
        let value = options.get(index + 1).ok_or_else(|| "bad_desktop_job".to_string())?;
        match key {
            "--file" => file = Some(value.clone()),
            "--out" => out = Some(value.clone()),
            "--owner" => owner = Some(value.clone()),
            "--desktop-local" => {
                if value != "true" {
                    return Err("bad_desktop_job".to_string());
                }
                desktop_local = true;
            }
            "--consent" => consent = Some(value.clone()),
            "--audio-track" => {
                audio_track = Some(value.parse::<u32>().map_err(|_| "bad_desktop_job".to_string())?);
            }
            "--lightweight" => {
                if value != "true" {
                    return Err("bad_desktop_job".to_string());
                }
                lightweight = true;
            }
            "--content-profile" => {
                let profile = value.trim();
                if profile.is_empty() || profile.chars().any(|ch| !(ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')) {
                    return Err("bad_desktop_job".to_string());
                }
                content_profile = Some(profile.to_string());
            }
            "--claude-mock" => {
                if value != "true" {
                    return Err("bad_desktop_job".to_string());
                }
                claude_mock = true;
            }
            // Forwarded to scanner CLI (YuNet / motion). Must be allowlisted here or
            // canonical job_argv(--face yunet) fails as bad_desktop_job before spawn.
            "--face" => {
                let mode = value.trim();
                if mode != "yunet" && mode != "motion" {
                    return Err("bad_desktop_job".to_string());
                }
            }
            "--fresh-analysis" => {
                if value != "true" {
                    return Err("bad_desktop_job".to_string());
                }
            }
            _ => return Err("bad_desktop_job".to_string()),
        }
        index += 2;
    }
    let _ = claude_mock;
    let file = file.ok_or_else(|| "bad_desktop_job".to_string())?;
    let out = out.ok_or_else(|| "bad_desktop_job".to_string())?;
    let owner = owner.ok_or_else(|| "bad_desktop_job".to_string())?;
    let audio_track = audio_track.ok_or_else(|| "bad_desktop_job".to_string())?;
    if !desktop_local
        || consent.as_deref() != Some("creator_authorized_local_file")
        || owner.trim().is_empty()
        || !std::path::Path::new(&file).is_absolute()
        || !std::path::Path::new(&out).is_absolute()
        || (lightweight && content_profile.is_some())
    {
        return Err("bad_desktop_job".to_string());
    }
    Ok(JobOptions {
        file,
        out,
        owner,
        audio_track,
    })
}

#[cfg(test)]
mod tests {
    use super::{parse_job_options, validate};

    #[test]
    fn refuses_a_shell_a_relative_cli_and_a_remote_argument() {
        let cli = "C:/src/streamerstipReact/services/tippy-vod-scanner/src/cli.ts".to_string();
        let ok_args = vec!["--experimental-strip-types".to_string(), cli.clone(), "scan".to_string()];
        assert_eq!(validate("cmd.exe", &ok_args).unwrap_err(), "bad_node");
        let relative = vec![
            "--experimental-strip-types".to_string(),
            "services/tippy-vod-scanner/src/cli.ts".to_string(),
            "scan".to_string(),
        ];
        assert_eq!(validate("node", &relative).unwrap_err(), "bad_cli");
        let mut remote = ok_args.clone();
        remote.push("https://twitch.tv/example".to_string());
        assert_eq!(validate("node", &remote).unwrap_err(), "remote_refused");
    }

    #[test]
    fn harmless_dummy_is_terminated_by_emergency_stop_all() {
        let _guard = super::kill_test_lock();
        let _ = super::emergency_stop_all();
        let (id, pid) = super::spawn_harmless_dummy().expect("dummy");
        assert!(
            super::process_is_alive(pid),
            "dummy should start alive pid={pid}"
        );
        assert!(
            super::any_worker_alive(),
            "dummy should register in the sidecar job map before kill pid={pid}"
        );
        let kills = super::emergency_stop_all();
        assert!(
            kills.iter().any(|kill| kill.pid == pid && kill.verified_dead),
            "expected verified kill for {id} pid={pid}, got {kills:?}"
        );
        for _ in 0..20 {
            if !super::any_worker_alive() && !super::process_is_alive(pid) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        assert!(!super::any_worker_alive());
        assert!(!super::process_is_alive(pid));
    }

    #[test]
    fn shutdown_path_kills_spawned_job_with_no_leftover_workers() {
        // M1: close/quit uses the same kill path as Guard emergency_stop_all.
        let _guard = super::kill_test_lock();
        let _ = super::emergency_stop_all();
        let (_id, pid) = super::spawn_harmless_dummy().expect("dummy");
        assert!(super::process_is_alive(pid));
        let kills = super::emergency_stop_all();
        assert!(
            kills.iter().any(|k| k.pid == pid && k.verified_dead),
            "shutdown must verify child dead, got {kills:?}"
        );
        for _ in 0..20 {
            if !super::any_worker_alive() && !super::process_is_alive(pid) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        assert!(
            !super::any_worker_alive(),
            "no leftover ffmpeg/worker after shutdown kill"
        );
        assert!(!super::process_is_alive(pid));
    }

    #[test]
    fn accepts_node_and_the_scanner_commands_without_spawning() {
        let args = vec![
            "--experimental-strip-types".to_string(),
            "/opt/streamerstipReact/services/tippy-vod-scanner/src/cli.ts".to_string(),
            "edit".to_string(),
        ];
        assert!(validate("node", &args).is_ok());
        assert!(validate("/usr/local/bin/node", &args).is_ok());
        assert!(validate("C:/Program Files/nodejs/node.exe", &args).is_ok());
    }

    #[test]
    fn accepts_desktop_job_with_content_profile() {
        let (cli, file, out) = if cfg!(windows) {
            (
                "E:/tippy-vod-codex-integration/services/tippy-vod-scanner/src/cli.ts",
                "E:/media/clip.mp4",
                "E:/jobs/out",
            )
        } else {
            (
                "/opt/streamerstipReact/services/tippy-vod-scanner/src/cli.ts",
                "/tmp/media/clip.mp4",
                "/tmp/jobs/out",
            )
        };
        let args = vec![
            "--experimental-strip-types".into(),
            cli.into(),
            "job".into(),
            "--file".into(),
            file.into(),
            "--out".into(),
            out.into(),
            "--owner".into(),
            "owner_1".into(),
            "--desktop-local".into(),
            "true".into(),
            "--consent".into(),
            "creator_authorized_local_file".into(),
            "--audio-track".into(),
            "0".into(),
            "--content-profile".into(),
            "reaction".into(),
            "--claude-mock".into(),
            "true".into(),
        ];
        assert!(validate("node", &args).is_ok());
        let parsed = parse_job_options(&args[3..]).unwrap();
        assert_eq!(parsed.audio_track, 0);
        assert_eq!(parsed.owner, "owner_1");
    }

    #[test]
    fn accepts_desktop_job_with_face_yunet_matching_job_argv() {
        let (cli, file, out) = if cfg!(windows) {
            (
                "E:/tippy-vod-guard/services/tippy-vod-scanner/src/cli.ts",
                "E:/media/clip.mp4",
                "E:/jobs/out",
            )
        } else {
            (
                "/opt/streamerstipReact/services/tippy-vod-scanner/src/cli.ts",
                "/tmp/media/clip.mp4",
                "/tmp/jobs/out",
            )
        };
        let args = vec![
            "--experimental-strip-types".into(),
            cli.into(),
            "job".into(),
            "--file".into(),
            file.into(),
            "--out".into(),
            out.into(),
            "--owner".into(),
            "owner_1".into(),
            "--desktop-local".into(),
            "true".into(),
            "--consent".into(),
            "creator_authorized_local_file".into(),
            "--audio-track".into(),
            "0".into(),
            "--face".into(),
            "yunet".into(),
        ];
        assert!(validate("node", &args).is_ok());
        assert!(parse_job_options(&args[3..]).is_ok());
    }

    #[test]
    fn accepts_desktop_job_with_explicit_fresh_analysis() {
        let (cli, file, out) = if cfg!(windows) {
            (
                "E:/tippy-vod-guard/services/tippy-vod-scanner/src/cli.ts",
                "E:/media/clip.mp4",
                "E:/jobs/out",
            )
        } else {
            (
                "/opt/streamerstipReact/services/tippy-vod-scanner/src/cli.ts",
                "/tmp/media/clip.mp4",
                "/tmp/jobs/out",
            )
        };
        let args = vec![
            "--experimental-strip-types".into(),
            cli.into(),
            "job".into(),
            "--file".into(),
            file.into(),
            "--out".into(),
            out.into(),
            "--owner".into(),
            "owner_1".into(),
            "--desktop-local".into(),
            "true".into(),
            "--consent".into(),
            "creator_authorized_local_file".into(),
            "--audio-track".into(),
            "0".into(),
            "--face".into(),
            "yunet".into(),
            "--fresh-analysis".into(),
            "true".into(),
        ];
        assert!(validate("node", &args).is_ok());
        assert!(parse_job_options(&args[3..]).is_ok());
    }

    #[test]
    fn rejects_desktop_job_with_unknown_face_mode() {
        let (cli, file, out) = if cfg!(windows) {
            (
                "E:/tippy-vod-guard/services/tippy-vod-scanner/src/cli.ts",
                "E:/media/clip.mp4",
                "E:/jobs/out",
            )
        } else {
            (
                "/opt/streamerstipReact/services/tippy-vod-scanner/src/cli.ts",
                "/tmp/media/clip.mp4",
                "/tmp/jobs/out",
            )
        };
        let args = vec![
            "--experimental-strip-types".into(),
            cli.into(),
            "job".into(),
            "--file".into(),
            file.into(),
            "--out".into(),
            out.into(),
            "--owner".into(),
            "owner_1".into(),
            "--desktop-local".into(),
            "true".into(),
            "--consent".into(),
            "creator_authorized_local_file".into(),
            "--audio-track".into(),
            "0".into(),
            "--face".into(),
            "unknown_detector".into(),
        ];
        assert_eq!(validate("node", &args).unwrap_err(), "bad_desktop_job");
    }

    #[test]
    fn every_scanner_command_maps_to_a_guard_admit_kind() {
        assert_eq!(super::sidecar_admit_kind(Some("job")), "sidecar_job");
        assert_eq!(super::sidecar_admit_kind(Some("scan")), "sidecar_job");
        assert_eq!(super::sidecar_admit_kind(Some("edit")), "sidecar_job");
        assert_eq!(super::sidecar_admit_kind(Some("authorize")), "sidecar_meta");
        assert_eq!(super::sidecar_admit_kind(Some("review")), "sidecar_meta");
        assert_eq!(super::sidecar_admit_kind(Some("label")), "sidecar_meta");
        assert_eq!(super::sidecar_admit_kind(None), "sidecar_job");
    }

    #[test]
    fn cancel_reconciles_progress_without_overwriting_completed_stage() {
        let dir = std::env::temp_dir().join(format!("tippy-stage-{}", uuid::Uuid::new_v4()));
        let cache = dir.join("analysis-cache").join("key");
        std::fs::create_dir_all(&cache).unwrap();
        let stage = dir.join("longform-stage.json");
        crate::atomic::write_json(&stage, &serde_json::json!({
            "stage":"windows", "status":"running", "lastCompletedIndex":-1, "windowCount":42
        })).unwrap();
        crate::atomic::write_json(&cache.join("longform-checkpoint.json"), &serde_json::json!({
            "status":"running", "cacheKey":"key", "lastCompletedIndex":1
        })).unwrap();
        super::mark_scanner_job_user_cancelled(&dir);
        let value: serde_json::Value = serde_json::from_slice(&std::fs::read(&stage).unwrap()).unwrap();
        assert_eq!(value["status"], "cancelled");
        assert_eq!(value["lastCompletedIndex"], 1);
        assert_eq!(value["windowCount"], 42);
        let done = serde_json::json!({"stage":"done","status":"completed"});
        crate::atomic::write_json(&stage, &done).unwrap();
        super::mark_scanner_job_user_cancelled(&dir);
        assert_eq!(serde_json::from_slice::<serde_json::Value>(&std::fs::read(stage).unwrap()).unwrap(), done);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn mark_scanner_job_user_cancelled_patches_marker_and_checkpoint() {
        let root = std::env::temp_dir().join(format!(
            "tippy-df86d-cancel-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis()
        ));
        let cache = root.join("analysis-cache").join("key");
        std::fs::create_dir_all(&cache).unwrap();
        crate::atomic::write_json(
            &root.join("intensive-work.marker.json"),
            &serde_json::json!({
                "schema": "tippy.intensive-marker.v1",
                "pid": 424242,
                "startedAt": "2026-12-13T06:45:00.000Z",
                "kind": "analysis",
                "cleanExit": false
            }),
        )
        .unwrap();
        crate::atomic::write_json(
            &cache.join("longform-checkpoint.json"),
            &serde_json::json!({
                "version": "tippy.longform-checkpoint.v1",
                "status": "running",
                "lastCompletedIndex": 0,
                "completed": [{ "index": 0 }]
            }),
        )
        .unwrap();
        super::mark_scanner_job_user_cancelled(&root);
        let marker: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(root.join("intensive-work.marker.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(marker["exitReason"], "user-cancelled");
        assert_eq!(marker["cleanExit"], false);
        let checkpoint: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(cache.join("longform-checkpoint.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(checkpoint["status"], "cancelled");
        assert_eq!(checkpoint["lastCompletedIndex"], 0);
        assert_eq!(checkpoint["completed"].as_array().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// DF-86e live miss: desktop --out is scanner-work/; engine reads jobs/<hash>/.
    #[test]
    fn mark_scanner_job_user_cancelled_patches_nested_job_folder() {
        let root = std::env::temp_dir().join(format!(
            "tippy-df86e-nested-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis()
        ));
        let job = root.join("jobs").join("abc123deadbeef");
        let cache = job.join("analysis-cache").join("cachekey");
        std::fs::create_dir_all(&cache).unwrap();
        // Parent may also get a cancel patch (live wrote exitReason here only).
        crate::atomic::write_json(
            &root.join("intensive-work.marker.json"),
            &serde_json::json!({
                "schema": "tippy.intensive-marker.v1",
                "pid": 0,
                "startedAt": "2026-12-13T07:12:36.930Z",
                "kind": "analysis",
                "cleanExit": false
            }),
        )
        .unwrap();
        // Engine Guard reads this nested marker — was left without exitReason live.
        crate::atomic::write_json(
            &job.join("intensive-work.marker.json"),
            &serde_json::json!({
                "schema": "tippy.intensive-marker.v1",
                "pid": 21780,
                "startedAt": "2026-12-13T07:09:50.553Z",
                "kind": "analysis",
                "cleanExit": false
            }),
        )
        .unwrap();
        crate::atomic::write_json(
            &job.join("source-identity.json"),
            &serde_json::json!({ "id": "nested" }),
        )
        .unwrap();
        crate::atomic::write_json(
            &cache.join("longform-checkpoint.json"),
            &serde_json::json!({
                "version": "tippy.longform-checkpoint.v1",
                "status": "running",
                "lastCompletedIndex": 0,
                "completed": [{ "index": 0 }]
            }),
        )
        .unwrap();
        super::mark_scanner_job_user_cancelled(&root);
        let nested: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(job.join("intensive-work.marker.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(nested["exitReason"], "user-cancelled");
        assert_eq!(nested["cleanExit"], false);
        assert_eq!(nested["pid"], 21780);
        let parent: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(root.join("intensive-work.marker.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(parent["exitReason"], "user-cancelled");
        let checkpoint: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(cache.join("longform-checkpoint.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(checkpoint["status"], "cancelled");
        assert_eq!(checkpoint["lastCompletedIndex"], 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cancel_preserves_engine_checkpoint_identity_key_order() {
        let root = std::env::temp_dir().join(format!(
            "tippy-cancel-identity-order-{}",
            uuid::Uuid::new_v4()
        ));
        let cache = root.join("analysis-cache").join("key");
        std::fs::create_dir_all(&cache).unwrap();
        let checkpoint = cache.join("longform-checkpoint.json");
        let original = concat!(
            "{\n",
            "  \"version\": \"tippy.longform-checkpoint.v1\",\n",
            "  \"schemaVersion\": 3,\n",
            "  \"cacheKey\": \"key\",\n",
            "  \"identity\": {\n",
            "    \"schemaVersion\": 3,\n",
            "    \"sourcePath\": \"E:\\\\clip.mp4\",\n",
            "    \"sizeBytes\": 12,\n",
            "    \"mtimeMs\": 1.5,\n",
            "    \"sampledHash\": \"abc\",\n",
            "    \"durationSec\": 1802.856,\n",
            "    \"audioTrack\": 0,\n",
            "    \"category\": \"universal\",\n",
            "    \"faceMode\": \"yunet\",\n",
            "    \"providerVersions\": {\n",
            "      \"fasterWhisper\": \"faster-whisper-small.en\",\n",
            "      \"ocr\": \"rapidocr\",\n",
            "      \"siglip\": \"siglip-base-patch16-224\",\n",
            "      \"qwen\": \"qwen3-vl\",\n",
            "      \"yunet\": \"yunet.onnx\"\n",
            "    }\n",
            "  },\n",
            "  \"status\": \"running\",\n",
            "  \"lastCompletedIndex\": 7,\n",
            "  \"updatedAt\": \"2026-12-18T02:00:00.000Z\"\n",
            "}\n"
        );
        std::fs::write(&checkpoint, original).unwrap();
        super::mark_scanner_job_user_cancelled(&root);
        let patched = std::fs::read_to_string(&checkpoint).unwrap();
        assert!(patched.contains("\"status\": \"cancelled\""));
        assert!(patched.contains("\"siglip\": \"siglip-base-patch16-224\",\n      \"qwen\": \"qwen3-vl\""));
        assert!(!patched.contains("\"qwen\": \"qwen3-vl\",\n      \"siglip\": \"siglip-base-patch16-224\""));
        let identity_start = original.find("\"identity\"").unwrap();
        let identity_end = original.find("\"status\"").unwrap();
        assert_eq!(
            &patched[patched.find("\"identity\"").unwrap()..patched.find("\"status\"").unwrap()],
            &original[identity_start..identity_end]
        );
        let value: serde_json::Value = serde_json::from_str(&patched).unwrap();
        assert_eq!(value["status"], "cancelled");
        assert_eq!(value["lastCompletedIndex"], 7);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Real desktop cancel → real engine beginCanonicalProductionGuard (admission-only).
    #[test]
    fn df86e_desktop_cancel_then_engine_admission_probe() {
        let engine = std::env::var("TIPPY_STREAMERSTIP_REACT_ROOT").unwrap_or_else(|_| {
            r"E:\streamerstipReact-longform-resume-pin-fc63404b".to_string()
        });
        let probe = std::path::Path::new(&engine)
            .join("services")
            .join("tippy-vod-scanner")
            .join("scripts")
            .join("df86e-admission-probe.mjs");
        if !probe.is_file() {
            eprintln!("skip: missing admission probe at {}", probe.display());
            return;
        }
        let root = std::env::temp_dir().join(format!(
            "tippy-df86e-xbound-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis()
        ));
        let job = root.join("jobs").join("crossboundaryhash");
        let cache = job.join("analysis-cache").join("key");
        std::fs::create_dir_all(&cache).unwrap();
        crate::atomic::write_json(
            &job.join("source-identity.json"),
            &serde_json::json!({ "id": "xbound" }),
        )
        .unwrap();
        crate::atomic::write_json(
            &job.join("intensive-work.marker.json"),
            &serde_json::json!({
                "schema": "tippy.intensive-marker.v1",
                "pid": 21780,
                "startedAt": "2026-12-13T07:09:50.553Z",
                "kind": "analysis",
                "cleanExit": false
            }),
        )
        .unwrap();
        crate::atomic::write_json(
            &cache.join("longform-checkpoint.json"),
            &serde_json::json!({
                "version": "tippy.longform-checkpoint.v1",
                "status": "running",
                "lastCompletedIndex": 0,
                "completed": [{ "index": 0 }]
            }),
        )
        .unwrap();

        // Stale crash must refuse before cancel.
        let blocked = std::process::Command::new("node")
            .args([
                "--experimental-strip-types",
                probe.to_str().unwrap(),
                job.to_str().unwrap(),
            ])
            .output()
            .expect("spawn admission probe");
        assert_ne!(blocked.status.code(), Some(0), "stale crash must refuse admission");

        // Real desktop cancel path patches nested job.
        super::mark_scanner_job_user_cancelled(&root);
        let nested: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(job.join("intensive-work.marker.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(nested["exitReason"], "user-cancelled");

        let admitted = std::process::Command::new("node")
            .args([
                "--experimental-strip-types",
                probe.to_str().unwrap(),
                job.to_str().unwrap(),
            ])
            .output()
            .expect("spawn admission probe after cancel");
        assert_eq!(
            admitted.status.code(),
            Some(0),
            "user-cancel must admit: {}",
            String::from_utf8_lossy(&admitted.stderr)
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Crash marker stays refused until explicit manual resume; user-cancel admits.
    #[test]
    fn crash_marker_requires_manual_resume_engine_admission() {
        let probe = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("scripts")
            .join("windows")
            .join("guard-session-admission-probe.mjs");
        if !probe.is_file() {
            eprintln!("skip: missing admission probe at {}", probe.display());
            return;
        }
        let engine = std::env::var("TIPPY_STREAMERSTIP_REACT_ROOT").unwrap_or_else(|_| {
            r"E:\streamerstipReact-longform-resume-pin-fc63404b".to_string()
        });
        let engine_guard = std::path::Path::new(&engine)
            .join("services")
            .join("tippy-vod-scanner")
            .join("src")
            .join("intensiveGuard.ts");
        if !engine_guard.is_file() {
            eprintln!("skip: missing engine Guard at {}", engine_guard.display());
            return;
        }
        let root = std::env::temp_dir().join(format!(
            "tippy-crash-manual-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis()
        ));
        std::fs::create_dir_all(&root).unwrap();
        crate::atomic::write_json(
            &root.join("intensive-work.marker.json"),
            &serde_json::json!({
                "schema": "tippy.intensive-marker.v1",
                "pid": 2147000111u64,
                "startedAt": "2026-12-18T02:25:38.840Z",
                "kind": "analysis",
                "cleanExit": false
            }),
        )
        .unwrap();
        let blocked = std::process::Command::new("node")
            .args([
                "--experimental-strip-types",
                probe.to_str().unwrap(),
                root.to_str().unwrap(),
            ])
            .env("TIPPY_STREAMERSTIP_REACT_ROOT", &engine)
            .env_remove("TIPPY_MANUAL_INTENSIVE_RESUME")
            .output()
            .expect("spawn crash admission probe");
        assert_ne!(blocked.status.code(), Some(0), "crash must refuse auto-resume");
        let admitted = std::process::Command::new("node")
            .args([
                "--experimental-strip-types",
                probe.to_str().unwrap(),
                root.to_str().unwrap(),
            ])
            .env("TIPPY_STREAMERSTIP_REACT_ROOT", &engine)
            .env("TIPPY_MANUAL_INTENSIVE_RESUME", "1")
            .output()
            .expect("spawn manual resume admission probe");
        assert_eq!(
            admitted.status.code(),
            Some(0),
            "explicit manual resume must admit crash marker: {}",
            String::from_utf8_lossy(&admitted.stderr)
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
