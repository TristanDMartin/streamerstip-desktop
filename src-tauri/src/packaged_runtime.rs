use std::{env, path::{Path, PathBuf}};

const REQUIRED: &[&str] = &[
    "bin/node.exe",
    "bin/ffmpeg.exe",
    "bin/ffprobe.exe",
    "python/speech/python.exe",
    "python/ocr/python.exe",
    "python/vision/python.exe",
    "engine/services/tippy-vod-scanner/src/cli.ts",
    "engine/services/tippy-vod-scanner/src/desktopAssembly.ts",
    "engine/services/tippy-vod-scanner/src/desktopDirector.ts",
];

fn runtime_root(executable: &Path) -> Option<PathBuf> {
    let runtime = executable.parent()?.join("tippy-runtime");
    REQUIRED.iter().all(|file| runtime.join(file).is_file()).then_some(runtime)
}

pub fn configure() {
    let Ok(executable) = env::current_exe() else { return; };
    let Some(runtime) = runtime_root(&executable) else { return; };
    let current_path = env::var_os("PATH").unwrap_or_default();
    let paths = std::iter::once(runtime.join("bin")).chain(env::split_paths(&current_path));
    let Ok(path) = env::join_paths(paths) else { return; };

    // Run before Tauri starts its worker threads.
    env::set_var("PATH", path);
    env::set_var("TIPPY_PACKAGED_RUNTIME", &runtime);
    env::set_var("TIPPY_STREAMERSTIP_REACT_ROOT", runtime.join("engine"));
    for (provider, directory) in [
        ("TIPPY_FASTER_WHISPER_PYTHON", "speech"),
        ("TIPPY_OCR_PYTHON", "ocr"),
        ("TIPPY_VISION_PYTHON", "vision"),
    ] {
        env::set_var(provider, runtime.join("python").join(directory).join("python.exe"));
    }
    env::set_var("HF_HOME", runtime.join("models/huggingface"));
    env::set_var("HUGGINGFACE_HUB_CACHE", runtime.join("models/huggingface/hub"));
    env::set_var("HF_HUB_OFFLINE", "1");
    env::set_var("TRANSFORMERS_OFFLINE", "1");
}



#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_only_a_complete_runtime_next_to_the_executable() {
        let directory = env::temp_dir().join(format!("tippy-runtime-test-{}", uuid::Uuid::new_v4()));
        let executable = directory.join("tippy-studio.exe");
        let runtime = directory.join("tippy-runtime");
        assert!(runtime_root(&executable).is_none());
        for name in REQUIRED {
            let path = runtime.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        assert_eq!(runtime_root(&executable), Some(runtime));
        std::fs::remove_dir_all(directory).unwrap();
    }
}
