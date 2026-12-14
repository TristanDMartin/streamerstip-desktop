//! On-disk LRU for bounded preview windows (matches TS `previewWindowCache`).
//! Cap 3 prepared windows; short recordings keep a single `preview_window.mp4`.

use std::path::{Path, PathBuf};

use crate::project::{MediaAsset, PreviewWindowEntry};
use crate::runtime::PREVIEW_WINDOW_MS;

/// Cap prepared windows retained on disk (3 covers a 5 min / 120 s smoke).
pub const PREVIEW_WINDOW_CACHE_CAP: usize = 3;

pub fn preview_window_file_name(start_ms: u64, source_duration_ms: u64) -> String {
    if source_duration_ms <= PREVIEW_WINDOW_MS {
        "preview_window.mp4".into()
    } else {
        format!("preview_window_v2_{start_ms}.mp4")
    }
}

/// Old offset windows can present the preceding keyframe as time zero.
/// Drop only their references. Never delete a source or a saved project here.
pub fn invalidate_legacy_offsets(media: &mut MediaAsset) {
    let stale = |path: &str, start: u64| {
        start != 0 && Path::new(path).file_name().and_then(|s| s.to_str())
            == Some(format!("preview_window_{start}.mp4").as_str())
    };
    media.preview_windows.retain(|w| !stale(&w.path, w.window_start_ms));
    if media.preview_path.as_deref().is_some_and(|p| stale(p, media.preview_window_start_ms)) {
        media.preview_path = None;
    }
}

pub fn preview_window_output_path(
    folder: &Path,
    start_ms: u64,
    source_duration_ms: u64,
) -> PathBuf {
    folder.join(preview_window_file_name(start_ms, source_duration_ms))
}

pub fn window_covers(source_ms: u64, window_start_ms: u64, window_ms: u64) -> bool {
    source_ms >= window_start_ms && source_ms < window_start_ms.saturating_add(window_ms)
}

pub fn lookup_cached_window<'a>(
    media: &'a MediaAsset,
    source_ms: u64,
    window_ms: u64,
) -> Option<&'a PreviewWindowEntry> {
    media.preview_windows.iter().find(|entry| {
        Path::new(&entry.path).is_file()
            && window_covers(source_ms, entry.window_start_ms, window_ms)
    })
}

/// Legacy single-slot hit when `preview_windows` is empty but `preview_path` covers.
pub fn legacy_preview_covers(media: &MediaAsset, source_ms: u64, window_ms: u64) -> bool {
    media
        .preview_path
        .as_ref()
        .is_some_and(|path| Path::new(path).is_file())
        && window_covers(source_ms, media.preview_window_start_ms, window_ms)
}

pub fn activate_cached_window(media: &mut MediaAsset, window_start_ms: u64, now_ms: u64) -> bool {
    let Some(index) = media
        .preview_windows
        .iter()
        .position(|entry| entry.window_start_ms == window_start_ms)
    else {
        return false;
    };
    if !Path::new(&media.preview_windows[index].path).is_file() {
        return false;
    }
    media.preview_windows[index].last_used_at_ms = now_ms;
    media.preview_path = Some(media.preview_windows[index].path.clone());
    media.preview_window_start_ms = window_start_ms;
    true
}

/// Upsert a finished window, optionally activate it, then evict beyond cap (deletes files).
pub fn install_preview_window(
    media: &mut MediaAsset,
    path: PathBuf,
    start_ms: u64,
    now_ms: u64,
    activate: bool,
    cap: usize,
) -> Vec<PathBuf> {
    let path_str = path.display().to_string();
    let start = start_ms;
    media
        .preview_windows
        .retain(|entry| entry.window_start_ms != start);
    media.preview_windows.push(PreviewWindowEntry {
        window_start_ms: start,
        path: path_str.clone(),
        last_used_at_ms: now_ms,
    });
    if activate {
        media.preview_path = Some(path_str);
        media.preview_window_start_ms = start;
    }
    evict_overflow(media, cap.max(1))
}

fn evict_overflow(media: &mut MediaAsset, cap: usize) -> Vec<PathBuf> {
    media
        .preview_windows
        .sort_by(|a, b| b.last_used_at_ms.cmp(&a.last_used_at_ms));
    if media.preview_windows.len() <= cap {
        return Vec::new();
    }
    if let Some(index) = media.preview_windows.iter().position(|entry| {
        media.preview_path.as_ref() == Some(&entry.path)
    }) {
        if index >= cap { media.preview_windows.swap(index, cap - 1); }
    }
    let overflow: Vec<PreviewWindowEntry> = media.preview_windows.drain(cap..).collect();
    let mut removed = Vec::new();
    for entry in overflow {
        let path = PathBuf::from(&entry.path);
        if media
            .preview_path
            .as_ref()
            .is_some_and(|active| active == &entry.path)
        {
            // Should not evict the active path; put it back if somehow selected.
            media.preview_windows.push(entry);
            continue;
        }
        let _ = std::fs::remove_file(&path);
        removed.push(path);
    }
    media
        .preview_windows
        .sort_by(|a, b| b.last_used_at_ms.cmp(&a.last_used_at_ms));
    removed
}

/// Align window starts that cover a multi-window smoke (e.g. reaction-5min).
pub fn plan_multi_window_smoke(source_duration_ms: u64, window_ms: u64) -> Vec<u64> {
    let duration = source_duration_ms;
    if duration == 0 {
        return Vec::new();
    }
    let window = window_ms.max(1);
    let mut starts = Vec::new();
    let mut cursor: u64 = 0;
    while cursor < duration {
        let start = if duration <= window {
            0
        } else {
            cursor.min(duration.saturating_sub(window))
        };
        if starts.last().copied() == Some(start) {
            break;
        }
        starts.push(start);
        cursor = start.saturating_add(window);
    }
    starts
}

pub fn subject_id_for_start(start_ms: u64) -> String {
    start_ms.to_string()
}

pub fn parse_preview_subject_id(subject_id: &str) -> Option<u64> {
    if subject_id.is_empty() {
        return Some(0);
    }
    subject_id.parse::<u64>().ok()
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::MediaAsset;
    use std::fs;

    fn blank_media() -> MediaAsset {
        MediaAsset {
            media_id: "media_1".into(),
            original_path: "/tmp/clip.mp4".into(),
            file_name: "clip.mp4".into(),
            proxy_path: None,
            audio_path: None,
            thumbnail_path: None,
            preview_path: None,
            preview_window_start_ms: 0,
            preview_windows: Vec::new(),
            waveform: Vec::new(),
            probe: None,
            imported_at: "t".into(),
            source_bytes: 0,
            scenes: Vec::new(),
            silences: Vec::new(),
            webcam_geometry: None,
        }
    }

    #[test]
    fn old_offset_windows_cannot_be_reused_after_restart() {
        let mut media = blank_media();
        install_preview_window(&mut media, "preview_window_30000.mp4".into(), 30000, 1, true, 3);
        install_preview_window(&mut media, "preview_window_v2_60000.mp4".into(), 60000, 2, false, 3);
        invalidate_legacy_offsets(&mut media);
        assert!(media.preview_path.is_none());
        assert_eq!(media.preview_windows.len(), 1);
        assert_eq!(media.preview_windows[0].window_start_ms, 60000);
    }

    #[test]
    fn prefetch_preserves_active_window_and_cap() {
        let mut media = blank_media();
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        for n in 0..4 {
            install_preview_window(&mut media, dir.join(format!("{n}.mp4")),
                n * PREVIEW_WINDOW_MS, n, n == 0, 3);
        }
        assert_eq!(media.preview_windows.len(), 3);
        assert!(media.preview_windows.iter().any(|e| e.window_start_ms == 0));
        assert!(!media.preview_windows.iter().any(|e| e.window_start_ms == PREVIEW_WINDOW_MS));
        assert_eq!(media.preview_window_start_ms, 0);
    }

    #[test]
    fn short_recording_uses_single_file_name() {
        assert_eq!(
            preview_window_file_name(0, PREVIEW_WINDOW_MS),
            "preview_window.mp4"
        );
        assert_eq!(
            preview_window_file_name(0, PREVIEW_WINDOW_MS.saturating_sub(1)),
            "preview_window.mp4"
        );
    }

    #[test]
    fn long_recording_uses_offset_file_name() {
        assert_eq!(
            preview_window_file_name(120_000, 300_476),
            "preview_window_v2_120000.mp4"
        );
        assert_eq!(
            preview_window_file_name(0, 60_000),
            "preview_window_v2_0.mp4"
        );
    }

    #[test]
    fn reaction_five_min_plans_30s_windows() {
        let starts = plan_multi_window_smoke(300_476, PREVIEW_WINDOW_MS);
        assert_eq!(starts.first().copied(), Some(0));
        assert_eq!(starts.get(1).copied(), Some(PREVIEW_WINDOW_MS));
        assert_eq!(
            starts.last().copied(),
            Some(300_476 - PREVIEW_WINDOW_MS)
        );
        assert!(starts.len() > 3);
    }

    #[test]
    fn short_duration_plans_single_window() {
        assert_eq!(plan_multi_window_smoke(20_000, PREVIEW_WINDOW_MS), vec![0]);
    }

    #[test]
    fn touch_and_lookup_respect_cap() {
        let dir = std::env::temp_dir().join(format!(
            "tippy-pw-cache-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let mut media = blank_media();
        let mut paths = Vec::new();
        for (i, start) in [0_u64, 120_000, 240_000, 360_000].into_iter().enumerate() {
            let path = dir.join(format!("w{i}.mp4"));
            fs::write(&path, b"x").unwrap();
            paths.push(path.clone());
            let removed = install_preview_window(
                &mut media,
                path,
                start,
                (i as u64 + 1) * 1_000,
                true,
                PREVIEW_WINDOW_CACHE_CAP,
            );
            if i < PREVIEW_WINDOW_CACHE_CAP {
                assert!(removed.is_empty());
            } else {
                assert_eq!(removed.len(), 1);
                assert!(!paths[0].is_file(), "oldest file evicted from disk");
            }
        }
        assert_eq!(media.preview_windows.len(), PREVIEW_WINDOW_CACHE_CAP);
        assert_eq!(media.preview_window_start_ms, 360_000);
        let hit = lookup_cached_window(&media, 250_000, PREVIEW_WINDOW_MS);
        assert_eq!(hit.map(|e| e.window_start_ms), Some(240_000));
        assert!(activate_cached_window(&mut media, 240_000, 9_000));
        assert_eq!(media.preview_window_start_ms, 240_000);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn install_without_activate_keeps_prior_active() {
        let dir = std::env::temp_dir().join(format!(
            "tippy-pw-cache-late-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let mut media = blank_media();
        let a = dir.join("a.mp4");
        let b = dir.join("b.mp4");
        fs::write(&a, b"a").unwrap();
        fs::write(&b, b"b").unwrap();
        install_preview_window(&mut media, a.clone(), 0, 1, true, 3);
        install_preview_window(&mut media, b, 120_000, 2, false, 3);
        assert_eq!(media.preview_window_start_ms, 0);
        assert_eq!(media.preview_path.as_deref(), Some(a.to_str().unwrap()));
        assert_eq!(media.preview_windows.len(), 2);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn subject_id_round_trip() {
        assert_eq!(subject_id_for_start(180_476), "180476");
        assert_eq!(parse_preview_subject_id("180476"), Some(180_476));
        assert_eq!(parse_preview_subject_id(""), Some(0));
        assert_eq!(parse_preview_subject_id("x"), None);
    }

    #[test]
    fn window_covers_half_open() {
        assert!(window_covers(0, 0, 120_000));
        assert!(window_covers(119_999, 0, 120_000));
        assert!(!window_covers(120_000, 0, 120_000));
        assert!(window_covers(120_000, 120_000, 120_000));
    }
}
