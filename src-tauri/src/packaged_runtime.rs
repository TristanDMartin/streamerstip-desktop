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

#[cfg(windows)]
const PYTHON_SPEECH: &str = "python/speech/python.exe";
#[cfg(not(windows))]
const PYTHON_SPEECH: &str = "python/speech/bin/python";

#[cfg(windows)]
const PYTHON_OCR: &str = "python/ocr/python.exe";
#[cfg(not(windows))]
const PYTHON_OCR: &str = "python/ocr/bin/python";

#[cfg(windows)]
const PYTHON_VISION: &str = "python/vision/python.exe";
#[cfg(not(windows))]
const PYTHON_VISION: &str = "python/vision/bin/python";

fn required_files() -> [&'static str; 9] {
    [
        NODE_BIN,
        FFMPEG_BIN,
        FFPROBE_BIN,
        PYTHON_SPEECH,
        PYTHON_OCR,
        PYTHON_VISION,
        "engine/services/tippy-vod-scanner/src/cli.ts",
        "engine/services/tippy-vod-scanner/src/desktopAssembly.ts",
        "engine/services/tippy-vod-scanner/src/desktopDirector.ts",
    ]
}

fn runtime_root(executable: &Path) -> Option<PathBuf> {
    let runtime = executable.parent()?.join("tippy-runtime");
    required_files()
        .iter()
        .all(|file| runtime.join(file).is_file())
        .then_some(runtime)
}

fn python_provider_path(runtime: &Path, directory: &str) -> PathBuf {
    #[cfg(windows)]
    {
        runtime.join("python").join(directory).join("python.exe")
    }
    #[cfg(not(windows))]
    {
        runtime.join("python").join(directory).join("bin").join("python")
    }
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
        env::set_var(provider, python_provider_path(&runtime, directory));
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
        for name in required_files() {
            let path = runtime.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        assert_eq!(runtime_root(&executable), Some(runtime.clone()));
        let model = runtime.join("models/whisper/ggml-tiny.en.bin");
        std::fs::create_dir_all(model.parent().unwrap()).unwrap();
        std::fs::write(&model, b"model").unwrap();
        assert_eq!(whisper_model_from_runtime(&runtime), Some(model));
        std::fs::remove_dir_all(directory).unwrap();
    }
}
