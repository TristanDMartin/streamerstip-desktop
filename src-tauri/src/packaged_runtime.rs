use std::{
    env,
    path::{Path, PathBuf},
};

#[cfg(windows)]
const NODE_BIN: &str = "bin/node.exe";
#[cfg(not(windows))]
const NODE_BIN: &str = "bin/node";

#[cfg(windows)]
const FFMPEG_BIN: &str = "bin/ffmpeg.exe";
#[cfg(not(windows))]
const FFMPEG_BIN: &str = "bin/ffmpeg";

#[cfg(windows)]
const FFPROBE_BIN: &str = "bin/ffprobe.exe";
#[cfg(not(windows))]
const FFPROBE_BIN: &str = "bin/ffprobe";

fn python_provider_candidates(directory: &str) -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        vec![
            PathBuf::from("python").join(directory).join("python.exe"),
            PathBuf::from("python")
                .join(directory)
                .join("Scripts")
                .join("python.exe"),
        ]
    }
    #[cfg(not(windows))]
    {
        vec![
            PathBuf::from("python").join(directory).join("bin").join("python"),
            PathBuf::from("python").join(directory).join("python"),
        ]
    }
}

fn required_relative_files() -> [&'static str; 6] {
    [
        NODE_BIN,
        FFMPEG_BIN,
        FFPROBE_BIN,
        "engine/services/tippy-vod-scanner/src/cli.ts",
        "engine/services/tippy-vod-scanner/src/desktopAssembly.ts",
        "engine/services/tippy-vod-scanner/src/desktopDirector.ts",
    ]
}

fn runtime_root(executable: &Path) -> Option<PathBuf> {
    let runtime = executable.parent()?.join("tippy-runtime");
    let core_ok = required_relative_files()
        .iter()
        .all(|file| runtime.join(file).is_file());
    let providers_ok = ["speech", "ocr", "vision"]
        .iter()
        .all(|directory| python_provider_path(&runtime, directory).is_some());
    (core_ok && providers_ok).then_some(runtime)
}

fn python_provider_path(runtime: &Path, directory: &str) -> Option<PathBuf> {
    python_provider_candidates(directory)
        .into_iter()
        .map(|relative| runtime.join(relative))
        .find(|path| path.is_file())
}

pub fn configure() {
    let Ok(executable) = env::current_exe() else {
        return;
    };
    let Some(runtime) = runtime_root(&executable) else {
        return;
    };
    let current_path = env::var_os("PATH").unwrap_or_default();
    let paths = std::iter::once(runtime.join("bin")).chain(env::split_paths(&current_path));
    let Ok(path) = env::join_paths(paths) else {
        return;
    };
    // Run before Tauri starts its worker threads.
    env::set_var("PATH", path);
    env::set_var("TIPPY_PACKAGED_RUNTIME", &runtime);
    env::set_var("TIPPY_STREAMERSTIP_REACT_ROOT", runtime.join("engine"));
    for (provider, directory) in [
        ("TIPPY_FASTER_WHISPER_PYTHON", "speech"),
        ("TIPPY_OCR_PYTHON", "ocr"),
        ("TIPPY_VISION_PYTHON", "vision"),
    ] {
        if let Some(path) = python_provider_path(&runtime, directory) {
            env::set_var(provider, path);
        }
    }
    env::set_var("HF_HOME", runtime.join("models/huggingface"));
    env::set_var("HUGGINGFACE_HUB_CACHE", runtime.join("models/huggingface/hub"));
    env::set_var("HF_HUB_OFFLINE", "1");
    env::set_var("TRANSFORMERS_OFFLINE", "1");
    // Scout / Shorts local transcription (whisper.cpp), same stack as speech.rs.
    // tippy-runtime/bin is already first on PATH; prefer packaged model automatically.
    let whisper_model = runtime.join("models/whisper/ggml-tiny.en.bin");
    if whisper_model.is_file() && env::var_os("TIPPY_WHISPER_MODEL").is_none() {
        env::set_var("TIPPY_WHISPER_MODEL", &whisper_model);
    }
}

#[cfg(test)]
pub fn whisper_model_from_runtime(runtime: &Path) -> Option<PathBuf> {
    let model = runtime.join("models/whisper/ggml-tiny.en.bin");
    model.is_file().then_some(model)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_executable(directory: &Path) -> PathBuf {
        #[cfg(windows)]
        {
            directory.join("tippy-studio.exe")
        }
        #[cfg(not(windows))]
        {
            directory.join("tippy-studio")
        }
    }

    #[test]
    fn discovers_only_a_complete_runtime_next_to_the_executable() {
        let directory = env::temp_dir().join(format!("tippy-runtime-test-{}", uuid::Uuid::new_v4()));
        let executable = sample_executable(&directory);
        let runtime = directory.join("tippy-runtime");
        assert!(runtime_root(&executable).is_none());
        for name in required_relative_files() {
            let path = runtime.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        for directory_name in ["speech", "ocr", "vision"] {
            let path = runtime
                .join("python")
                .join(directory_name)
                .join("Scripts")
                .join("python.exe");
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "").unwrap();
        }
        assert_eq!(runtime_root(&executable), Some(runtime.clone()));
        let model = runtime.join("models/whisper/ggml-tiny.en.bin");
        std::fs::create_dir_all(model.parent().unwrap()).unwrap();
        std::fs::write(&model, b"model").unwrap();
        assert_eq!(whisper_model_from_runtime(&runtime), Some(model));
        std::fs::remove_dir_all(directory).unwrap();
    }
}
