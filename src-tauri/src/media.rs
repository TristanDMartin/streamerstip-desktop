use std::cell::RefCell;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;

use serde::{Deserialize, Serialize};

use crate::error::DesktopError;

/// System FFmpeg only. Encodes with the built-in MPEG-4 Part 2 encoder and native AAC.
/// This crate uses system FFmpeg. Playback proxies require its H.264 encoder.
const VIDEO_CODEC: &str = "mpeg4";
const AUDIO_CODEC: &str = "aac";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProbeInfo {
    pub duration_ms: u64,
    pub width: u32,
    pub height: u32,
    pub frame_rate: f64,
    pub video_codec: String,
    pub audio_codec: String,
    pub size_bytes: u64,
}

impl ProbeInfo {
    pub fn has_audio(&self) -> bool {
        !self.audio_codec.is_empty()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SceneSpan {
    pub start_ms: u64,
    pub end_ms: u64,
    #[serde(default)]
    pub thumbnail_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SilenceSpan {
    pub start_ms: u64,
    pub end_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub ready: bool,
    pub ffmpeg: bool,
    pub ffprobe: bool,
    pub message: String,
}

#[derive(Debug, thiserror::Error)]
pub enum MediaError {
    #[error("{0}")]
    Message(String),
    #[error("ffmpeg failed: {0}")]
    Ffmpeg(String),
    #[error("ffprobe failed: {0}")]
    Ffprobe(String),
}

impl From<MediaError> for DesktopError {
    fn from(value: MediaError) -> Self {
        DesktopError::Message(value.to_string())
    }
}

pub struct RenderSegment {
    pub path: PathBuf,
    pub start_ms: u64,
    pub end_ms: u64,
}

#[derive(Debug, Clone)]
pub struct ShortCaption {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

pub trait MediaEngine: Send + Sync {
    fn availability(&self) -> EngineStatus;
    fn probe(&self, path: &Path) -> Result<ProbeInfo, MediaError>;
    fn create_proxy(
        &self,
        input: &Path,
        output: &Path,
        duration_ms: u64,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError>;
    /// Bounded scrub window — never full-VOD. `window_ms` caps encoded length.
    fn create_preview_window(
        &self,
        input: &Path,
        output: &Path,
        start_ms: u64,
        window_ms: u64,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError>;
    fn extract_audio(&self, input: &Path, output: &Path) -> Result<(), MediaError>;
    fn extract_audio_with_progress(
        &self,
        input: &Path,
        output: &Path,
        duration_ms: u64,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError> {
        let _ = duration_ms;
        progress(0.01);
        let result = self.extract_audio(input, output);
        if result.is_ok() {
            progress(1.0);
        }
        result
    }
    fn trim(
        &self,
        input: &Path,
        output: &Path,
        start_ms: u64,
        end_ms: u64,
        has_audio: bool,
    ) -> Result<(), MediaError>;
    fn render_sequence(
        &self,
        segments: &[RenderSegment],
        output: &Path,
        has_audio: bool,
    ) -> Result<(), MediaError>;
    fn render_short(
        &self,
        segments: &[RenderSegment],
        captions: &[ShortCaption],
        vertical: bool,
        output: &Path,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError>;
    /// Shared-editorial H+V pair: default encodes twice; FFmpeg joins once.
    fn render_short_pair(
        &self,
        segments: &[RenderSegment],
        captions: &[ShortCaption],
        horizontal: &Path,
        vertical: &Path,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError> {
        self.render_short_pair_with_vertical_plan(
            segments,
            captions,
            horizontal,
            vertical,
            has_audio,
            progress,
            &VerticalShortPlan::default(),
        )
    }
    /// Same as render_short_pair but applies an Intelligent Director vertical plan.
    fn render_short_pair_with_vertical_plan(
        &self,
        segments: &[RenderSegment],
        captions: &[ShortCaption],
        horizontal: &Path,
        vertical: &Path,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
        plan: &VerticalShortPlan,
    ) -> Result<(), MediaError> {
        let _ = plan;
        self.render_short(
            segments,
            captions,
            false,
            horizontal,
            has_audio,
            &mut |value| progress(value * 0.5),
        )?;
        self.render_short(
            segments,
            captions,
            true,
            vertical,
            has_audio,
            &mut |value| progress(0.5 + value * 0.5),
        )
    }
    fn create_thumbnail(&self, input: &Path, output: &Path, at_ms: u64) -> Result<(), MediaError>;
    fn detect_scenes(&self, input: &Path, duration_ms: u64) -> Result<Vec<SceneSpan>, MediaError>;
    fn detect_silence(
        &self,
        input: &Path,
        duration_ms: u64,
    ) -> Result<Vec<SilenceSpan>, MediaError>;
    fn extract_speech(&self, input: &Path, output: &Path) -> Result<(), MediaError>;
    fn export_video(
        &self,
        input: &Path,
        output: &Path,
        duration_ms: u64,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError>;
}

#[derive(Debug, Default)]
pub struct FfmpegMediaEngine;

impl FfmpegMediaEngine {
    pub fn status() -> EngineStatus {
        let ffmpeg = binary_ok("ffmpeg");
        let ffprobe = binary_ok("ffprobe");
        if ffmpeg && ffprobe {
            return EngineStatus {
                ready: true,
                ffmpeg,
                ffprobe,
                message: "Using the system ffmpeg binary (MPEG-4 and AAC). No bundled GPL build."
                    .into(),
            };
        }
        EngineStatus {
            ready: false,
            ffmpeg,
            ffprobe,
            message: missing_ffmpeg_message(),
        }
    }
}

impl MediaEngine for FfmpegMediaEngine {
    fn availability(&self) -> EngineStatus {
        Self::status()
    }

    fn probe(&self, path: &Path) -> Result<ProbeInfo, MediaError> {
        require_binary("ffprobe")?;
        crate::guard::admit_media_spawn("ffprobe")
            .map_err(MediaError::Message)?;
        if !path.is_file() {
            return Err(MediaError::Message(format!(
                "video file was not found: {}",
                path.display()
            )));
        }
        let mut probe_cmd = media_command("ffprobe")?;
        probe_cmd
            .args([
                "-v",
                "error",
                "-probesize",
                "5M",
                "-analyzeduration",
                "10M",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
            ])
            .arg(path)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        crate::win_cmd::apply_create_no_window(&mut probe_cmd);
        let mut child = probe_cmd
            .spawn()
            .map_err(|err| MediaError::Ffprobe(err.to_string()))?;
        let pid = child.id();
        if let Err(err) = crate::sidecar::register_external_worker(pid) {
            let _ = child.kill();
            let _ = child.wait();
            crate::guard::record_containment_failure(&err);
            return Err(MediaError::Message(format!(
                "Tippy Guard refused ffprobe — containment unverified ({err})"
            )));
        }
        let output = child
            .wait_with_output()
            .map_err(|err| MediaError::Ffprobe(err.to_string()))?;
        crate::sidecar::unregister_external_worker(pid);
        if !output.status.success() {
            return Err(MediaError::Ffprobe(tail(&output.stderr)));
        }
        let value: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|err| MediaError::Ffprobe(err.to_string()))?;
        let size = fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
        parse_probe(&value, size)
    }

    fn create_proxy(
        &self,
        input: &Path,
        output: &Path,
        duration_ms: u64,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError> {
        let existing_is_valid = |path: &Path| {
            self.probe(path).is_ok_and(|probe| {
                probe.video_codec == "h264"
                    && probe.width > 0
                    && probe.height > 0
                    && (!has_audio || probe.has_audio())
                    && probe.duration_ms.abs_diff(duration_ms) <= 250
            })
        };
        if output.is_file() && existing_is_valid(output) {
            progress(1.0);
            return Ok(());
        }
        ensure_parent(output)?;
        let temporary =
            output.with_extension(format!("{}.partial.mp4", uuid::Uuid::new_v4().simple()));
        // DF-87: already-H.264 sources must not take a full-length re-encode just to enter /v/.
        let source = self.probe(input).ok();
        if source
            .as_ref()
            .is_some_and(|probe| can_stream_copy_preview_window(probe))
        {
            let args = playback_stream_copy_args(input, &temporary);
            let copied = run_ffmpeg(&args, duration_ms, progress).and_then(|()| {
                if !existing_is_valid(&temporary) {
                    return Err(MediaError::Message(
                        "The stream-copy playback file failed video or timing validation.".into(),
                    ));
                }
                fs::rename(&temporary, output).map_err(|err| MediaError::Message(err.to_string()))
            });
            if copied.is_ok() {
                return Ok(());
            }
            let _ = fs::remove_file(&temporary);
        }
        if !cfg!(windows) {
            let mut args = base_args(input);
            args.extend(["-vf".into(), "scale=w='min(iw,960)':h=-2".into()]);
            args.extend(encode_args(has_audio, 6));
            args.extend([
                "-movflags".into(),
                "+faststart".into(),
                temporary.display().to_string(),
            ]);
            let result = run_ffmpeg(&args, duration_ms, progress).and_then(|()| {
                fs::rename(&temporary, output).map_err(|err| MediaError::Message(err.to_string()))
            });
            if result.is_err() {
                let _ = fs::remove_file(&temporary);
            }
            return result;
        }
        let mut args = base_args(input);
        args.extend([
            "-map".into(),
            "0:v:0".into(),
            "-map".into(),
            "0:a?".into(),
            "-vf".into(),
            "scale=w='min(960,iw)':h='min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2".into(),
            "-c:v".into(),
            "h264_mf".into(),
            "-b:v".into(),
            "3000k".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "128k".into(),
            "-movflags".into(),
            "+faststart".into(),
            temporary.display().to_string(),
        ]);
        let result = run_ffmpeg(&args, duration_ms, progress).and_then(|()| {
            if !existing_is_valid(&temporary) {
                return Err(MediaError::Message(
                    "The playback copy failed video or timing validation.".into(),
                ));
            }
            fs::rename(&temporary, output).map_err(|err| MediaError::Message(err.to_string()))
        });
        if result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        result
    }

    fn create_preview_window(
        &self,
        input: &Path,
        output: &Path,
        start_ms: u64,
        window_ms: u64,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError> {
        let window_ms = window_ms.max(1_000);
        if output.is_file() {
            if let Ok(probe) = self.probe(output) {
                if probe.video_codec == "h264"
                    && probe.width > 0
                    && probe.duration_ms > 0
                    && probe.duration_ms <= window_ms.saturating_add(2_500)
                {
                    progress(1.0);
                    return Ok(());
                }
            }
        }
        ensure_parent(output)?;
        let temporary =
            output.with_extension(format!("{}.partial.mp4", uuid::Uuid::new_v4().simple()));
        let source = self.probe(input).ok();
        let prefer_copy = source
            .as_ref()
            .is_some_and(|probe| can_stream_copy_preview_window(probe));
        if prefer_copy {
            let args = preview_window_stream_copy_args(input, &temporary, start_ms, window_ms);
            let copied = run_ffmpeg(&args, window_ms, progress).and_then(|()| {
                fs::rename(&temporary, output).map_err(|err| MediaError::Message(err.to_string()))
            });
            if copied.is_ok() {
                return Ok(());
            }
            let _ = fs::remove_file(&temporary);
            // Fall through to bounded re-encode when copy fails (odd containers).
        }
        let args =
            preview_window_transcode_args(input, &temporary, start_ms, window_ms, has_audio);
        let result = run_ffmpeg(&args, window_ms, progress).and_then(|()| {
            fs::rename(&temporary, output).map_err(|err| MediaError::Message(err.to_string()))
        });
        if result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        result
    }

    fn extract_audio(&self, input: &Path, output: &Path) -> Result<(), MediaError> {
        self.extract_audio_with_progress(input, output, 0, &mut |_| {})
    }

    fn extract_audio_with_progress(
        &self,
        input: &Path,
        output: &Path,
        duration_ms: u64,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError> {
        let args = vec![
            "-y".into(),
            "-i".into(),
            input.display().to_string(),
            "-vn".into(),
            "-ac".into(),
            "1".into(),
            "-ar".into(),
            "8000".into(),
            "-c:a".into(),
            "pcm_s16le".into(),
            output.display().to_string(),
        ];
        ensure_parent(output)?;
        run_ffmpeg(&args, duration_ms, progress)
    }

    fn trim(
        &self,
        input: &Path,
        output: &Path,
        start_ms: u64,
        end_ms: u64,
        has_audio: bool,
    ) -> Result<(), MediaError> {
        if end_ms <= start_ms {
            return Err(MediaError::Message(
                "trim end must be after the start".into(),
            ));
        }
        let mut args = vec![
            "-y".into(),
            "-ss".into(),
            ms_to_seconds(start_ms),
            "-to".into(),
            ms_to_seconds(end_ms),
            "-i".into(),
            input.display().to_string(),
        ];
        args.extend(encode_args(has_audio, 5));
        args.push(output.display().to_string());
        ensure_parent(output)?;
        run_ffmpeg(&args, end_ms.saturating_sub(start_ms), &mut |_| {})
    }

    fn render_sequence(
        &self,
        segments: &[RenderSegment],
        output: &Path,
        has_audio: bool,
    ) -> Result<(), MediaError> {
        if segments.is_empty() {
            return Err(MediaError::Message(
                "a sequence needs at least one segment".into(),
            ));
        }
        ensure_parent(output)?;
        let scratch = output.with_extension("segments");
        let _ = fs::remove_dir_all(&scratch);
        fs::create_dir_all(&scratch).map_err(|err| MediaError::Message(err.to_string()))?;
        let mut list = String::new();
        for (index, segment) in segments.iter().enumerate() {
            let piece = scratch.join(format!("piece-{index}.mp4"));
            self.trim(
                &segment.path,
                &piece,
                segment.start_ms,
                segment.end_ms,
                has_audio,
            )?;
            list.push_str(&format!("file '{}'\n", piece.display()));
        }
        let list_path = scratch.join("list.txt");
        fs::write(&list_path, list).map_err(|err| MediaError::Message(err.to_string()))?;
        let mut args = vec![
            "-y".into(),
            "-f".into(),
            "concat".into(),
            "-safe".into(),
            "0".into(),
            "-i".into(),
            list_path.display().to_string(),
        ];
        args.extend(encode_args(has_audio, 5));
        args.push(output.display().to_string());
        let result = run_ffmpeg(&args, 0, &mut |_| {});
        let _ = fs::remove_dir_all(&scratch);
        result
    }

    fn render_short(
        &self,
        segments: &[RenderSegment],
        captions: &[ShortCaption],
        vertical: bool,
        output: &Path,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError> {
        if segments.is_empty() {
            return Err(MediaError::Message(
                "a Short needs at least one segment".into(),
            ));
        }
        ensure_parent(output)?;
        let scratch = output.with_extension("shortparts");
        let _ = fs::remove_dir_all(&scratch);
        fs::create_dir_all(&scratch).map_err(|err| MediaError::Message(err.to_string()))?;
        let fitted = VerticalShortPlan::default();
        let result = encode_short_variant(
            self,
            segments,
            captions,
            vertical,
            output,
            has_audio,
            &scratch,
            None,
            progress,
            if vertical { Some(&fitted) } else { None },
        );
        let _ = fs::remove_dir_all(&scratch);
        result
    }

    fn render_short_pair(
        &self,
        segments: &[RenderSegment],
        captions: &[ShortCaption],
        horizontal: &Path,
        vertical: &Path,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError> {
        self.render_short_pair_with_vertical_plan(
            segments,
            captions,
            horizontal,
            vertical,
            has_audio,
            progress,
            &VerticalShortPlan::default(),
        )
    }

    fn render_short_pair_with_vertical_plan(
        &self,
        segments: &[RenderSegment],
        captions: &[ShortCaption],
        horizontal: &Path,
        vertical: &Path,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
        plan: &VerticalShortPlan,
    ) -> Result<(), MediaError> {
        FfmpegMediaEngine::render_short_pair_with_plan(
            self,
            segments,
            captions,
            horizontal,
            vertical,
            has_audio,
            progress,
            plan,
        )
    }

    fn create_thumbnail(&self, input: &Path, output: &Path, at_ms: u64) -> Result<(), MediaError> {
        let args = vec![
            "-y".into(),
            "-ss".into(),
            ms_to_seconds(at_ms),
            "-i".into(),
            input.display().to_string(),
            "-frames:v".into(),
            "1".into(),
            output.display().to_string(),
        ];
        ensure_parent(output)?;
        run_ffmpeg(&args, 0, &mut |_| {})
    }

    fn detect_scenes(&self, input: &Path, duration_ms: u64) -> Result<Vec<SceneSpan>, MediaError> {
        // Bound decode cost: 1 fps sample instead of full native frame rate (e.g. 60fps VODs).
        let stderr = ffmpeg_stderr(&[
            "-i".into(),
            input.display().to_string(),
            "-filter:v".into(),
            "fps=1,select=gt(scene\\,0.30),showinfo".into(),
            "-an".into(),
            "-f".into(),
            "null".into(),
            "-".into(),
        ])?;
        Ok(build_scenes(parse_scene_times_ms(&stderr), duration_ms))
    }

    fn detect_silence(
        &self,
        input: &Path,
        duration_ms: u64,
    ) -> Result<Vec<SilenceSpan>, MediaError> {
        let stderr = ffmpeg_stderr(&[
            "-i".into(),
            input.display().to_string(),
            "-af".into(),
            "silencedetect=noise=-35dB:d=0.35".into(),
            "-f".into(),
            "null".into(),
            "-".into(),
        ])?;
        Ok(parse_silences(&stderr, duration_ms))
    }

    fn extract_speech(&self, input: &Path, output: &Path) -> Result<(), MediaError> {
        let args = vec![
            "-y".into(),
            "-i".into(),
            input.display().to_string(),
            "-vn".into(),
            "-ac".into(),
            "1".into(),
            "-ar".into(),
            "16000".into(),
            "-c:a".into(),
            "pcm_s16le".into(),
            output.display().to_string(),
        ];
        ensure_parent(output)?;
        run_ffmpeg(&args, 0, &mut |_| {})
    }

    fn export_video(
        &self,
        input: &Path,
        output: &Path,
        duration_ms: u64,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError> {
        let mut args = base_args(input);
        args.push("-vf".into());
        args.push("scale=w='min(iw,1280)':h=-2".into());
        args.extend(encode_args(has_audio, 3));
        args.extend(["-movflags".into(), "+faststart".into()]);
        args.push(output.display().to_string());
        ensure_parent(output)?;
        run_ffmpeg(&args, duration_ms, progress)
    }
}

pub fn waveform_peaks(path: &Path, buckets: usize) -> Result<Vec<f32>, MediaError> {
    let mut file = File::open(path).map_err(|err| MediaError::Message(err.to_string()))?;
    let mut header = [0u8; 12];
    file.read_exact(&mut header)
        .map_err(|err| MediaError::Message(err.to_string()))?;
    if &header[0..4] != b"RIFF" || &header[8..12] != b"WAVE" {
        return Err(MediaError::Message("audio file is not a WAV".into()));
    }
    let mut data_size = 0usize;
    let mut channels = 1u16;
    let mut bits = 16u16;
    loop {
        let mut chunk = [0u8; 8];
        if file.read_exact(&mut chunk).is_err() {
            break;
        }
        let size = u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]) as usize;
        let tag = &chunk[0..4];
        if tag == b"fmt " {
            let mut fmt = vec![0u8; size];
            file.read_exact(&mut fmt)
                .map_err(|err| MediaError::Message(err.to_string()))?;
            if fmt.len() >= 16 {
                channels = u16::from_le_bytes([fmt[2], fmt[3]]);
                bits = u16::from_le_bytes([fmt[14], fmt[15]]);
            }
        } else if tag == b"data" {
            data_size = size;
            break;
        } else {
            let mut skip = vec![0u8; size];
            file.read_exact(&mut skip)
                .map_err(|err| MediaError::Message(err.to_string()))?;
        }
    }
    if bits != 16 || channels == 0 || data_size < 2 {
        return Err(MediaError::Message(
            "waveform expects 16-bit PCM audio".into(),
        ));
    }
    let sample_count = data_size / 2 / channels as usize;
    let bucket_count = buckets.max(1);
    let per_bucket = (sample_count / bucket_count).max(1);
    let mut peaks = vec![0f32; bucket_count];
    let mut index = 0usize;
    let mut remaining = data_size;
    let mut buffer = [0u8; 4096];
    while remaining > 0 {
        let want = remaining.min(buffer.len());
        let read = file
            .read(&mut buffer[..want])
            .map_err(|err| MediaError::Message(err.to_string()))?;
        if read == 0 {
            break;
        }
        remaining = remaining.saturating_sub(read);
        let frames = read / 2 / channels as usize;
        for frame in 0..frames {
            let mut peak = 0i16;
            for channel in 0..channels as usize {
                let offset = (frame * channels as usize + channel) * 2;
                if offset + 1 >= read {
                    break;
                }
                let sample = i16::from_le_bytes([buffer[offset], buffer[offset + 1]]);
                peak = peak.max(sample.abs());
            }
            let bucket = (index / per_bucket).min(bucket_count - 1);
            let amplitude = peak as f32 / 32768.0;
            if amplitude > peaks[bucket] {
                peaks[bucket] = amplitude;
            }
            index += 1;
        }
    }
    Ok(peaks)
}

impl FfmpegMediaEngine {
    /// Shared-editorial H+V pair with an Intelligent Director vertical layout plan.
    pub fn render_short_pair_with_plan(
        &self,
        segments: &[RenderSegment],
        captions: &[ShortCaption],
        horizontal: &Path,
        vertical: &Path,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
        plan: &VerticalShortPlan,
    ) -> Result<(), MediaError> {
        if segments.is_empty() {
            return Err(MediaError::Message(
                "a Short needs at least one segment".into(),
            ));
        }
        ensure_parent(horizontal)?;
        ensure_parent(vertical)?;
        let scratch = horizontal.with_extension("shortpair");
        let _ = fs::remove_dir_all(&scratch);
        fs::create_dir_all(&scratch).map_err(|err| MediaError::Message(err.to_string()))?;
        let shared = prepare_short_source(self, segments, has_audio, &scratch, progress)?;
        let horizontal_result = encode_short_variant(
            self,
            segments,
            captions,
            false,
            horizontal,
            has_audio,
            &scratch,
            Some(&shared),
            &mut |value| progress(0.55 + value * 0.2),
            None,
        );
        if let Err(err) = horizontal_result {
            let _ = fs::remove_dir_all(&scratch);
            return Err(err);
        }
        let vertical_result = encode_short_variant(
            self,
            segments,
            captions,
            true,
            vertical,
            has_audio,
            &scratch,
            Some(&shared),
            &mut |value| progress(0.75 + value * 0.25),
            Some(plan),
        );
        let _ = fs::remove_dir_all(&scratch);
        vertical_result
    }

    fn join_segments(
        &self,
        segments: &[RenderSegment],
        output: &Path,
        has_audio: bool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), MediaError> {
        if segments.len() == 1 {
            let segment = &segments[0];
            return self.trim(
                &segment.path,
                output,
                segment.start_ms,
                segment.end_ms,
                has_audio,
            );
        }
        let scratch = output.with_extension("pieces");
        let _ = fs::remove_dir_all(&scratch);
        fs::create_dir_all(&scratch).map_err(|err| MediaError::Message(err.to_string()))?;
        let mut list = String::new();
        for (index, segment) in segments.iter().enumerate() {
            let piece = scratch.join(format!("piece-{index}.mp4"));
            self.trim(
                &segment.path,
                &piece,
                segment.start_ms,
                segment.end_ms,
                has_audio,
            )?;
            list.push_str(&format!("file '{}'\n", piece.display()));
            progress((index as f64 + 1.0) / segments.len() as f64 * 0.6);
        }
        let list_path = scratch.join("list.txt");
        fs::write(&list_path, list).map_err(|err| MediaError::Message(err.to_string()))?;
        let mut args = vec![
            "-y".into(),
            "-f".into(),
            "concat".into(),
            "-safe".into(),
            "0".into(),
            "-i".into(),
            list_path.display().to_string(),
        ];
        args.extend(encode_args(has_audio, 5));
        args.push(output.display().to_string());
        let result = run_ffmpeg(&args, 0, &mut |_| {});
        let _ = fs::remove_dir_all(&scratch);
        result
    }
}

fn caption_font() -> Option<PathBuf> {
    const CANDIDATES: &[&str] = &[
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\segoeui.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ];
    CANDIDATES
        .iter()
        .map(PathBuf::from)
        .find(|path| path.is_file())
}

fn escape_filter_path(path: &Path) -> String {
    // Quote + escape so Windows drive colons survive FFmpeg filter option parsing.
    let escaped = path
        .display()
        .to_string()
        .replace('\\', "/")
        .replace('\'', "\\'")
        .replace(':', "\\:");
    format!("'{escaped}'")
}

fn ffmpeg_thread_limit() -> usize {
    if let Ok(raw) = std::env::var("TIPPY_FFMPEG_THREADS") {
        if let Ok(parsed) = raw.trim().parse::<usize>() {
            return parsed.clamp(1, 2);
        }
    }
    let profile = std::env::var("TIPPY_RESOURCE_PROFILE")
        .unwrap_or_default()
        .to_ascii_lowercase();
    match profile.as_str() {
        "lightweight" | "automatic" => 1,
        _ => 2,
    }
}

fn base_args(input: &Path) -> Vec<String> {
    vec![
        "-y".into(),
        "-threads".into(),
        ffmpeg_thread_limit().to_string(),
        "-i".into(),
        input.display().to_string(),
    ]
}

fn encode_args(has_audio: bool, quality: u8) -> Vec<String> {
    let mut args = vec![
        "-c:v".into(),
        VIDEO_CODEC.into(),
        "-q:v".into(),
        quality.to_string(),
    ];
    if has_audio {
        args.extend([
            "-c:a".into(),
            AUDIO_CODEC.into(),
            "-b:a".into(),
            "128k".into(),
        ]);
    } else {
        args.push("-an".into());
    }
    args
}

/// H.264 + AAC (or silent) sources can be windowed with stream-copy (DF-87).
fn can_stream_copy_preview_window(probe: &ProbeInfo) -> bool {
    let video = probe.video_codec.to_ascii_lowercase();
    if video != "h264" && video != "avc1" {
        return false;
    }
    if !probe.has_audio() {
        return true;
    }
    let audio = probe.audio_codec.to_ascii_lowercase();
    audio == "aac" || audio == "mp3"
}

/// Keyframe-aware copy: `-ss` before `-i`, then `-c copy` (no re-encode).
fn preview_window_stream_copy_args(
    input: &Path,
    temporary: &Path,
    start_ms: u64,
    window_ms: u64,
) -> Vec<String> {
    vec![
        "-y".into(),
        "-ss".into(),
        ms_to_seconds(start_ms),
        "-i".into(),
        input.display().to_string(),
        "-t".into(),
        ms_to_seconds(window_ms),
        "-map".into(),
        "0:v:0".into(),
        "-map".into(),
        "0:a?".into(),
        "-c".into(),
        "copy".into(),
        "-avoid_negative_ts".into(),
        "make_zero".into(),
        "-movflags".into(),
        "+faststart".into(),
        temporary.display().to_string(),
    ]
}

/// Full-file stream copy into dataDir playback cache (external H.264 → `/v/`).
fn playback_stream_copy_args(input: &Path, temporary: &Path) -> Vec<String> {
    vec![
        "-y".into(),
        "-i".into(),
        input.display().to_string(),
        "-map".into(),
        "0:v:0".into(),
        "-map".into(),
        "0:a?".into(),
        "-c".into(),
        "copy".into(),
        "-movflags".into(),
        "+faststart".into(),
        temporary.display().to_string(),
    ]
}

fn preview_window_transcode_args(
    input: &Path,
    temporary: &Path,
    start_ms: u64,
    window_ms: u64,
    has_audio: bool,
) -> Vec<String> {
    let mut args = vec![
        "-y".into(),
        "-ss".into(),
        ms_to_seconds(start_ms),
        "-i".into(),
        input.display().to_string(),
        "-t".into(),
        ms_to_seconds(window_ms),
        "-map".into(),
        "0:v:0".into(),
        "-map".into(),
        "0:a?".into(),
        "-vf".into(),
        "scale=w='min(960,iw)':h='min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2".into(),
    ];
    if cfg!(windows) {
        args.extend([
            "-c:v".into(),
            "h264_mf".into(),
            "-b:v".into(),
            "2500k".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "128k".into(),
        ]);
    } else {
        args.extend(encode_args(has_audio, 6));
    }
    args.extend([
        "-movflags".into(),
        "+faststart".into(),
        temporary.display().to_string(),
    ]);
    args
}

enum ShortSource {
    /// Multi-segment join already materialised to playback-ready intermediate.
    Joined(PathBuf),
    /// Single segment: final encode seeks the source (skips mpeg4 join pass).
    Direct {
        path: PathBuf,
        start_ms: u64,
        end_ms: u64,
    },
}

fn prepare_short_source(
    engine: &FfmpegMediaEngine,
    segments: &[RenderSegment],
    has_audio: bool,
    scratch: &Path,
    progress: &mut dyn FnMut(f64),
) -> Result<ShortSource, MediaError> {
    if segments.len() == 1 {
        let segment = &segments[0];
        progress(0.5);
        return Ok(ShortSource::Direct {
            path: segment.path.clone(),
            start_ms: segment.start_ms,
            end_ms: segment.end_ms,
        });
    }
    let intermediate = scratch.join("joined.mp4");
    engine.join_segments(segments, &intermediate, has_audio, progress)?;
    Ok(ShortSource::Joined(intermediate))
}

fn short_input_args(source: &ShortSource) -> Vec<String> {
    match source {
        ShortSource::Joined(path) => base_args(path),
        ShortSource::Direct {
            path,
            start_ms,
            end_ms,
        } => vec![
            "-y".into(),
            "-ss".into(),
            ms_to_seconds(*start_ms),
            "-to".into(),
            ms_to_seconds(*end_ms),
            "-i".into(),
            path.display().to_string(),
        ],
    }
}

fn short_duration_ms(segments: &[RenderSegment]) -> u64 {
    segments
        .iter()
        .map(|segment| segment.end_ms.saturating_sub(segment.start_ms))
        .sum()
}

/// Vertical Short framing plan. Uncertain/absent facecam → fitted (letterbox), never center-crop.
#[derive(Debug, Clone, PartialEq)]
pub enum VerticalShortLayout {
    Fitted,
    GameplayFacecam,
    Reaction,
    Split,
    Blurred,
}

#[derive(Debug, Clone, PartialEq)]
pub struct VerticalShortPlan {
    pub layout: VerticalShortLayout,
    /// Ratio crop `x,y,w,h` in 0..1 when a reliable facecam exists.
    pub facecam: Option<(f64, f64, f64, f64)>,
    pub gameplay: Option<(f64, f64, f64, f64)>,
    pub facecam_stack: Option<String>,
    pub camera_shape: Option<String>,
}

impl Default for VerticalShortPlan {
    fn default() -> Self {
        Self {
            layout: VerticalShortLayout::Fitted,
            facecam: None,
            gameplay: None,
            facecam_stack: None,
            camera_shape: None,
        }
    }
}

/// Conservative 9:16 letterbox — preserves facecam and gameplay; never center-crops.
pub fn fitted_vertical_vf() -> String {
    "scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1"
        .into()
}

fn ratio_crop(rect: (f64, f64, f64, f64)) -> String {
    format!(
        "crop=iw*{:.6}:ih*{:.6}:iw*{:.6}:ih*{:.6}",
        rect.2, rect.3, rect.0, rect.1
    )
}

fn even_dim(value: f64) -> i64 {
    let rounded = value.round().max(2.0) as i64;
    if rounded % 2 == 0 {
        rounded
    } else {
        rounded - 1
    }
}

/// Gameplay-focus overlay width fraction (0.35–0.50), adapted to source crop size.
pub fn facecam_overlay_width(cam: (f64, f64, f64, f64)) -> f64 {
    let source_share = cam.2.max(cam.3);
    let target: f64 = if source_share < 0.22 {
        0.46
    } else if source_share > 0.38 {
        0.38
    } else {
        0.42
    };
    target.clamp(0.35_f64, 0.5_f64)
}

/// Build vertical video filters from Intelligent Director layout intelligence.
pub fn vertical_video_filters(plan: &VerticalShortPlan) -> (bool, String) {
    let cover = "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1";
    let fit = fitted_vertical_vf();
    match plan.layout {
        VerticalShortLayout::Fitted | VerticalShortLayout::Blurred if plan.facecam.is_none() => {
            if matches!(plan.layout, VerticalShortLayout::Blurred) {
                return (
                    true,
                    format!(
                        "[0:v]split=2[bg][fg];[bg]{cover},boxblur=20:2[blur];[fg]scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[game];[blur][game]overlay=(W-w)/2:(H-h)/2[vout]"
                    ),
                );
            }
            (false, fit)
        }
        // Reaction / balanced split: ~35% camera / 65% gameplay; no complement over-zoom.
        VerticalShortLayout::Reaction | VerticalShortLayout::Split => {
            let Some(cam) = plan.facecam else {
                return (false, fit);
            };
            let face_h = even_dim(1280.0 * 0.35);
            let game_h = even_dim(1280.0 - face_h as f64);
            let face_first = plan.facecam_stack.as_deref() != Some("bottom");
            let stack_inputs = if face_first { "[face][game]" } else { "[game][face]" };
            (
                true,
                format!(
                    "[0:v]split=2[base][cam];[base]scale=720:{game_h}:force_original_aspect_ratio=increase,crop=720:{game_h},setsar=1[game];[cam]{},scale=720:{face_h}:force_original_aspect_ratio=increase,crop=720:{face_h},setsar=1[face];{stack_inputs}vstack=inputs=2[vout]",
                    ratio_crop(cam)
                ),
            )
        }
        VerticalShortLayout::GameplayFacecam | VerticalShortLayout::Fitted | VerticalShortLayout::Blurred => {
            let Some(cam) = plan.facecam else {
                return (false, fit);
            };
            let face_w = even_dim(720.0 * facecam_overlay_width(cam));
            let margin = ((720.0_f64 * 0.03).round() as i64).max(0);
            let overlay_x = if cam.0 >= 0.5 {
                format!("main_w-overlay_w-{margin}")
            } else {
                format!("{margin}")
            };
            let overlay_y = if cam.1 >= 0.5 {
                format!("main_h-overlay_h-{margin}")
            } else {
                format!("{margin}")
            };
            // Letterboxed full-frame gameplay — preserve natural proportions (no cover over-zoom).
            (
                true,
                format!(
                    "[0:v]split=2[base][cam];[base]{fit}[game];[cam]{},scale={face_w}:-2,setsar=1[face];[game][face]overlay=x={overlay_x}:y={overlay_y}:format=auto[vout]",
                    ratio_crop(cam)
                ),
            )
        }
    }
}

fn caption_drawtext(
    font: &Path,
    text_path: &Path,
    start_ms: u64,
    end_ms: u64,
) -> String {
    let start = start_ms as f64 / 1000.0;
    let end = end_ms as f64 / 1000.0;
    format!(
        "drawtext=fontfile={}:textfile={}:expansion=none:fontsize=42:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=12:x=(w-text_w)/2:y=h-text_h-200:enable='between(t\\,{start:.3}\\,{end:.3})'",
        escape_filter_path(font),
        escape_filter_path(text_path),
    )
}

fn write_caption_files(
    captions: &[ShortCaption],
    vertical: bool,
    scratch: &Path,
) -> Result<Vec<(usize, std::path::PathBuf)>, MediaError> {
    let mut written = Vec::new();
    for (index, caption) in captions.iter().enumerate() {
        if caption.end_ms <= caption.start_ms || caption.text.trim().is_empty() {
            continue;
        }
        let text_path = scratch.join(format!(
            "cap-{index}-{}.txt",
            if vertical { "v" } else { "h" }
        ));
        fs::write(&text_path, caption.text.trim())
            .map_err(|err| MediaError::Message(err.to_string()))?;
        written.push((index, text_path));
    }
    Ok(written)
}

fn build_short_filters(
    captions: &[ShortCaption],
    vertical: bool,
    scratch: &Path,
    plan: Option<&VerticalShortPlan>,
) -> Result<(bool, String, Option<String>), MediaError> {
    let font = caption_font();
    let caption_files = if font.is_some() {
        write_caption_files(captions, vertical, scratch)?
    } else {
        Vec::new()
    };
    if !vertical {
        let mut parts = Vec::new();
        if let Some(font) = font.as_ref() {
            for (index, path) in &caption_files {
                let caption = &captions[*index];
                parts.push(caption_drawtext(font, path, caption.start_ms, caption.end_ms));
            }
        }
        return Ok((false, parts.join(","), None));
    }
    let active = plan.cloned().unwrap_or_default();
    let (complex, video) = vertical_video_filters(&active);
    if !complex {
        let mut parts = vec![video];
        if let Some(font) = font.as_ref() {
            for (index, path) in &caption_files {
                let caption = &captions[*index];
                parts.push(caption_drawtext(font, path, caption.start_ms, caption.end_ms));
            }
        }
        return Ok((false, parts.join(","), None));
    }
    let mut chain = video;
    let mut label = "vout".to_string();
    if let Some(font) = font.as_ref() {
        for (cap_i, (index, path)) in caption_files.iter().enumerate() {
            let caption = &captions[*index];
            let next = format!("vcap{cap_i}");
            chain.push(';');
            chain.push_str(&format!(
                "[{label}]{}[{next}]",
                caption_drawtext(font, path, caption.start_ms, caption.end_ms)
            ));
            label = next;
        }
    }
    let map_label = if label == "vout" {
        "vout".to_string()
    } else {
        chain.push_str(&format!(";[{label}]format=yuv420p[vout]"));
        "vout".to_string()
    };
    Ok((true, chain, Some(map_label)))
}

fn encode_short_variant(
    engine: &FfmpegMediaEngine,
    segments: &[RenderSegment],
    captions: &[ShortCaption],
    vertical: bool,
    output: &Path,
    has_audio: bool,
    scratch: &Path,
    shared: Option<&ShortSource>,
    progress: &mut dyn FnMut(f64),
    plan: Option<&VerticalShortPlan>,
) -> Result<(), MediaError> {
    let owned = match shared {
        Some(_) => None,
        None => Some(prepare_short_source(engine, segments, has_audio, scratch, progress)?),
    };
    let source = shared.or(owned.as_ref()).expect("short source");
    let (filter_complex, filters, map_label) =
        build_short_filters(captions, vertical, scratch, plan)?;
    // Always re-encode through the Director playback path so finished shorts
    // open without a separate Prepare Playback click.
    let mut args = short_input_args(source);
    if !filters.is_empty() {
        if filter_complex {
            args.push("-filter_complex".into());
            args.push(filters);
            args.push("-map".into());
            args.push(format!("[{}]", map_label.unwrap_or_else(|| "vout".into())));
            if has_audio {
                args.push("-map".into());
                args.push("0:a?".into());
            }
        } else {
            args.push("-vf".into());
            args.push(filters);
        }
    }
    args.extend(playback_encode_args(has_audio));
    args.push(output.display().to_string());
    run_ffmpeg(&args, short_duration_ms(segments), progress)
}

/// Playback-compatible encode shared with Director proxies.
/// Windows uses Media Foundation H.264; elsewhere keeps LGPL mpeg4+AAC.
fn playback_encode_args(has_audio: bool) -> Vec<String> {
    if cfg!(windows) {
        let mut args = vec![
            "-c:v".into(),
            "h264_mf".into(),
            "-b:v".into(),
            "4M".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-movflags".into(),
            "+faststart".into(),
        ];
        if has_audio {
            args.extend([
                "-c:a".into(),
                AUDIO_CODEC.into(),
                "-b:a".into(),
                "128k".into(),
            ]);
        } else {
            args.push("-an".into());
        }
        return args;
    }
    let mut args = encode_args(has_audio, 5);
    args.extend(["-movflags".into(), "+faststart".into()]);
    args
}

thread_local! {
    static ACTIVE_CANCEL: RefCell<Option<Arc<AtomicBool>>> = const { RefCell::new(None) };
}

pub fn with_cancel<T>(flag: Arc<AtomicBool>, work: impl FnOnce() -> T) -> T {
    ACTIVE_CANCEL.with(|slot| *slot.borrow_mut() = Some(flag));
    let result = work();
    ACTIVE_CANCEL.with(|slot| *slot.borrow_mut() = None);
    result
}

fn cancel_requested() -> bool {
    ACTIVE_CANCEL.with(|slot| {
        slot.borrow()
            .as_ref()
            .map(|flag| flag.load(Ordering::Relaxed))
            .unwrap_or(false)
    })
}

fn run_ffmpeg(
    args: &[String],
    duration_ms: u64,
    progress: &mut dyn FnMut(f64),
) -> Result<(), MediaError> {
    require_binary("ffmpeg")?;
    assert_lgpl_args(args)?;
    let kind = if args.iter().any(|arg| arg == "-frames:v" || arg.contains("scale="))
        && args.iter().any(|arg| arg.ends_with(".png") || arg.ends_with(".jpg"))
    {
        "thumbnail"
    } else if args.iter().any(|arg| arg.contains("proxy") || arg == "h264_mf") {
        "create_proxy"
    } else if args.iter().any(|arg| arg == "pcm_s16le") {
        "extract_audio"
    } else {
        "ffmpeg"
    };
    crate::guard::admit_media_spawn(kind).map_err(MediaError::Message)?;
    let mut command_args = vec![
        "-hide_banner".to_string(),
        "-threads".into(),
        ffmpeg_thread_limit().to_string(),
        "-progress".into(),
        "pipe:1".into(),
        "-nostats".into(),
    ];
    command_args.extend(args.iter().cloned());
    let mut ffmpeg_cmd = media_command("ffmpeg")?;
    ffmpeg_cmd
        .args(&command_args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::win_cmd::apply_create_no_window(&mut ffmpeg_cmd);
    let mut child = ffmpeg_cmd
        .spawn()
        .map_err(|err| MediaError::Ffmpeg(err.to_string()))?;
    let pid = child.id();
    if let Err(err) = crate::sidecar::register_external_worker(pid) {
        terminate_ffmpeg(pid);
        let _ = child.kill();
        let _ = child.wait();
        crate::guard::record_containment_failure(&err);
        return Err(MediaError::Message(format!(
            "Tippy Guard refused ffmpeg — containment unverified ({err})"
        )));
    }
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| MediaError::Ffmpeg("ffmpeg returned no progress stream".into()))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| MediaError::Ffmpeg("ffmpeg returned no error stream".into()))?;
    let err_handle = thread::spawn(move || {
        let mut text = String::new();
        let mut reader = BufReader::new(stderr);
        let _ = reader.read_to_string(&mut text);
        text
    });
    let reader = BufReader::new(stdout);
    for line in reader.lines() {
        if cancel_requested() {
            terminate_ffmpeg(pid);
            break;
        }
        let line = line.map_err(|err| MediaError::Ffmpeg(err.to_string()))?;
        if let Some(rest) = line.strip_prefix("out_time_ms=") {
            if let Ok(raw) = rest.parse::<u64>() {
                if duration_ms > 0 {
                    let elapsed_ms = if raw > duration_ms.saturating_mul(10) {
                        raw / 1000
                    } else {
                        raw
                    };
                    let fraction = elapsed_ms as f64 / duration_ms as f64;
                    progress(fraction.clamp(0.0, 0.99));
                }
            }
        }
        if line == "progress=end" {
            progress(1.0);
        }
    }
    let status = child
        .wait()
        .map_err(|err| MediaError::Ffmpeg(err.to_string()))?;
    crate::sidecar::unregister_external_worker(pid);
    let err_text = err_handle.join().unwrap_or_default();
    if cancel_requested() {
        return Err(MediaError::Message("cancelled".into()));
    }
    if !status.success() {
        return Err(MediaError::Ffmpeg(tail(err_text.as_bytes())));
    }
    Ok(())
}

fn terminate_ffmpeg(pid: u32) {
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
            .args(["-TERM", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = pid;
}

fn assert_lgpl_args(args: &[String]) -> Result<(), MediaError> {
    if args
        .iter()
        .any(|arg| arg == "libx264" || arg.contains("enable-gpl"))
    {
        return Err(MediaError::Message(
            "refusing a GPL encoder path. Tippy uses the built-in mpeg4 encoder.".into(),
        ));
    }
    Ok(())
}

fn parse_probe(value: &serde_json::Value, size_fallback: u64) -> Result<ProbeInfo, MediaError> {
    let streams = value["streams"]
        .as_array()
        .ok_or_else(|| MediaError::Ffprobe("ffprobe returned no streams".into()))?;
    let video = streams
        .iter()
        .find(|stream| stream["codec_type"] == "video")
        .ok_or_else(|| MediaError::Ffprobe("file has no video stream".into()))?;
    let audio = streams
        .iter()
        .find(|stream| stream["codec_type"] == "audio");
    let duration_s = value["format"]["duration"]
        .as_str()
        .and_then(|text| text.parse::<f64>().ok())
        .or_else(|| {
            video["duration"]
                .as_str()
                .and_then(|text| text.parse::<f64>().ok())
        })
        .unwrap_or(0.0);
    let size_bytes = value["format"]["size"]
        .as_str()
        .and_then(|text| text.parse::<u64>().ok())
        .unwrap_or(size_fallback);
    Ok(ProbeInfo {
        duration_ms: (duration_s * 1000.0).round() as u64,
        width: video["width"].as_u64().unwrap_or(0) as u32,
        height: video["height"].as_u64().unwrap_or(0) as u32,
        frame_rate: parse_ratio(video["r_frame_rate"].as_str().unwrap_or("0/1")),
        video_codec: video["codec_name"]
            .as_str()
            .unwrap_or("unknown")
            .to_string(),
        audio_codec: audio
            .and_then(|stream| stream["codec_name"].as_str())
            .unwrap_or("")
            .to_string(),
        size_bytes,
    })
}

fn parse_ratio(value: &str) -> f64 {
    let mut parts = value.split('/');
    let numer = parts
        .next()
        .and_then(|part| part.parse::<f64>().ok())
        .unwrap_or(0.0);
    let denom = parts
        .next()
        .and_then(|part| part.parse::<f64>().ok())
        .unwrap_or(1.0);
    if denom == 0.0 {
        0.0
    } else {
        numer / denom
    }
}

fn ms_to_seconds(ms: u64) -> String {
    format!("{:.3}", ms as f64 / 1000.0)
}

fn ensure_parent(path: &Path) -> Result<(), MediaError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| MediaError::Message(err.to_string()))?;
    }
    Ok(())
}

fn ffmpeg_stderr(args: &[String]) -> Result<String, MediaError> {
    require_binary("ffmpeg")?;
    assert_lgpl_args(args)?;
    let kind = if args.iter().any(|arg| arg.contains("scene")) {
        "detect_scenes"
    } else if args.iter().any(|arg| arg.contains("silence")) {
        "detect_silence"
    } else {
        "ffmpeg"
    };
    crate::guard::admit_media_spawn(kind).map_err(MediaError::Message)?;
    let mut command_args = vec![
        "-hide_banner".to_string(),
        "-y".into(),
        "-threads".into(),
        ffmpeg_thread_limit().to_string(),
    ];
    command_args.extend(args.iter().cloned());
    let mut ffmpeg_cmd = media_command("ffmpeg")?;
    ffmpeg_cmd
        .args(&command_args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    crate::win_cmd::apply_create_no_window(&mut ffmpeg_cmd);
    let mut child = ffmpeg_cmd
        .spawn()
        .map_err(|err| MediaError::Ffmpeg(err.to_string()))?;
    let pid = child.id();
    if let Err(err) = crate::sidecar::register_external_worker(pid) {
        terminate_ffmpeg(pid);
        let _ = child.kill();
        let _ = child.wait();
        crate::guard::record_containment_failure(&err);
        return Err(MediaError::Message(format!(
            "Tippy Guard refused ffmpeg — containment unverified ({err})"
        )));
    }
    let stderr = child.stderr.take();
    let status = child.wait().map_err(|err| MediaError::Ffmpeg(err.to_string()))?;
    crate::sidecar::unregister_external_worker(pid);
    if cancel_requested() {
        terminate_ffmpeg(pid);
        return Err(MediaError::Message("cancelled".into()));
    }
    let err_text = stderr
        .map(|pipe| {
            let mut text = String::new();
            let _ = BufReader::new(pipe).read_to_string(&mut text);
            text
        })
        .unwrap_or_default();
    if !status.success() {
        return Err(MediaError::Ffmpeg(tail(err_text.as_bytes())));
    }
    Ok(err_text)
}

pub fn parse_scene_times_ms(stderr: &str) -> Vec<u64> {
    let mut times = Vec::new();
    for line in stderr.lines() {
        let Some(index) = line.find("pts_time:") else {
            continue;
        };
        let token = line[index + "pts_time:".len()..]
            .split_whitespace()
            .next()
            .unwrap_or("");
        if let Ok(seconds) = token.parse::<f64>() {
            times.push((seconds * 1000.0).round() as u64);
        }
    }
    times.sort_unstable();
    times.dedup();
    times
}

pub fn build_scenes(mut cuts_ms: Vec<u64>, duration_ms: u64) -> Vec<SceneSpan> {
    if !cuts_ms.contains(&0) {
        cuts_ms.insert(0, 0);
    }
    cuts_ms.sort_unstable();
    cuts_ms.dedup();
    if duration_ms > 0 {
        cuts_ms.retain(|time| *time < duration_ms);
    }
    if cuts_ms.is_empty() {
        cuts_ms.push(0);
    }
    cuts_ms
        .iter()
        .enumerate()
        .filter_map(|(index, start)| {
            let end = cuts_ms
                .get(index + 1)
                .copied()
                .unwrap_or(duration_ms.max(*start));
            if end <= *start && duration_ms > 0 {
                return None;
            }
            Some(SceneSpan {
                start_ms: *start,
                end_ms: end,
                thumbnail_path: None,
            })
        })
        .collect()
}

pub fn parse_silences(stderr: &str, duration_ms: u64) -> Vec<SilenceSpan> {
    let mut spans = Vec::new();
    let mut open = None;
    for line in stderr.lines() {
        if let Some(value) = line.split("silence_start:").nth(1) {
            open = Some(seconds_token(value));
        }
        if let Some(value) = line.split("silence_end:").nth(1) {
            let end = seconds_token(value);
            if let Some(start) = open.take() {
                if end > start {
                    spans.push(SilenceSpan {
                        start_ms: start,
                        end_ms: end,
                    });
                }
            }
        }
    }
    if let Some(start) = open {
        if duration_ms > start {
            spans.push(SilenceSpan {
                start_ms: start,
                end_ms: duration_ms,
            });
        }
    }
    spans
}

fn seconds_token(value: &str) -> u64 {
    let token = value
        .split(|character: char| character == '|' || character.is_whitespace())
        .find(|token| !token.is_empty())
        .unwrap_or("0");
    let seconds = token.parse::<f64>().unwrap_or(0.0);
    (seconds * 1000.0).round() as u64
}

fn media_binary_candidates(name: &str) -> Vec<PathBuf> {
    let mut out = vec![PathBuf::from(name)];
    if cfg!(target_os = "macos") {
        out.push(PathBuf::from(format!("/usr/local/bin/{name}")));
        out.push(PathBuf::from(format!("/opt/homebrew/bin/{name}")));
        out.push(PathBuf::from(format!("/opt/local/bin/{name}")));
    }
    out
}

fn media_binary_version_ok(path: &Path) -> bool {
    let mut cmd = Command::new(path);
    cmd.arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    crate::win_cmd::apply_create_no_window(&mut cmd);
    cmd.status()
        .map(|status| status.success())
        .unwrap_or(false)
}

fn resolved_media_binary(name: &str) -> Option<PathBuf> {
    media_binary_candidates(name)
        .into_iter()
        .find(|path| media_binary_version_ok(path))
}

fn media_command(name: &str) -> Result<Command, MediaError> {
    let path = resolved_media_binary(name).ok_or_else(|| {
        MediaError::Message(format!("{name} was not found. {}", missing_ffmpeg_hint()))
    })?;
    Ok(Command::new(path))
}

fn binary_ok(name: &str) -> bool {
    resolved_media_binary(name).is_some()
}

fn require_binary(name: &str) -> Result<(), MediaError> {
    if binary_ok(name) {
        return Ok(());
    }
    Err(MediaError::Message(format!(
        "{name} was not found. {}",
        missing_ffmpeg_hint()
    )))
}

fn missing_ffmpeg_message() -> String {
    format!(
        "FFmpeg was not found. {}. Tippy calls that system binary and does not ship a GPL build.",
        missing_ffmpeg_hint()
    )
}

fn missing_ffmpeg_hint() -> &'static str {
    if cfg!(target_os = "macos") {
        "Install FFmpeg (includes ffprobe), for example `brew install ffmpeg`"
    } else if cfg!(target_os = "windows") {
        "Install FFmpeg (includes ffprobe) and keep ffmpeg/ffprobe on PATH"
    } else {
        "Install the apt package `ffmpeg` (it includes ffprobe)"
    }
}

#[cfg(test)]
pub fn render_color_bars(output: &Path) -> Result<(), MediaError> {
    if let Some(parent) = output.parent() {
        fs::create_dir_all(parent).map_err(|err| MediaError::Message(err.to_string()))?;
    }
    let mut bars_cmd = media_command("ffmpeg")?;
    bars_cmd
        .args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=duration=2:size=320x180:rate=24",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=2",
            "-c:v",
            "mpeg4",
            "-q:v",
            "6",
            "-c:a",
            "aac",
            "-shortest",
        ])
        .arg(output)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    crate::win_cmd::apply_create_no_window(&mut bars_cmd);
    let status = bars_cmd
        .status()
        .map_err(|err| MediaError::Ffmpeg(err.to_string()))?;
    if status.success() {
        Ok(())
    } else {
        Err(MediaError::Ffmpeg(
            "could not render the color-bar sample".into(),
        ))
    }
}

fn tail(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let trimmed = text.trim();
    let start = trimmed.len().saturating_sub(500);
    trimmed[start..].to_string()
}

pub fn write_pcm16_wav(path: &Path, samples: &[i16]) -> Result<(), MediaError> {
    let data_bytes = samples.len() * 2;
    let mut bytes = Vec::with_capacity(44 + data_bytes);
    bytes.extend(b"RIFF");
    bytes.extend_from_slice(&(36 + data_bytes as u32).to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend_from_slice(&16u32.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&8000u32.to_le_bytes());
    bytes.extend_from_slice(&(8000u32 * 2).to_le_bytes());
    bytes.extend_from_slice(&2u16.to_le_bytes());
    bytes.extend_from_slice(&16u16.to_le_bytes());
    bytes.extend(b"data");
    bytes.extend_from_slice(&(data_bytes as u32).to_le_bytes());
    for sample in samples {
        bytes.extend_from_slice(&sample.to_le_bytes());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| MediaError::Message(err.to_string()))?;
    }
    let mut file = File::create(path).map_err(|err| MediaError::Message(err.to_string()))?;
    file.write_all(&bytes)
        .map_err(|err| MediaError::Message(err.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_media_binary_candidates_include_homebrew_paths() {
        let names = media_binary_candidates("ffprobe");
        assert_eq!(names[0], PathBuf::from("ffprobe"));
        if cfg!(target_os = "macos") {
            assert!(names.iter().any(|path| path.ends_with("usr/local/bin/ffprobe")));
            assert!(names.iter().any(|path| path.ends_with("opt/homebrew/bin/ffprobe")));
        }
    }

    #[test]
    fn vertical_default_is_fitted_not_center_crop() {
        let plan = VerticalShortPlan::default();
        let (complex, filter) = vertical_video_filters(&plan);
        assert!(!complex);
        assert!(filter.contains("force_original_aspect_ratio=decrease"));
        assert!(filter.contains("pad=720:1280"));
        assert!(!filter.contains("force_original_aspect_ratio=increase"));
    }

    #[test]
    fn vertical_facecam_layouts_keep_overlay_and_forbid_bare_center_crop() {
        let top_right = VerticalShortPlan {
            layout: VerticalShortLayout::Reaction,
            facecam: Some((0.5, 0.0, 0.5, 0.5)),
            gameplay: Some((0.0, 0.0, 0.5, 1.0)),
            ..Default::default()
        };
        let (complex, filter) = vertical_video_filters(&top_right);
        assert!(complex);
        // Reaction uses ~35/65 split, not face-fill blur.
        assert!(filter.contains("vstack=inputs=2"));
        assert!(filter.contains("scale=720:448"));
        assert!(filter.contains("scale=720:832"));
        let top_left = VerticalShortPlan {
            layout: VerticalShortLayout::GameplayFacecam,
            facecam: Some((0.0, 0.0, 0.28, 0.28)),
            gameplay: Some((0.5, 0.0, 0.5, 1.0)),
            ..Default::default()
        };
        let (_, gameplay) = vertical_video_filters(&top_left);
        assert!(gameplay.contains("split=2"));
        assert!(gameplay.contains("overlay"));
        // Overlay width in 35–50% band; letterboxed full-frame gameplay (no cover over-zoom).
        assert!(gameplay.contains("scale=302:-2") || gameplay.contains("scale=300:-2"));
        assert!(gameplay.contains("force_original_aspect_ratio=decrease"));
        assert!(gameplay.contains("pad=720:1280"));
        assert!(!gameplay.contains("crop=iw*0.500000"));
        let none = VerticalShortPlan {
            layout: VerticalShortLayout::Fitted,
            facecam: None,
            gameplay: None,
            ..Default::default()
        };
        let (_, fitted) = vertical_video_filters(&none);
        assert_eq!(fitted, fitted_vertical_vf());
    }

    #[test]
    fn facecam_overlay_width_stays_within_gameplay_band() {
        assert!((facecam_overlay_width((0.7, 0.0, 0.18, 0.2)) - 0.46).abs() < 0.001);
        assert!((facecam_overlay_width((0.6, 0.0, 0.3, 0.3)) - 0.42).abs() < 0.001);
        assert!((facecam_overlay_width((0.5, 0.0, 0.45, 0.4)) - 0.38).abs() < 0.001);
        let width = facecam_overlay_width((0.7, 0.0, 0.25, 0.25));
        assert!(width >= 0.35 && width <= 0.5);
    }

    #[test]
    fn encoder_args_stay_on_the_lgpl_path() {
        let args = encode_args(true, 5);
        assert!(args.iter().any(|arg| arg == "mpeg4"));
        assert!(args.iter().any(|arg| arg == "aac"));
        assert!(assert_lgpl_args(&args).is_ok());
        let banned = vec!["libx264".to_string()];
        assert!(assert_lgpl_args(&banned).is_err());
    }

    #[test]
    fn waveform_peaks_follow_the_loudest_sample() {
        let dir = std::env::temp_dir().join(format!("tippy-wav-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("tone.wav");
        let mut samples = vec![0i16; 160];
        samples[10] = 16000;
        write_pcm16_wav(&path, &samples).unwrap();
        let peaks = waveform_peaks(&path, 4).unwrap();
        assert_eq!(peaks.len(), 4);
        assert!(peaks.iter().copied().fold(0f32, f32::max) > 0.4);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn ffmpeg_pipeline_on_color_bars() {
        let status = FfmpegMediaEngine::status();
        assert!(status.ready, "{}", status.message);
        let dir =
            std::env::temp_dir().join(format!("tippy-ffmpeg-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let source = dir.join("bars.mp4");
        super::render_color_bars(&source).unwrap();
        let original = fs::read(&source).unwrap();
        let engine = FfmpegMediaEngine;
        let probe = engine.probe(&source).unwrap();
        assert!(probe.duration_ms >= 1500);
        assert!(probe.width > 0 && probe.height > 0);
        assert!(!probe.video_codec.is_empty());
        let proxy = dir.join("proxy.mp4");
        engine
            .create_proxy(
                &source,
                &proxy,
                probe.duration_ms,
                probe.has_audio(),
                &mut |_| {},
            )
            .unwrap();
        assert!(proxy.metadata().unwrap().len() > 0);
        let audio = dir.join("audio.wav");
        engine.extract_audio(&source, &audio).unwrap();
        let peaks = waveform_peaks(&audio, 32).unwrap();
        assert!(peaks.iter().any(|peak| *peak > 0.0));
        let thumb = dir.join("thumb.png");
        engine.create_thumbnail(&source, &thumb, 400).unwrap();
        assert!(thumb.metadata().unwrap().len() > 32);
        let trimmed = dir.join("trim.mp4");
        engine
            .trim(&source, &trimmed, 200, 1200, probe.has_audio())
            .unwrap();
        let exported = dir.join("export.mp4");
        engine
            .export_video(
                &source,
                &exported,
                probe.duration_ms,
                probe.has_audio(),
                &mut |_| {},
            )
            .unwrap();
        engine
            .render_sequence(
                &[RenderSegment {
                    path: source.clone(),
                    start_ms: 0,
                    end_ms: 800,
                }],
                &dir.join("sequence.mp4"),
                probe.has_audio(),
            )
            .unwrap();
        assert_eq!(fs::read(&source).unwrap(), original);
        let scenes = engine.detect_scenes(&source, probe.duration_ms).unwrap();
        assert!(!scenes.is_empty());
        let silences = engine.detect_silence(&audio, probe.duration_ms).unwrap();
        assert!(silences.is_empty() || silences.iter().all(|span| span.end_ms > span.start_ms));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn vertical_short_is_playback_compatible_and_portrait() {
        let status = FfmpegMediaEngine::status();
        assert!(status.ready, "{}", status.message);
        let dir =
            std::env::temp_dir().join(format!("tippy-short-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let source = dir.join("bars.mp4");
        render_color_bars(&source).unwrap();
        let engine = FfmpegMediaEngine;
        let output = dir.join("short.mp4");
        engine
            .render_short(
                &[RenderSegment {
                    path: source,
                    start_ms: 0,
                    end_ms: 1_200,
                }],
                &[ShortCaption {
                    start_ms: 100,
                    end_ms: 900,
                    text: "Clutch moment".into(),
                }],
                true,
                &output,
                true,
                &mut |_| {},
            )
            .unwrap();
        let probe = engine.probe(&output).unwrap();
        let expected_codec = if cfg!(windows) { "h264" } else { "mpeg4" };
        assert_eq!(probe.video_codec, expected_codec);
        assert_eq!(probe.audio_codec, "aac");
        assert_eq!(probe.width, 720);
        assert_eq!(probe.height, 1280);
        assert!(probe.duration_ms > 400);
        assert!(output.metadata().unwrap().len() > 0);
        let _ = fs::remove_dir_all(dir);
    }

    /// Windows `h264_mf` can flake under concurrent cargo-test load (MF encoder
    /// busy / truncated stderr). Solo runs pass. Retry once; still fail hard on
    /// the second attempt so real encoder regressions stay visible.
    #[test]
    fn horizontal_and_vertical_shorts_share_duration() {
        let status = FfmpegMediaEngine::status();
        assert!(status.ready, "{}", status.message);
        let dir = std::env::temp_dir().join(format!(
            "tippy-short-sync-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let source = dir.join("bars.mp4");
        render_color_bars(&source).unwrap();
        let engine = FfmpegMediaEngine;
        let captions = [ShortCaption {
            start_ms: 100,
            end_ms: 900,
            text: "Shared edit".into(),
        }];
        let segments = [RenderSegment {
            path: source.clone(),
            start_ms: 0,
            end_ms: 1_200,
        }];
        let horizontal = dir.join("horizontal.mp4");
        let vertical = dir.join("vertical.mp4");
        let mut last_err: Option<MediaError> = None;
        for attempt in 0..2 {
            let _ = fs::remove_file(&horizontal);
            let _ = fs::remove_file(&vertical);
            match engine
                .render_short(&segments, &captions, false, &horizontal, true, &mut |_| {})
                .and_then(|()| {
                    engine.render_short(
                        &segments,
                        &captions,
                        true,
                        &vertical,
                        true,
                        &mut |_| {},
                    )
                }) {
                Ok(()) => {
                    last_err = None;
                    break;
                }
                Err(err) => {
                    last_err = Some(err);
                    if attempt == 0 {
                        // Quarantine path: one quiet retry for intermittent h264_mf.
                        std::thread::sleep(std::time::Duration::from_millis(200));
                        continue;
                    }
                }
            }
        }
        if let Some(err) = last_err {
            panic!(
                "horizontal/vertical short encode failed after retry \
                 (likely Windows h264_mf contention under parallel cargo test, \
                 not a duration-logic defect): {err:?}"
            );
        }
        let h = engine.probe(&horizontal).unwrap();
        let v = engine.probe(&vertical).unwrap();
        let expected_codec = if cfg!(windows) { "h264" } else { "mpeg4" };
        assert_eq!(h.video_codec, expected_codec);
        assert_eq!(v.video_codec, expected_codec);
        assert_eq!(h.audio_codec, "aac");
        assert_eq!(v.audio_codec, "aac");
        assert!((h.duration_ms as i64 - v.duration_ms as i64).abs() < 250);
        assert_eq!(v.width, 720);
        assert_eq!(v.height, 1280);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn scene_and_silence_parsers_keep_timestamps() {
        let times = parse_scene_times_ms("n: 0 pts_time:0.8 duration\nn: 1 pts_time:2.5");
        let scenes = build_scenes(times, 4_000);
        assert_eq!(scenes[0].start_ms, 0);
        assert_eq!(scenes[1].start_ms, 800);
        assert_eq!(scenes[1].end_ms, 2_500);
        assert_eq!(scenes[2].end_ms, 4_000);
        let silences = parse_silences(
            "[silencedetect] silence_start: 0.5\n[silencedetect] silence_end: 1.25 | silence_duration: 0.75",
            3_000,
        );
        assert_eq!(silences[0].start_ms, 500);
        assert_eq!(silences[0].end_ms, 1_250);
    }

    #[test]
    fn stream_copy_preview_window_prefers_h264_aac() {
        let ok = ProbeInfo {
            duration_ms: 300_476,
            width: 1920,
            height: 1080,
            frame_rate: 60.0,
            video_codec: "h264".into(),
            audio_codec: "aac".into(),
            size_bytes: 1_300_000_000,
        };
        assert!(can_stream_copy_preview_window(&ok));
        let hevc = ProbeInfo {
            video_codec: "hevc".into(),
            ..ok.clone()
        };
        assert!(!can_stream_copy_preview_window(&hevc));
        let args = preview_window_stream_copy_args(
            Path::new(r"E:\media\in.mp4"),
            Path::new(r"E:\media\out.partial.mp4"),
            90_000,
            30_000,
        );
        assert!(args.windows(2).any(|w| w[0] == "-ss" && w[1] == "90.000"));
        assert!(args.windows(2).any(|w| w[0] == "-c" && w[1] == "copy"));
        let ss_at = args.iter().position(|a| a == "-ss").unwrap();
        let input_at = args.iter().position(|a| a == "-i").unwrap();
        assert!(ss_at < input_at, "-ss must precede -i for keyframe seek");
    }
}
