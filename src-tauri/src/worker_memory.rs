use serde::Serialize;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkerMemorySample {
    pub elapsed_ms: u64,
    pub tree_rss_kb: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkerMemoryTrace {
    pub root_pid: u32,
    pub peak_tree_rss_kb: u64,
    pub sample_count: u32,
    pub samples: Vec<WorkerMemorySample>,
    pub note: String,
}

impl WorkerMemoryTrace {
    pub fn empty(root_pid: u32, note: impl Into<String>) -> Self {
        Self {
            root_pid,
            peak_tree_rss_kb: 0,
            sample_count: 0,
            samples: Vec::new(),
            note: note.into(),
        }
    }
}

/// Non-destructive RSS sampling for a worker tree (prepared instrumentation only).
pub fn trace_worker_memory<F>(root_pid: u32, interval: Duration, mut should_continue: F) -> WorkerMemoryTrace
where
    F: FnMut() -> bool,
{
    if root_pid == 0 {
        return WorkerMemoryTrace::empty(0, "missing_root_pid");
    }
    let mut peak = 0_u64;
    let mut samples = Vec::new();
    let started = Instant::now();
    while should_continue() {
        let rss = process_tree_rss_kb(root_pid);
        peak = peak.max(rss);
        samples.push(WorkerMemorySample {
            elapsed_ms: started.elapsed().as_millis() as u64,
            tree_rss_kb: rss,
        });
        std::thread::sleep(interval);
    }
    WorkerMemoryTrace {
        root_pid,
        peak_tree_rss_kb: peak,
        sample_count: samples.len() as u32,
        samples,
        note: "encoder_peak_rss_prepared".into(),
    }
}

fn process_tree_rss_kb(root_pid: u32) -> u64 {
    let mut total = process_rss_kb(root_pid);
    for child in child_pids(root_pid) {
        total = total.saturating_add(process_tree_rss_kb(child));
    }
    total
}

fn child_pids(pid: u32) -> Vec<u32> {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        let mut children = Vec::new();
        let task_root = format!("/proc/{pid}/task");
        let Ok(entries) = std::fs::read_dir(&task_root) else {
            return children;
        };
        for entry in entries.flatten() {
            let children_path = entry.path().join("children");
            let Ok(raw) = std::fs::read_to_string(children_path) else {
                continue;
            };
            for token in raw.split_whitespace() {
                if let Ok(child) = token.parse::<u32>() {
                    children.push(child);
                }
            }
        }
        children.sort_unstable();
        children.dedup();
        return children;
    }
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    {
        let _ = pid;
        Vec::new()
    }
}

fn process_rss_kb(pid: u32) -> u64 {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        let status = format!("/proc/{pid}/status");
        let Ok(raw) = std::fs::read_to_string(status) else {
            return 0;
        };
        for line in raw.lines() {
            if let Some(rest) = line.strip_prefix("VmRSS:") {
                let kb = rest.split_whitespace().next().unwrap_or("0");
                return kb.parse().unwrap_or(0);
            }
        }
        return 0;
    }
    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        let output = Command::new("ps")
            .args(["-o", "rss=", "-p", &pid.to_string()])
            .output()
            .ok();
        if let Some(output) = output {
            let text = String::from_utf8_lossy(&output.stdout);
            return text.trim().parse().unwrap_or(0);
        }
        0
    }
    #[cfg(all(not(any(target_os = "linux", target_os = "android")), not(target_os = "macos")))]
    {
        let _ = pid;
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;
    use std::time::Duration;

    fn spawn_short_sleeper() -> std::process::Child {
        #[cfg(windows)]
        {
            // Windows has no `sleep` binary; ping keeps a child alive for RSS sampling.
            Command::new("ping")
                .args(["-n", "3", "127.0.0.1"])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .expect("spawn windows sleeper")
        }
        #[cfg(not(windows))]
        {
            Command::new("sleep")
                .arg("2")
                .spawn()
                .expect("spawn sleep")
        }
    }

    #[test]
    fn traces_sleep_worker_without_stress() {
        let mut child = spawn_short_sleeper();
        let pid = child.id();
        let mut polls = 0;
        let trace = trace_worker_memory(pid, Duration::from_millis(120), || {
            polls += 1;
            polls < 3
        });
        let _ = child.kill();
        let _ = child.wait();
        assert_eq!(trace.root_pid, pid);
        assert!(trace.sample_count >= 2);
        assert_eq!(trace.note, "encoder_peak_rss_prepared");
        let _ = trace.peak_tree_rss_kb;
    }
}