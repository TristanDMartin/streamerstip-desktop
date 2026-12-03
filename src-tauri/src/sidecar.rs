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

fn jobs() -> &'static Mutex<HashMap<String, Running>> {
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn start(program: &str, args: &[String]) -> Result<String, String> {
    validate(program, args)?;
    let scanner = if args[2] == "job" {
        Some(crate::scanner_library::ScannerJob {
            source: args[4].clone().into(), root: args[6].clone().into(),
            owner: args[8].clone(), audio_track: args[14].parse().map_err(|_| "bad_desktop_job")?,
        })
    } else { None };
    let mut child = Command::new(program)
        .args(args)
        .env("HF_HUB_OFFLINE", "1")
        .env("TRANSFORMERS_OFFLINE", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "sidecar_failed".to_string())?;
    let mut stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    let progress = Arc::new(Mutex::new(None));
    let update = Arc::clone(&progress);
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if let Some(stage) = line.strip_prefix("progress ") {
                if let Ok(mut current) = update.lock() {
                    *current = Some(stage.chars().take(500).collect());
                }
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

pub fn cancel(id: &str) -> Result<(), String> {
    let mut map = jobs().lock().map_err(|_| "sidecar_busy".to_string())?;
    let mut running = map.remove(id).ok_or_else(|| "sidecar_missing".to_string())?;
    drop(map);
    terminate_tree(&mut running.child);
    Ok(())
}

pub(crate) fn terminate_tree(child: &mut Child) {
    #[cfg(windows)]
    if let Ok(root) = std::env::var("SystemRoot") {
        let taskkill = std::path::Path::new(&root).join("System32").join("taskkill.exe");
        let _ = Command::new(taskkill).args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    #[cfg(unix)]
    {
        let _ = Command::new("kill").args(["-KILL", "--", &format!("-{}", child.id())])
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    let _ = child.kill();
    let _ = child.wait();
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
        let options = &args[3..];
        if options.len() != 12 ||
            options[0] != "--file" || options[2] != "--out" || options[4] != "--owner" ||
            options[6] != "--desktop-local" || options[7] != "true" ||
            options[8] != "--consent" || options[9] != "creator_authorized_local_file" ||
            options[10] != "--audio-track" || options[11].parse::<u32>().is_err() ||
            options[5].trim().is_empty() ||
            !std::path::Path::new(&options[1]).is_absolute() || !std::path::Path::new(&options[3]).is_absolute()
        {
            return Err("bad_desktop_job".to_string());
        }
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

#[cfg(test)]
mod tests {
    use super::validate;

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
}
