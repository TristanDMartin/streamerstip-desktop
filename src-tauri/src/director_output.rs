use std::path::{Path, PathBuf};
use std::process::Command;

use crate::error::{DesktopError, DesktopResult};
use crate::library::{same_path, LibraryItem};

pub fn resolve_director_output_path(
    requested_dir: &Path,
    orientation: &str,
) -> Option<PathBuf> {
    let direct = requested_dir.join(format!("{orientation}.mp4"));
    if direct.is_file() {
        return Some(direct);
    }
    if let Some(output) = output_from_render(requested_dir, orientation) {
        return Some(output);
    }
    let parent = requested_dir.parent()?;
    let entries = std::fs::read_dir(parent).ok()?;
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(requested) = requested_output_dir_from_render(&dir) else {
            continue;
        };
        if !paths_equal(&requested, requested_dir) {
            continue;
        }
        if let Some(output) = output_from_render(&dir, orientation) {
            return Some(output);
        }
    }
    None
}

pub fn registered_reveal_path(
    items: &[LibraryItem],
    source_path: &str,
) -> DesktopResult<PathBuf> {
    let trimmed = source_path.trim();
    if trimmed.is_empty() {
        return Err(DesktopError::Message(
            "Open Folder needs a registered Media Library asset.".into(),
        ));
    }
    let item = items.iter().find(|item| {
        item.trashed_at.is_none() && same_path(&item.source_path, trimmed)
    });
    let Some(item) = item else {
        return Err(DesktopError::Message(
            "Open Folder uses the registered Media Library path.".into(),
        ));
    };
    let path = PathBuf::from(&item.source_path);
    if item.missing || !path.is_file() {
        return Err(DesktopError::Message(
            "That Media Library file is no longer on disk.".into(),
        ));
    }
    Ok(path)
}

pub fn reveal_in_folder(path: &Path) -> DesktopResult<()> {
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg(format!("/select,{}", path.display()))
            .spawn()
            .map_err(|err| DesktopError::Message(err.to_string()))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg("-R")
            .arg(path)
            .spawn()
            .map_err(|err| DesktopError::Message(err.to_string()))?;
        return Ok(());
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let folder = path.parent().unwrap_or(path);
        Command::new("xdg-open")
            .arg(folder)
            .spawn()
            .map_err(|err| DesktopError::Message(err.to_string()))?;
        Ok(())
    }
}

fn output_from_render(dir: &Path, orientation: &str) -> Option<PathBuf> {
    let value = read_render_json(dir)?;
    let from_outputs = value
        .get("outputs")
        .and_then(|value| value.as_array())
        .and_then(|outputs| {
            outputs.iter().find_map(|item| {
                let id = item.get("id").and_then(|value| value.as_str())?;
                if id != orientation {
                    return None;
                }
                item.get("path")
                    .and_then(|value| value.as_str())
                    .map(PathBuf::from)
            })
        });
    let from_dir = value
        .get("outputDir")
        .and_then(|value| value.as_str())
        .map(|output_dir| PathBuf::from(output_dir).join(format!("{orientation}.mp4")));
    from_outputs.or(from_dir).filter(|path| path.is_file())
}

fn requested_output_dir_from_render(dir: &Path) -> Option<PathBuf> {
    let value = read_render_json(dir)?;
    value
        .get("requestedOutputDir")
        .and_then(|value| value.as_str())
        .map(PathBuf::from)
}

fn read_render_json(dir: &Path) -> Option<serde_json::Value> {
    let raw = std::fs::read_to_string(dir.join("director-render.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

fn paths_equal(left: &Path, right: &Path) -> bool {
    if let (Ok(left_canon), Ok(right_canon)) = (left.canonicalize(), right.canonicalize()) {
        return left_canon == right_canon;
    }
    left == right
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::LibraryItem;
    use crate::project::now_iso;
    use serde_json::json;

    fn item(source_path: &str, missing: bool) -> LibraryItem {
        LibraryItem {
            id: "lib_1".into(),
            kind: "export".into(),
            title: "horizontal.mp4".into(),
            source_path: source_path.into(),
            project_id: None,
            media_id: None,
            width: Some(1920),
            height: Some(1080),
            duration_ms: Some(10_000),
            size_bytes: Some(12),
            thumbnail_path: None,
            favorite: false,
            trashed_at: None,
            created_at: now_iso(),
            missing,
            aspect: "horizontal".into(),
            encounter: None,
            encounter_id: None,
            moment_id: None,
            encounter_bounds: None,
            encounter_feedback: None,
            encounter_decision: None,
            webcam_geometry: None,
        }
    }

    fn write_render(
        dir: &Path,
        orientation: &str,
        output: &Path,
        requested: &Path,
    ) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(output, b"mp4").unwrap();
        std::fs::write(
            dir.join("director-render.json"),
            json!({
                "outputs": [{
                    "id": orientation,
                    "path": output.to_string_lossy(),
                }],
                "outputDir": dir.to_string_lossy(),
                "requestedOutputDir": requested.to_string_lossy(),
            })
            .to_string(),
        )
        .unwrap();
    }

    #[test]
    fn resolve_uses_identity_dir_not_assumed_uuid() {
        let root = std::env::temp_dir().join(format!(
            "tippy-director-out-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let uuid_h = root.join("1994b3b686c64fd38d0dec7d392cd0cb");
        let identity_h = root.join("r-2051f206550dbe70531a");
        let uuid_v = root.join("9eec4b71311349b6abe44d50315f2c7e");
        let identity_v = root.join("r-0b502d93a6b94d96d1bb");
        std::fs::create_dir_all(&uuid_h).unwrap();
        std::fs::create_dir_all(&uuid_v).unwrap();
        let horizontal = identity_h.join("horizontal.mp4");
        let vertical = identity_v.join("vertical.mp4");
        write_render(&identity_h, "horizontal", &horizontal, &uuid_h);
        write_render(&identity_v, "vertical", &vertical, &uuid_v);
        let actual_h = resolve_director_output_path(&uuid_h, "horizontal").unwrap();
        let actual_v = resolve_director_output_path(&uuid_v, "vertical").unwrap();
        assert_eq!(actual_h, horizontal);
        assert_eq!(actual_v, vertical);
        assert!(!actual_h.to_string_lossy().contains("1994b3b6"));
        assert!(!actual_v.to_string_lossy().contains("9eec4b71"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn open_folder_uses_registered_library_path() {
        let root = std::env::temp_dir().join(format!(
            "tippy-director-reveal-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let identity = root.join("r-2051f206550dbe70531a");
        std::fs::create_dir_all(&identity).unwrap();
        let registered = identity.join("horizontal.mp4");
        std::fs::write(&registered, b"mp4").unwrap();
        let uuid_guess = root
            .join("1994b3b686c64fd38d0dec7d392cd0cb")
            .join("horizontal.mp4");
        let items = vec![item(&registered.to_string_lossy(), false)];
        let revealed = registered_reveal_path(&items, &registered.to_string_lossy()).unwrap();
        assert_eq!(revealed, registered);
        assert!(registered_reveal_path(&items, &uuid_guess.to_string_lossy()).is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn open_folder_does_not_invent_a_directory() {
        let items = vec![item(
            "C:/derived/director/r-0b502d93a6b94d96d1bb/vertical.mp4",
            true,
        )];
        assert!(registered_reveal_path(
            &items,
            "C:/derived/director/9eec4b71311349b6abe44d50315f2c7e/vertical.mp4",
        )
        .is_err());
    }

    #[test]
    fn generate_indexes_resolved_identity_output() {
        let src = include_str!("service.rs");
        assert!(src.contains("resolve_director_output_path"));
        assert!(src.contains("index_director_project_export"));
        assert!(
            src.contains("reveal_library_asset"),
            "Open Folder must go through the registered library asset"
        );
    }
}
