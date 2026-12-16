use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;

#[allow(dead_code)]
pub const CAPTURE_ACCELERATOR: &str = "CommandOrControl+Shift+F9";

struct CpuTimes {
    idle: u64,
    total: u64,
}

static PREVIOUS_CPU: Mutex<Option<String>> = Mutex::new(None);
#[cfg(target_os = "windows")]
static PREVIOUS_WINDOWS_CPU: Mutex<Option<(u64, u64)>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostResources {
    pub cpu_percent: Option<f64>,
    pub memory_percent: Option<f64>,
    pub gpu_util_percent: Option<f64>,
    pub gpu_sampled_at_ms: Option<u64>,
    pub vram_total_mb: Option<f64>,
    pub vram_used_mb: Option<f64>,
    pub encoder_util_percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avail_phys_mb: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit_percent: Option<f64>,
    #[serde(default)]
    pub memory_measured: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PressureBand {
    Normal,
    Elevated,
    High,
    Critical,
}

impl PressureBand {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::Elevated => "elevated",
            Self::High => "high",
            Self::Critical => "critical",
        }
    }
}

/// Write persisted Guard pressure when live band differs from the last
/// in-process write **or** from the on-disk label. Critical always writes.
/// Does not resume paused intensive jobs and does not change thresholds.
pub fn watchdog_should_persist_pressure(
    live: PressureBand,
    last_written: PressureBand,
    persisted_label: &str,
) -> bool {
    if live == PressureBand::Critical {
        return true;
    }
    live != last_written || live.as_str() != persisted_label
}

/// Headroom-aware bands when all required samples are present.
/// Thresholds are unchanged — callers must not invent Normal from missing data.
pub fn classify_pressure_values(mem: f64, commit: f64, avail_phys_mb: f64) -> PressureBand {
    if mem >= 92.0 || commit >= 94.0 || avail_phys_mb < 1536.0 {
        return PressureBand::Critical;
    }
    if mem >= 88.0 || commit >= 90.0 || avail_phys_mb < 2560.0 {
        return PressureBand::High;
    }
    if mem >= 80.0 || commit >= 85.0 || avail_phys_mb < 4096.0 {
        return PressureBand::Elevated;
    }
    PressureBand::Normal
}

/// Legacy Option wrapper — **only** classifies when all three values are present.
/// Missing inputs no longer default to Normal (returns None = telemetry unavailable).
pub fn classify_pressure(
    memory_percent: Option<f64>,
    commit_percent: Option<f64>,
    avail_phys_mb: Option<f64>,
) -> Option<PressureBand> {
    match (memory_percent, commit_percent, avail_phys_mb) {
        (Some(mem), Some(commit), Some(avail)) => {
            Some(classify_pressure_values(mem, commit, avail))
        }
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TelemetryHealth {
    Ok,
    Unavailable,
    Stale,
}

impl TelemetryHealth {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Unavailable => "unavailable",
            Self::Stale => "stale",
        }
    }

    pub fn allows_intensive(self) -> bool {
        matches!(self, Self::Ok)
    }
}

/// Fail-closed host assessment. Unknown / incomplete / unmeasured → Unavailable.
pub fn assess_host_pressure(sample: &HostResources) -> Result<PressureBand, TelemetryHealth> {
    if !sample.memory_measured {
        return Err(TelemetryHealth::Unavailable);
    }
    #[cfg(target_os = "windows")]
    {
        // Windows Guard requires mem + commit + Available — never invent Normal.
        classify_pressure(
            sample.memory_percent,
            sample.commit_percent,
            sample.avail_phys_mb,
        )
        .ok_or(TelemetryHealth::Unavailable)
    }
    #[cfg(not(target_os = "windows"))]
    {
        // macOS has no Windows commit-charge sample. Require mem + Available.
        // Missing Available is not 0 MB and not infinite RAM — fail closed.
        let mem = sample.memory_percent.ok_or(TelemetryHealth::Unavailable)?;
        let avail = sample.avail_phys_mb.ok_or(TelemetryHealth::Unavailable)?;
        let commit = sample.commit_percent.unwrap_or(0.0);
        Ok(classify_pressure_values(mem, commit, avail))
    }
}

/// Honest pressure copy: missing fields stay "not measured", never "0 MB".
pub fn format_host_pressure_issue(kind: &str, host: &HostResources) -> String {
    let mem = host
        .memory_percent
        .map(|v| format!("{v:.0}%"))
        .unwrap_or_else(|| "not measured".into());
    let avail = host
        .avail_phys_mb
        .map(|v| format!("{v:.0} MB"))
        .unwrap_or_else(|| "not measured".into());
    let commit = host
        .commit_percent
        .map(|v| format!("{v:.0}%"))
        .unwrap_or_else(|| "not measured".into());
    format!("Tippy Guard {kind} (mem {mem} / avail {avail} / commit {commit}).")
}

/// Stale if last OK sample is older than this (watchdog).
pub const TELEMETRY_STALE_MS: u64 = 10_000;

struct HostMetricsCacheEntry {
    sample: HostResources,
    sampled_at_ms: u64,
}

/// Filled only by the backend watchdog (or tests). IPC must read via
/// `cached_host_metrics` — never `read_host_metrics` on the UI/invoke path.
static HOST_METRICS_CACHE: Mutex<Option<HostMetricsCacheEntry>> = Mutex::new(None);

fn monotonic_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Publish a freshly probed sample for IPC/Guard readers (watchdog only).
pub fn publish_host_metrics_cache(sample: HostResources) {
    let mut guard = HOST_METRICS_CACHE
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    *guard = Some(HostMetricsCacheEntry {
        sample,
        sampled_at_ms: monotonic_ms(),
    });
}

/// Non-blocking IPC snapshot. Missing or older than `TELEMETRY_STALE_MS` →
/// unmeasured (fail closed) — never invent Normal from stale numbers.
pub fn cached_host_metrics() -> HostResources {
    let guard = HOST_METRICS_CACHE
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    match guard.as_ref() {
        Some(entry)
            if monotonic_ms().saturating_sub(entry.sampled_at_ms) <= TELEMETRY_STALE_MS =>
        {
            entry.sample.clone()
        }
        _ => empty_host(),
    }
}

#[cfg(test)]
pub fn clear_host_metrics_cache_for_test() {
    let mut guard = HOST_METRICS_CACHE
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    *guard = None;
}

/// Files at/above this size must not auto-bind into `<video>` / auto-proxy.
pub const HEAVY_MEDIA_BYTES: u64 = 8_000_000_000;
/// Keep this much commit free above the source size (Windows + Tippy + OBS).
pub const COMMIT_RESERVE_BYTES: u64 = 8_000_000_000;

/// Available commit charge bytes (pagefile total − used), when measurable.
pub fn available_commit_bytes(sample: &HostResources) -> Option<u64> {
    let commit_percent = sample.commit_percent?;
    if !(0.0..=100.0).contains(&commit_percent) {
        return None;
    }
    #[cfg(target_os = "windows")]
    {
        return windows_available_commit_bytes();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = commit_percent;
        None
    }
}

/// Pure commit-headroom decision (testable). `None` available → fail closed.
pub fn commit_headroom_decision(file_bytes: u64, available_commit: Option<u64>) -> Result<(), String> {
    let Some(available) = available_commit else {
        return Err(
            "Tippy Guard deferred media work — commit telemetry unavailable (fail closed)."
                .into(),
        );
    };
    let need = file_bytes.saturating_add(COMMIT_RESERVE_BYTES);
    if available >= need {
        return Ok(());
    }
    Err(format!(
        "Tippy Guard deferred media work — need ~{:.1} GB commit headroom for this file + reserve, only {:.1} GB available (file {:.1} GB).",
        need as f64 / (1024.0 * 1024.0 * 1024.0),
        available as f64 / (1024.0 * 1024.0 * 1024.0),
        file_bytes as f64 / (1024.0 * 1024.0 * 1024.0),
    ))
}

/// True when opening/processing `file_bytes` is unlikely to exhaust commit charge.
/// Does **not** change Guard critical thresholds — only pre-admission deferral.
/// Commit charge is a Windows concept; non-Windows skips this gate (memory
/// pressure still fail-closes via `assess_host_pressure` / admit).
pub fn commit_headroom_allows(file_bytes: u64, sample: &HostResources) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        commit_headroom_decision(file_bytes, available_commit_bytes(sample))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (file_bytes, sample);
        Ok(())
    }
}

/// Compact top-process working-set sample for emergency diagnostics (best-effort).
pub fn top_process_memory_snapshot(limit: usize) -> String {
    #[cfg(target_os = "windows")]
    {
        return windows_top_process_snapshot(limit);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = limit;
        "process_snapshot=unavailable".into()
    }
}

/// Minimum gap between nvidia-smi helper spawns (watchdog is 2s; GPU need not match).
pub const NVIDIA_PROBE_MIN_INTERVAL: Duration = Duration::from_secs(15);

struct NvidiaCacheEntry {
    sample: HostResources,
    at: Instant,
}

static NVIDIA_CACHE: Mutex<Option<NvidiaCacheEntry>> = Mutex::new(None);

#[cfg(test)]
pub fn clear_nvidia_cache_for_test() {
    let mut guard = NVIDIA_CACHE.lock().unwrap_or_else(|err| err.into_inner());
    *guard = None;
}

pub fn read_host_metrics() -> HostResources {
    // GPU via cached nvidia-smi (hidden window); mem/CPU are native Win32 — no shell.
    let mut sample = read_nvidia_cached();
    #[cfg(target_os = "windows")]
    {
        if let Some(win) = windows_memory_sample() {
            sample.memory_percent = Some(win.memory_percent);
            sample.avail_phys_mb = Some(win.avail_phys_mb);
            sample.commit_percent = Some(win.commit_percent);
            sample.memory_measured = true;
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(mac) = macos_memory_sample() {
            sample.memory_percent = Some(mac.memory_percent);
            sample.avail_phys_mb = Some(mac.avail_phys_mb);
            sample.memory_measured = true;
        } else {
            sample.memory_percent = None;
            sample.avail_phys_mb = None;
            sample.memory_measured = false;
        }
        sample.commit_percent = None;
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        sample.memory_percent = read_memory_percent();
        sample.memory_measured = sample.memory_percent.is_some();
        sample.commit_percent = None;
        sample.avail_phys_mb = None;
    }
    // Test-only override so CI hosts reporting ≥92% used memory do not
    // Tippy-Guard-defer intensive discovery inside unit tests.
    if let Ok(raw) = std::env::var("TIPPY_TEST_MEMORY_PERCENT") {
        if let Ok(percent) = raw.parse::<f64>() {
            sample.memory_percent = Some(percent.clamp(0.0, 100.0));
            sample.memory_measured = true;
            if sample.avail_phys_mb.is_none() {
                sample.avail_phys_mb = Some(16_000.0);
            }
        }
    }
    sample.cpu_percent = read_cpu_percent();
    sample
}

/// Backend-authored native sample line for resource-monitor.jsonl (no not_measured).
pub fn native_monitor_line(sample: &HostResources, band: PressureBand) -> String {
    let phase = match band {
        PressureBand::Normal | PressureBand::Elevated => "running",
        PressureBand::High | PressureBand::Critical => "suspended",
    };
    let critical = band == PressureBand::Critical;
    let suspend = matches!(band, PressureBand::High | PressureBand::Critical);
    let reasons = match band {
        PressureBand::Normal => "[]".to_string(),
        PressureBand::Elevated => "[\"elevated_pressure\"]".to_string(),
        PressureBand::High => "[\"high_pressure\"]".to_string(),
        PressureBand::Critical => "[\"critical_memory\"]".to_string(),
    };
    format!(
        "{{\"policy\":\"tippy.resource-monitor.v1\",\"source\":\"native-memory\",\"scope\":\"physical-commit\",\"cpuPercent\":{},\"phase\":\"{phase}\",\"suspendProcessing\":{suspend},\"criticalPressure\":{critical},\"reasons\":{reasons},\"atMs\":{},\"memoryPercent\":{},\"commitPercent\":{},\"availPhysMb\":{},\"memoryMeasured\":{},\"pressureBand\":\"{}\",\"obsProcessDetected\":false,\"renderLagFrames\":null,\"encodingLagFrames\":null,\"networkDroppedFrames\":null,\"networkCondition\":null}}",
        sample.cpu_percent.filter(|v| v.is_finite()).map(|v| format!("{v:.2}")).unwrap_or_else(|| "null".into()),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0),
        sample
            .memory_percent
            .map(|v| format!("{v:.2}"))
            .unwrap_or_else(|| "null".into()),
        sample
            .commit_percent
            .map(|v| format!("{v:.2}"))
            .unwrap_or_else(|| "null".into()),
        sample
            .avail_phys_mb
            .map(|v| format!("{v:.1}"))
            .unwrap_or_else(|| "null".into()),
        if sample.memory_measured {
            "true"
        } else {
            "false"
        },
        band.as_str(),
    )
}

pub fn append_decision(path: &Path, line: &str) -> Result<(), String> {
    if line.is_empty()
        || line.len() > 4_000
        || line.contains('\n')
        || line.contains('\r')
        || !line.starts_with('{')
        || !line.contains("tippy.resource-monitor.v1")
    {
        return Err("bad_log_line".to_string());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|_| "log_unavailable".to_string())?;
    }
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|_| "log_unavailable".to_string())?;
    file.write_all(line.as_bytes()).map_err(|_| "log_unavailable".to_string())?;
    file.write_all(b"\n").map_err(|_| "log_unavailable".to_string())?;
    Ok(())
}

/// Canonical used-% from total and Available bytes (Windows Available MBytes /
/// GlobalMemoryStatusEx.ullAvailPhys, Linux MemAvailable). Never use "Free"
/// / FreeVisibleMemorySize — that falsely reads ~100% under cache pressure.
pub fn memory_percent_from_available_bytes(total_bytes: u64, available_bytes: u64) -> Option<f64> {
    if total_bytes == 0 {
        return None;
    }
    let used = total_bytes.saturating_sub(available_bytes) as f64;
    Some((used / total_bytes as f64) * 100.0)
}

pub fn memory_percent_from_meminfo(text: &str) -> Option<f64> {
    let total = meminfo_kb(text, "MemTotal:")?;
    let available = meminfo_kb(text, "MemAvailable:")?;
    memory_percent_from_available_bytes(total.saturating_mul(1024), available.saturating_mul(1024))
}

pub fn cpu_percent_from_stat(previous: &str, current: &str) -> Option<f64> {
    let before = cpu_times(previous)?;
    let after = cpu_times(current)?;
    let total = after.total.saturating_sub(before.total);
    if total == 0 {
        return None;
    }
    let idle = after.idle.saturating_sub(before.idle);
    Some((1.0 - (idle as f64) / (total as f64)) * 100.0)
}

pub fn parse_nvidia_smi(text: &str) -> HostResources {
    let mut sample = empty_host();
    let Some(line) = text.lines().find(|item| !item.trim().is_empty()) else {
        return sample;
    };
    let cells: Vec<&str> = line.split(',').collect();
    if cells.len() < 4 {
        return sample;
    }
    sample.gpu_util_percent = parse_cell(cells[0]);
    sample.vram_total_mb = parse_cell(cells[1]);
    sample.vram_used_mb = parse_cell(cells[2]);
    sample.encoder_util_percent = parse_cell(cells[3]);
    sample
}

fn empty_host() -> HostResources {
    HostResources {
        cpu_percent: None,
        memory_percent: None,
        gpu_util_percent: None, gpu_sampled_at_ms: None,
        vram_total_mb: None,
        vram_used_mb: None,
        encoder_util_percent: None,
        avail_phys_mb: None,
        commit_percent: None,
        memory_measured: false,
    }
}

#[cfg(target_os = "windows")]
struct WindowsMemorySample {
    memory_percent: f64,
    avail_phys_mb: f64,
    commit_percent: f64,
}

#[cfg(target_os = "windows")]
fn windows_memory_sample() -> Option<WindowsMemorySample> {
    let status = windows_memory_status()?;
    // ullAvailPhys matches Performance Counter "Available MBytes" (not Free).
    let memory_percent =
        memory_percent_from_available_bytes(status.total_phys, status.avail_phys)?;
    let avail_phys_mb = status.avail_phys as f64 / (1024.0 * 1024.0);
    let commit_percent = if status.total_page_file > 0 {
        let commit_used = status.total_page_file.saturating_sub(status.avail_page_file) as f64;
        (commit_used / status.total_page_file as f64) * 100.0
    } else {
        memory_percent
    };
    Some(WindowsMemorySample {
        memory_percent,
        avail_phys_mb,
        commit_percent,
    })
}

#[cfg(target_os = "windows")]
fn windows_memory_status() -> Option<MemoryStatusEx> {
    unsafe {
        let mut status = MemoryStatusEx {
            length: std::mem::size_of::<MemoryStatusEx>() as u32,
            memory_load: 0,
            total_phys: 0,
            avail_phys: 0,
            total_page_file: 0,
            avail_page_file: 0,
            total_virtual: 0,
            avail_virtual: 0,
            avail_extended_virtual: 0,
        };
        if GlobalMemoryStatusEx(&mut status) == 0 || status.total_phys == 0 {
            return None;
        }
        Some(status)
    }
}

#[cfg(target_os = "windows")]
fn windows_available_commit_bytes() -> Option<u64> {
    let status = windows_memory_status()?;
    if status.total_page_file == 0 {
        return Some(status.avail_phys);
    }
    Some(status.avail_page_file)
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct ProcessEntry32W {
    size: u32,
    usage: u32,
    process_id: u32,
    default_heap_id: usize,
    module_id: u32,
    threads: u32,
    parent_process_id: u32,
    pri_class_base: i32,
    flags: u32,
    exe_file: [u16; 260],
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct ProcessMemoryCounters {
    cb: u32,
    page_fault_count: u32,
    peak_working_set_size: usize,
    working_set_size: usize,
    quota_peak_paged_pool_usage: usize,
    quota_paged_pool_usage: usize,
    quota_peak_non_paged_pool_usage: usize,
    quota_non_paged_pool_usage: usize,
    pagefile_usage: usize,
    peak_pagefile_usage: usize,
}

#[cfg(target_os = "windows")]
#[link(name = "kernel32")]
extern "system" {
    fn CreateToolhelp32Snapshot(flags: u32, process_id: u32) -> *mut std::ffi::c_void;
    fn Process32FirstW(snapshot: *mut std::ffi::c_void, entry: *mut ProcessEntry32W) -> i32;
    fn Process32NextW(snapshot: *mut std::ffi::c_void, entry: *mut ProcessEntry32W) -> i32;
    fn CloseHandle(handle: *mut std::ffi::c_void) -> i32;
    fn OpenProcess(access: u32, inherit: i32, process_id: u32) -> *mut std::ffi::c_void;
}

#[cfg(target_os = "windows")]
#[link(name = "psapi")]
extern "system" {
    fn GetProcessMemoryInfo(
        process: *mut std::ffi::c_void,
        counters: *mut ProcessMemoryCounters,
        size: u32,
    ) -> i32;
}

/// Native Toolhelp32 + GetProcessMemoryInfo — never PowerShell (console flash).
#[cfg(target_os = "windows")]
fn windows_top_process_snapshot(limit: usize) -> String {
    const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
    const PROCESS_QUERY_LIMITED: u32 = 0x1000;
    let cap = limit.clamp(1, 12);
    let mut rows: Vec<(String, u32, f64, f64)> = Vec::new();
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap.is_null() || snap == (-1isize as *mut std::ffi::c_void) {
            return "process_snapshot=unavailable".into();
        }
        let mut entry = ProcessEntry32W {
            size: std::mem::size_of::<ProcessEntry32W>() as u32,
            usage: 0,
            process_id: 0,
            default_heap_id: 0,
            module_id: 0,
            threads: 0,
            parent_process_id: 0,
            pri_class_base: 0,
            flags: 0,
            exe_file: [0; 260],
        };
        let mut ok = Process32FirstW(snap, &mut entry);
        while ok != 0 {
            let pid = entry.process_id;
            if pid != 0 {
                let handle = OpenProcess(PROCESS_QUERY_LIMITED, 0, pid);
                if !handle.is_null() {
                    let mut counters = ProcessMemoryCounters {
                        cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
                        page_fault_count: 0,
                        peak_working_set_size: 0,
                        working_set_size: 0,
                        quota_peak_paged_pool_usage: 0,
                        quota_paged_pool_usage: 0,
                        quota_peak_non_paged_pool_usage: 0,
                        quota_non_paged_pool_usage: 0,
                        pagefile_usage: 0,
                        peak_pagefile_usage: 0,
                    };
                    if GetProcessMemoryInfo(handle, &mut counters, counters.cb) != 0 {
                        let name_len = entry
                            .exe_file
                            .iter()
                            .position(|&c| c == 0)
                            .unwrap_or(entry.exe_file.len());
                        let name = String::from_utf16_lossy(&entry.exe_file[..name_len]);
                        let ws_mb = counters.working_set_size as f64 / (1024.0 * 1024.0);
                        let pm_mb = counters.pagefile_usage as f64 / (1024.0 * 1024.0);
                        rows.push((name, pid, ws_mb, pm_mb));
                    }
                    CloseHandle(handle);
                }
            }
            entry.size = std::mem::size_of::<ProcessEntry32W>() as u32;
            ok = Process32NextW(snap, &mut entry);
        }
        CloseHandle(snap);
    }
    rows.sort_by(|a, b| {
        b.2.partial_cmp(&a.2)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    rows.truncate(cap);
    if rows.is_empty() {
        return "process_snapshot=[]".into();
    }
    let mut json = String::from("[");
    for (i, (name, pid, ws, pm)) in rows.iter().enumerate() {
        if i > 0 {
            json.push(',');
        }
        let safe = name.replace('\\', "\\\\").replace('"', "\\\"");
        json.push_str(&format!(
            "{{\"Name\":\"{safe}\",\"Id\":{pid},\"WS_MB\":{ws:.1},\"PM_MB\":{pm:.1}}}"
        ));
    }
    json.push(']');
    format!("process_snapshot={json}")
}

fn parse_cell(cell: &str) -> Option<f64> {
    let trimmed = cell.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("[N/A]") || trimmed.eq_ignore_ascii_case("N/A") {
        return None;
    }
    trimmed.parse::<f64>().ok()
}

fn meminfo_kb(text: &str, key: &str) -> Option<u64> {
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix(key) {
            let number = rest.split_whitespace().next()?;
            return number.parse::<u64>().ok();
        }
    }
    None
}

fn cpu_times(text: &str) -> Option<CpuTimes> {
    let line = text.lines().find(|line| line.starts_with("cpu "))?;
    let mut numbers = Vec::new();
    for part in line.split_whitespace().skip(1) {
        numbers.push(part.parse::<u64>().ok()?);
    }
    if numbers.len() < 5 {
        return None;
    }
    let idle = numbers[3].saturating_add(numbers[4]);
    let total = numbers.iter().copied().fold(0u64, u64::saturating_add);
    Some(CpuTimes { idle, total })
}

fn read_memory_percent() -> Option<f64> {
    #[cfg(target_os = "linux")]
    {
        let text = std::fs::read_to_string("/proc/meminfo").ok()?;
        return memory_percent_from_meminfo(&text);
    }
    #[cfg(target_os = "windows")]
    {
        // Native Win32 — never spawn PowerShell under memory pressure.
        return windows_memory_percent();
    }
    #[cfg(target_os = "macos")]
    {
        return macos_memory_sample().map(|sample| sample.memory_percent);
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        None
    }
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct MemoryStatusEx {
    length: u32,
    memory_load: u32,
    total_phys: u64,
    avail_phys: u64,
    total_page_file: u64,
    avail_page_file: u64,
    total_virtual: u64,
    avail_virtual: u64,
    avail_extended_virtual: u64,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct FileTime {
    low_date_time: u32,
    high_date_time: u32,
}

#[cfg(target_os = "windows")]
fn filetime_to_u64(time: FileTime) -> u64 {
    ((time.high_date_time as u64) << 32) | (time.low_date_time as u64)
}

#[cfg(target_os = "windows")]
#[link(name = "kernel32")]
extern "system" {
    fn GlobalMemoryStatusEx(status: *mut MemoryStatusEx) -> i32;
    fn GetSystemTimes(idle: *mut FileTime, kernel: *mut FileTime, user: *mut FileTime) -> i32;
}

/// Native Windows CPU sample via GetSystemTimes — never PowerShell/WMI.
/// Spawning powershell Get-CimInstance from the host-metrics hot path can
/// stall the UI message pump during WebView2 init (IsHungAppWindow).
#[cfg(target_os = "windows")]
fn windows_cpu_percent() -> Option<f64> {
    unsafe {
        let mut idle = FileTime {
            low_date_time: 0,
            high_date_time: 0,
        };
        let mut kernel = FileTime {
            low_date_time: 0,
            high_date_time: 0,
        };
        let mut user = FileTime {
            low_date_time: 0,
            high_date_time: 0,
        };
        if GetSystemTimes(&mut idle, &mut kernel, &mut user) == 0 {
            return None;
        }
        let idle_t = filetime_to_u64(idle);
        // Kernel counter includes idle time on Windows.
        let total_t = filetime_to_u64(kernel).saturating_add(filetime_to_u64(user));
        let mut previous = PREVIOUS_WINDOWS_CPU
            .lock()
            .unwrap_or_else(|err| err.into_inner());
        let percent = match *previous {
            Some((before_idle, before_total)) => {
                let idle_delta = idle_t.saturating_sub(before_idle);
                let total_delta = total_t.saturating_sub(before_total);
                if total_delta == 0 {
                    None
                } else {
                    Some((1.0 - (idle_delta as f64) / (total_delta as f64)) * 100.0)
                }
            }
            None => None,
        };
        *previous = Some((idle_t, total_t));
        percent
    }
}

fn windows_memory_percent() -> Option<f64> {
    #[cfg(target_os = "windows")]
    {
        return windows_memory_sample().map(|sample| sample.memory_percent);
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

/// Commit-charge pressure (page file) — catches thrash before physical RAM alone does.
pub fn windows_commit_percent() -> Option<f64> {
    #[cfg(target_os = "windows")]
    {
        return windows_memory_sample().map(|sample| sample.commit_percent);
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

fn read_cpu_percent() -> Option<f64> {
    #[cfg(target_os = "linux")]
    {
        let text = std::fs::read_to_string("/proc/stat").ok()?;
        let mut previous = PREVIOUS_CPU.lock().unwrap_or_else(|err| err.into_inner());
        let percent = match previous.as_deref() {
            Some(before) => cpu_percent_from_stat(before, &text),
            None => None,
        };
        *previous = Some(text);
        return percent;
    }
    #[cfg(target_os = "windows")]
    {
        return windows_cpu_percent();
    }
    #[cfg(target_os = "macos")]
    {
        return macos_cpu_percent();
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        None
    }
}

#[cfg(target_os = "macos")]
struct MacosMemorySample {
    memory_percent: f64,
    avail_phys_mb: f64,
}

/// Available = free + speculative + inactive + purgeable.
/// Counting only "Pages free" treats file cache as used and falsely reads ~95%+ on a working Mac.
#[cfg(any(test, target_os = "macos"))]
pub fn macos_available_bytes(page_size: u64, vm_stat_text: &str) -> u64 {
    let free = vm_stat_pages(vm_stat_text, "Pages free").unwrap_or(0);
    let speculative = vm_stat_pages(vm_stat_text, "Pages speculative").unwrap_or(0);
    let inactive = vm_stat_pages(vm_stat_text, "Pages inactive").unwrap_or(0);
    let purgeable = vm_stat_pages(vm_stat_text, "Pages purgeable").unwrap_or(0);
    free.saturating_add(speculative)
        .saturating_add(inactive)
        .saturating_add(purgeable)
        .saturating_mul(page_size)
}

#[cfg(target_os = "macos")]
fn macos_memory_sample() -> Option<MacosMemorySample> {
    let total = sysctl_u64("hw.memsize")?;
    if total == 0 {
        return None;
    }
    let page_size = sysctl_u64("hw.pagesize").unwrap_or(4096);
    let output = Command::new("vm_stat").output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let available = macos_available_bytes(page_size, &text);
    let memory_percent = memory_percent_from_available_bytes(total, available)?;
    let avail_phys_mb = available as f64 / (1024.0 * 1024.0);
    Some(MacosMemorySample {
        memory_percent,
        avail_phys_mb,
    })
}

#[cfg(target_os = "macos")]
fn macos_cpu_percent() -> Option<f64> {
    let text = sysctl_string("kern.cp_time")?;
    let mut previous = PREVIOUS_CPU.lock().unwrap_or_else(|err| err.into_inner());
    let percent = match previous.as_deref() {
        Some(before) => cpu_percent_from_cp_time(before, &text),
        None => None,
    };
    *previous = Some(text);
    percent
}

#[cfg(target_os = "macos")]
fn sysctl_u64(name: &str) -> Option<u64> {
    let output = Command::new("sysctl")
        .args(["-n", name])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout).trim().parse::<u64>().ok()
}

#[cfg(target_os = "macos")]
fn sysctl_string(name: &str) -> Option<String> {
    let output = Command::new("sysctl")
        .args(["-n", name])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[cfg(any(test, target_os = "macos"))]
fn vm_stat_pages(text: &str, label: &str) -> Option<u64> {
    for line in text.lines() {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        if key.trim() != label {
            continue;
        }
        let digits: String = value.chars().filter(|ch| ch.is_ascii_digit()).collect();
        return digits.parse::<u64>().ok();
    }
    None
}

#[cfg(any(test, target_os = "macos"))]
fn cpu_percent_from_cp_time(before: &str, after: &str) -> Option<f64> {
    let previous = parse_cp_time(before)?;
    let current = parse_cp_time(after)?;
    let idle_delta = current.idle.saturating_sub(previous.idle);
    let total_delta = current.total.saturating_sub(previous.total);
    if total_delta == 0 {
        return None;
    }
    let busy = total_delta.saturating_sub(idle_delta) as f64;
    Some((busy / total_delta as f64) * 100.0)
}

#[cfg(any(test, target_os = "macos"))]
fn parse_cp_time(text: &str) -> Option<CpuTimes> {
    let numbers: Vec<u64> = text
        .split(|ch: char| ch.is_whitespace() || ch == ',')
        .filter_map(|part| part.parse::<u64>().ok())
        .collect();
    if numbers.len() < 5 {
        return None;
    }
    let idle = numbers[3];
    let total = numbers.iter().copied().fold(0u64, u64::saturating_add);
    Some(CpuTimes { idle, total })
}

/// Bound external host probes so a wedged nvidia-smi cannot hang
/// import_video (or any caller of read_host_metrics) forever.
const HOST_PROBE_TIMEOUT: Duration = Duration::from_secs(3);

fn command_output_deadline(mut command: Command, timeout: Duration) -> Option<Output> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    crate::win_cmd::apply_create_no_window(&mut command);
    let mut child = command.spawn().ok()?;
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut stdout = Vec::new();
                let mut stderr = Vec::new();
                if let Some(mut out) = child.stdout.take() {
                    let _ = out.read_to_end(&mut stdout);
                }
                if let Some(mut err) = child.stderr.take() {
                    let _ = err.read_to_end(&mut stderr);
                }
                return Some(Output {
                    status,
                    stdout,
                    stderr,
                });
            }
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

fn read_nvidia_uncached() -> HostResources {
    let mut command = Command::new("nvidia-smi");
    command.args([
        "--query-gpu=utilization.gpu,memory.total,memory.used,utilization.encoder",
        "--format=csv,noheader,nounits",
    ]);
    match command_output_deadline(command, HOST_PROBE_TIMEOUT) {
        Some(output) if output.status.success() => {
            parse_nvidia_smi(&String::from_utf8_lossy(&output.stdout))
        }
        _ => empty_host(),
    }
}

fn read_nvidia_cached() -> HostResources {
    {
        let guard = NVIDIA_CACHE.lock().unwrap_or_else(|err| err.into_inner());
        if let Some(entry) = guard.as_ref() {
            if entry.at.elapsed() < NVIDIA_PROBE_MIN_INTERVAL {
                return entry.sample.clone();
            }
        }
    }
    let mut sample = read_nvidia_uncached();
    if sample.gpu_util_percent.is_some() {
        sample.gpu_sampled_at_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).ok().map(|elapsed| elapsed.as_millis() as u64);
    }
    let mut guard = NVIDIA_CACHE.lock().unwrap_or_else(|err| err.into_inner());
    *guard = Some(NvidiaCacheEntry {
        sample: sample.clone(),
        at: Instant::now(),
    });
    sample
}

#[cfg(test)]
mod tests {
    use super::{
        append_decision, assess_host_pressure, cached_host_metrics, classify_pressure,
        classify_pressure_values, clear_host_metrics_cache_for_test, command_output_deadline,
        watchdog_should_persist_pressure,
        commit_headroom_decision, cpu_percent_from_cp_time, cpu_percent_from_stat,
        format_host_pressure_issue, macos_available_bytes, memory_percent_from_available_bytes,
        memory_percent_from_meminfo, parse_nvidia_smi, publish_host_metrics_cache, HostResources,
        PressureBand, TelemetryHealth,
        COMMIT_RESERVE_BYTES, HEAVY_MEDIA_BYTES, HOST_PROBE_TIMEOUT, TELEMETRY_STALE_MS,
    };
    use std::process::Command;
    use std::time::{Duration, Instant};

    #[test]
    fn watchdog_persists_when_disk_high_and_live_normal() {
        assert!(watchdog_should_persist_pressure(
            PressureBand::Normal,
            PressureBand::Normal,
            "high",
        ));
        assert!(watchdog_should_persist_pressure(
            PressureBand::Normal,
            PressureBand::Normal,
            "telemetry_unavailable",
        ));
        assert!(!watchdog_should_persist_pressure(
            PressureBand::Normal,
            PressureBand::Normal,
            "normal",
        ));
        assert!(!watchdog_should_persist_pressure(
            PressureBand::High,
            PressureBand::High,
            "high",
        ));
        assert!(watchdog_should_persist_pressure(
            PressureBand::Critical,
            PressureBand::Critical,
            "critical",
        ));
        assert!(watchdog_should_persist_pressure(
            PressureBand::High,
            PressureBand::Normal,
            "normal",
        ));
    }

    #[test]
    fn windows_cpu_path_must_not_spawn_powershell() {
        // Source guard: idle UI hang was tied to Get-CimInstance via powershell on
        // the host-metrics hot path concurrent with WebView2 init.
        let src = include_str!("resources.rs");
        let start = src
            .find("fn read_cpu_percent")
            .expect("read_cpu_percent missing");
        let cpu_fn = &src[start..start.saturating_add(900).min(src.len())];
        assert!(
            !cpu_fn.contains("powershell") && !cpu_fn.contains("Get-CimInstance"),
            "Windows CPU sampling must use GetSystemTimes, not PowerShell/WMI"
        );
        assert!(
            src.contains("fn windows_cpu_percent") && src.contains("GetSystemTimes"),
            "native GetSystemTimes helper required"
        );
    }

    #[test]
    fn host_metrics_hot_path_never_spawns_powershell() {
        // Founder P0: visible PowerShell console flash over Tippy during idle poll.
        let src = include_str!("resources.rs");
        let start = src
            .find("pub fn read_host_metrics")
            .expect("read_host_metrics missing");
        let end = src[start..]
            .find("\npub fn native_monitor_line")
            .map(|i| start + i)
            .unwrap_or(src.len());
        let body = &src[start..end];
        assert!(
            !body.contains("powershell") && !body.contains("Get-CimInstance"),
            "read_host_metrics must not shell out to PowerShell"
        );
        assert!(
            body.contains("read_nvidia_cached") && body.contains("read_cpu_percent"),
            "expected cached GPU + native CPU path"
        );
        let top = src
            .find("fn windows_top_process_snapshot")
            .map(|i| &src[i..i.saturating_add(2500).min(src.len())])
            .unwrap_or("");
        assert!(
            !top.contains("powershell") && top.contains("CreateToolhelp32Snapshot"),
            "top-process snapshot must be native Toolhelp32, not PowerShell"
        );
        assert!(
            src.contains("apply_create_no_window") && src.contains("NVIDIA_PROBE_MIN_INTERVAL"),
            "helper spawns must hide consoles and cache nvidia-smi"
        );
        let deadline = src
            .find("fn command_output_deadline")
            .map(|i| &src[i..i.saturating_add(600).min(src.len())])
            .unwrap_or("");
        assert!(
            deadline.contains("apply_create_no_window"),
            "command_output_deadline must always set CREATE_NO_WINDOW"
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_cpu_percent_samples_without_powershell() {
        use super::windows_cpu_percent;
        let _first = windows_cpu_percent();
        std::thread::sleep(Duration::from_millis(20));
        let second = windows_cpu_percent();
        assert!(
            second.is_some(),
            "second GetSystemTimes sample should yield a percent"
        );
        let value = second.unwrap();
        assert!((0.0..=100.0).contains(&value), "cpu percent out of range: {value}");
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_top_process_snapshot_is_native_and_nonempty() {
        use super::windows_top_process_snapshot;
        let snap = windows_top_process_snapshot(5);
        assert!(
            snap.starts_with("process_snapshot="),
            "unexpected snapshot prefix: {snap}"
        );
        assert!(
            !snap.contains("unavailable") || snap.contains('['),
            "native snapshot should not hard-fail on a healthy host: {snap}"
        );
    }

    #[test]
    fn host_probe_deadline_kills_wedged_command() {
        let command = if cfg!(windows) {
            let mut cmd = Command::new("powershell");
            cmd.args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Start-Sleep -Seconds 30",
            ]);
            cmd
        } else {
            let mut cmd = Command::new("sleep");
            cmd.arg("30");
            cmd
        };
        let started = Instant::now();
        let output = command_output_deadline(command, Duration::from_millis(400));
        assert!(output.is_none(), "wedged probe must time out");
        assert!(
            started.elapsed() < Duration::from_secs(8),
            "probe timeout must return promptly, took {:?}",
            started.elapsed()
        );
        assert!(HOST_PROBE_TIMEOUT >= Duration::from_secs(1));
    }

    #[test]
    fn memory_and_cpu_parsers_use_host_counters() {
        let mem = "MemTotal: 16000000 kB\nMemAvailable: 4000000 kB\n";
        let percent = memory_percent_from_meminfo(mem).unwrap();
        assert!((percent - 75.0).abs() < 0.01);
        let before = "cpu  10 0 10 80 0 0 0 0\n";
        let after = "cpu  20 0 20 100 0 0 0 0\n";
        let cpu = cpu_percent_from_stat(before, after).unwrap();
        assert!((cpu - 50.0).abs() < 0.01);
        let mac_before = "10 0 10 80 0";
        let mac_after = "20 0 20 100 0";
        let mac_cpu = cpu_percent_from_cp_time(mac_before, mac_after).unwrap();
        assert!((mac_cpu - 50.0).abs() < 0.01);
    }

    #[test]
    fn available_bytes_formula_matches_available_mb_not_free() {
        // 32 GiB total with ~20 GiB Available (T2 host-like) → ~37.5% used.
        let total = 32u64 * 1024 * 1024 * 1024;
        let available = 20u64 * 1024 * 1024 * 1024;
        let percent = memory_percent_from_available_bytes(total, available).unwrap();
        assert!((percent - 37.5).abs() < 0.01);
        assert_eq!(
            classify_pressure(Some(percent), Some(27.0), Some(20_480.0)),
            Some(PressureBand::Normal)
        );
        // "Free"/FreeVisibleMemorySize can look nearly empty while Available is healthy.
        let freeish = 64u64 * 1024 * 1024;
        let false_percent = memory_percent_from_available_bytes(total, freeish).unwrap();
        assert!(false_percent > 99.0);
        assert_eq!(
            classify_pressure(Some(false_percent), Some(false_percent), Some(64.0)),
            Some(PressureBand::Critical)
        );
    }

    #[test]
    fn macos_vm_stat_counts_inactive_and_purgeable_as_available() {
        let vm_stat = "\
Mach Virtual Memory Statistics: (page size of 4096 bytes)
Pages free:                                1000.
Pages active:                            500000.
Pages inactive:                          400000.
Pages speculative:                         2000.
Pages wired down:                        200000.
Pages purgeable:                          50000.
";
        let page_size = 4096u64;
        let available = macos_available_bytes(page_size, vm_stat);
        let expected_pages = 1000u64 + 2000 + 400000 + 50000;
        assert_eq!(available, expected_pages * page_size);
        let total = 16u64 * 1024 * 1024 * 1024;
        let percent = memory_percent_from_available_bytes(total, available).unwrap();
        assert!(
            percent < 92.0,
            "file cache must not look like critical used RAM: {percent}"
        );
        let free_only = macos_available_bytes(
            page_size,
            "Pages free: 1000.\nPages speculative: 0.\nPages inactive: 0.\nPages purgeable: 0.\n",
        );
        let false_percent = memory_percent_from_available_bytes(total, free_only).unwrap();
        assert!(false_percent > 99.0);
    }

    #[test]
    fn genuine_low_available_memory_still_triggers_critical() {
        let total = 32u64 * 1024 * 1024 * 1024;
        let available = 1024u64 * 1024 * 1024; // 1 GiB Available
        let percent = memory_percent_from_available_bytes(total, available).unwrap();
        assert!(percent > 92.0);
        assert_eq!(
            classify_pressure(Some(percent), Some(percent), Some(1024.0)),
            Some(PressureBand::Critical)
        );
        assert_eq!(
            classify_pressure(Some(50.0), Some(50.0), Some(1_000.0)),
            Some(PressureBand::Critical)
        );
        assert_eq!(
            classify_pressure(Some(50.0), Some(50.0), Some(2_000.0)),
            Some(PressureBand::High)
        );
    }

    #[test]
    fn missing_telemetry_never_defaults_to_normal() {
        assert_eq!(classify_pressure(None, Some(10.0), Some(8000.0)), None);
        assert_eq!(classify_pressure(Some(10.0), None, Some(8000.0)), None);
        assert_eq!(classify_pressure(Some(10.0), Some(10.0), None), None);
        assert!(!TelemetryHealth::Unavailable.allows_intensive());
        assert!(!TelemetryHealth::Stale.allows_intensive());
        assert!(TelemetryHealth::Ok.allows_intensive());
        let unmeasured = HostResources {
            cpu_percent: None,
            memory_percent: Some(10.0),
            gpu_util_percent: None, gpu_sampled_at_ms: None,
            vram_total_mb: None,
            vram_used_mb: None,
            encoder_util_percent: None,
            avail_phys_mb: Some(8000.0),
            commit_percent: Some(10.0),
            memory_measured: false,
        };
        assert_eq!(
            assess_host_pressure(&unmeasured),
            Err(TelemetryHealth::Unavailable)
        );
        let partial = HostResources {
            memory_measured: true,
            memory_percent: Some(36.0),
            commit_percent: None,
            avail_phys_mb: Some(20_000.0),
            ..unmeasured.clone()
        };
        // Windows requires mem + commit + avail. macOS requires mem + avail;
        // missing commit is expected (no pagefile sample).
        #[cfg(target_os = "windows")]
        assert_eq!(
            assess_host_pressure(&partial),
            Err(TelemetryHealth::Unavailable)
        );
        #[cfg(not(target_os = "windows"))]
        assert_eq!(assess_host_pressure(&partial), Ok(PressureBand::Normal));
        let missing_avail = HostResources {
            memory_measured: true,
            memory_percent: Some(36.0),
            commit_percent: None,
            avail_phys_mb: None,
            ..unmeasured.clone()
        };
        assert_eq!(
            assess_host_pressure(&missing_avail),
            Err(TelemetryHealth::Unavailable)
        );
        assert_eq!(
            format_host_pressure_issue("emergency stop — critical pressure", &missing_avail),
            "Tippy Guard emergency stop — critical pressure (mem 36% / avail not measured / commit not measured)."
        );
        let ok = HostResources {
            memory_measured: true,
            memory_percent: Some(36.0),
            commit_percent: Some(38.0),
            avail_phys_mb: Some(20_000.0),
            ..unmeasured.clone()
        };
        assert_eq!(assess_host_pressure(&ok), Ok(PressureBand::Normal));
    }

    #[test]
    fn nvidia_smi_na_does_not_invent_a_gpu() {
        let sample = parse_nvidia_smi("12, 8192, 1024, [N/A]\n");
        assert_eq!(sample.gpu_util_percent, Some(12.0));
        assert_eq!(sample.vram_total_mb, Some(8192.0));
        assert_eq!(sample.vram_used_mb, Some(1024.0));
        assert_eq!(sample.encoder_util_percent, None);
        let missing = parse_nvidia_smi("");
        assert_eq!(missing.gpu_util_percent, None);
    }

    #[test]
    fn resource_decisions_append_locally_and_reject_a_foreign_line() {
        let path = std::env::temp_dir().join(format!("tippy-resource-{}-test.jsonl", std::process::id()));
        let line = "{\"policy\":\"tippy.resource-monitor.v1\",\"phase\":\"suspended\"}";
        append_decision(&path, line).unwrap();
        let stored = std::fs::read_to_string(&path).unwrap();
        assert_eq!(stored, format!("{line}\n"));
        assert!(append_decision(&path, "hello").is_err());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn pressure_bands_use_headroom_before_critical() {
        assert_eq!(
            classify_pressure_values(50.0, 50.0, 8192.0),
            PressureBand::Normal
        );
        assert_eq!(
            classify_pressure_values(81.0, 50.0, 8192.0),
            PressureBand::Elevated
        );
        assert_eq!(
            classify_pressure_values(50.0, 50.0, 3000.0),
            PressureBand::Elevated
        );
        assert_eq!(
            classify_pressure_values(89.0, 50.0, 8192.0),
            PressureBand::High
        );
        assert_eq!(
            classify_pressure_values(93.0, 50.0, 8192.0),
            PressureBand::Critical
        );
        assert_eq!(
            classify_pressure_values(50.0, 50.0, 1000.0),
            PressureBand::Critical
        );
    }

    #[test]
    fn commit_headroom_gate_uses_file_plus_reserve() {
        assert!(HEAVY_MEDIA_BYTES >= 8_000_000_000);
        assert!(COMMIT_RESERVE_BYTES >= 8_000_000_000);
        let missing = commit_headroom_decision(37_000_000_000, None).unwrap_err();
        assert!(missing.contains("unavailable"));
        assert!(commit_headroom_decision(1_000, Some(COMMIT_RESERVE_BYTES + 2_000)).is_ok());
        let err = commit_headroom_decision(37_000_000_000, Some(10_000_000_000)).unwrap_err();
        assert!(err.contains("commit headroom"));
        assert!(err.contains("GB"));
    }

    #[test]
    fn cached_host_metrics_fail_closed_when_empty() {
        clear_host_metrics_cache_for_test();
        let sample = cached_host_metrics();
        assert!(!sample.memory_measured);
        assert!(sample.memory_percent.is_none());
        assert_eq!(
            assess_host_pressure(&sample),
            Err(TelemetryHealth::Unavailable)
        );
    }

    #[test]
    fn cached_host_metrics_returns_published_sample_within_ttl() {
        clear_host_metrics_cache_for_test();
        let published = HostResources {
            cpu_percent: Some(12.0),
            memory_percent: Some(40.0),
            gpu_util_percent: None, gpu_sampled_at_ms: None,
            vram_total_mb: None,
            vram_used_mb: None,
            encoder_util_percent: None,
            avail_phys_mb: Some(16_000.0),
            commit_percent: Some(42.0),
            memory_measured: true,
        };
        publish_host_metrics_cache(published.clone());
        let cached = cached_host_metrics();
        assert!(cached.memory_measured);
        assert_eq!(cached.memory_percent, Some(40.0));
        assert_eq!(cached.commit_percent, Some(42.0));
        assert_eq!(assess_host_pressure(&cached), Ok(PressureBand::Normal));
        clear_host_metrics_cache_for_test();
        let _ = TELEMETRY_STALE_MS;
    }
}

#[cfg(all(windows,feature="allocation-probe"))]
pub(crate) fn phase_tree(root:u32) -> Option<Vec<serde_json::Value>> {
    // Never log processes outside the desktop tree. Missing counters stay null.
    let mut entries=Vec::new();
    unsafe {
        let snap=CreateToolhelp32Snapshot(2,0);
        if snap.is_null() || snap as isize == -1 {return None;}
        let mut entry:ProcessEntry32W=std::mem::zeroed();
        entry.size=std::mem::size_of_val(&entry) as u32;
        let mut ok=Process32FirstW(snap,&mut entry);
        while ok!=0 {
            let n=entry.exe_file.iter().position(|v|*v==0).unwrap_or(entry.exe_file.len());
            entries.push((entry.process_id,entry.parent_process_id,String::from_utf16_lossy(&entry.exe_file[..n])));
            ok=Process32NextW(snap,&mut entry);
        }
        CloseHandle(snap);
    }
    let mut ids=std::collections::HashSet::from([root]);
    loop {
        let n=ids.len();
        for (pid,parent,_) in &entries {if ids.contains(parent){ids.insert(*pid);}}
        if n==ids.len(){break}
    }
    if !entries.iter().any(|x|x.0==root){return None}
    Some(entries.into_iter().filter(|x|ids.contains(&x.0)).map(|(pid,parent,name)|{
        let usage=unsafe{
            let handle=OpenProcess(0x1000,0,pid);
            if handle.is_null(){None}else{
                let mut c:ProcessMemoryCounters=std::mem::zeroed();
                c.cb=std::mem::size_of_val(&c) as u32;
                let ok=GetProcessMemoryInfo(handle,&mut c,c.cb);
                CloseHandle(handle);
                (ok!=0).then_some(c.pagefile_usage)
            }
        };
        serde_json::json!({"pid":pid,"parent":parent,"name":name,"privateBytes":usage})
    }).collect())
}

#[cfg(all(windows,feature="allocation-probe",test))]
#[test]
fn phase_snapshot_tracks_current_process() {
    let pid=std::process::id();
    let tree=phase_tree(pid).unwrap();
    assert!(tree.iter().any(|p|p["pid"]==pid && p["privateBytes"].as_u64().unwrap_or_default()>0));
}
