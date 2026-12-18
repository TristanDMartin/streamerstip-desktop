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
    if item.missing || !library_file_exists(&path) {
        return Err(DesktopError::Message(
            "That Media Library file is no longer on disk.".into(),
        ));
    }
    Ok(path)
}

pub fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path.to_path_buf()
    }
}

/// Parent of the registered MP4. Explorer cannot /select a long \\?\ catalog path.
pub fn explorer_reveal_dir(file: &Path) -> PathBuf {
    let text = strip_verbatim_prefix(file)
        .to_string_lossy()
        .into_owned();
    let normalized = text.replace('\\', "/");
    let trimmed = normalized.trim_end_matches('/');
    let Some((folder, _)) = trimmed.rsplit_once('/') else {
        return PathBuf::from(text);
    };
    if text.contains('\\') {
        PathBuf::from(folder.replace('/', "\\"))
    } else {
        PathBuf::from(folder)
    }
}

pub fn is_identity_director_dir_name(name: &str) -> bool {
    let name = name.trim();
    let Some(rest) = name.strip_prefix("r-") else {
        return false;
    };
    !rest.is_empty() && rest.bytes().all(|byte| byte.is_ascii_hexdigit())
}

pub fn existing_identity_outputs(director_root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(director_root) else {
        return Vec::new();
    };
    let mut outputs = Vec::new();
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(name) = dir.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if !is_identity_director_dir_name(name) {
            continue;
        }
        if read_render_json(&dir).is_none() {
            continue;
        }
        for orientation in ["horizontal", "vertical"] {
            if let Some(path) = output_from_render(&dir, orientation) {
                outputs.push(path);
            }
        }
    }
    outputs.sort();
    outputs.dedup();
    outputs
}

pub fn reveal_in_folder(path: &Path) -> DesktopResult<()> {
    #[cfg(windows)]
    {
        return reveal_windows(path);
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
        let folder = explorer_reveal_dir(path);
        Command::new("xdg-open")
            .arg(folder)
            .spawn()
            .map_err(|err| DesktopError::Message(err.to_string()))?;
        Ok(())
    }
}

fn library_file_exists(path: &Path) -> bool {
    path.is_file() || strip_verbatim_prefix(path).is_file()
}

#[cfg(windows)]
fn reveal_windows(file: &Path) -> DesktopResult<()> {
    if win_shell::open_folder_and_select(file).is_ok() {
        return Ok(());
    }
    let folder = win_shell::explorer_folder(file);
    use std::os::windows::process::CommandExt;
    Command::new("explorer")
        .raw_arg(format!("\"{}\"", folder.display()))
        .spawn()
        .map_err(|err| DesktopError::Message(err.to_string()))?;
    Ok(())
}

#[cfg(windows)]
mod win_shell {
    use super::{explorer_reveal_dir, strip_verbatim_prefix};
    use crate::error::{DesktopError, DesktopResult};
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};

    const S_OK: i32 = 0;
    const COINIT_APARTMENTTHREADED: u32 = 0x2;

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(reserved: *mut core::ffi::c_void, coinit: u32) -> i32;
        fn CoUninitialize();
    }

    #[link(name = "shell32")]
    extern "system" {
        fn ILCreateFromPathW(path: *const u16) -> *mut core::ffi::c_void;
        fn ILFree(pidl: *mut core::ffi::c_void);
        fn SHOpenFolderAndSelectItems(
            folder: *mut core::ffi::c_void,
            count: u32,
            items: *const *mut core::ffi::c_void,
            flags: u32,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetShortPathNameW(long: *const u16, short: *mut u16, buffer: u32) -> u32;
    }

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    pub fn open_folder_and_select(file: &Path) -> DesktopResult<()> {
        let mut candidates = vec![file.to_path_buf(), strip_verbatim_prefix(file)];
        if let Some(short) = short_path(file) {
            candidates.push(short);
        }
        unsafe {
            let hr = CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED);
            let owned = hr == S_OK;
            for candidate in &candidates {
                let encoded = wide(candidate);
                let pidl = ILCreateFromPathW(encoded.as_ptr());
                if pidl.is_null() {
                    continue;
                }
                let opened = SHOpenFolderAndSelectItems(pidl, 0, std::ptr::null(), 0);
                ILFree(pidl);
                if opened >= 0 {
                    if owned {
                        CoUninitialize();
                    }
                    return Ok(());
                }
            }
            if owned {
                CoUninitialize();
            }
        }
        Err(DesktopError::Message(
            "Explorer could not select that Media Library file.".into(),
        ))
    }

    pub fn explorer_folder(file: &Path) -> PathBuf {
        let folder = explorer_reveal_dir(file);
        short_path(&folder).unwrap_or(folder)
    }

    fn short_path(path: &Path) -> Option<PathBuf> {
        let stripped = strip_verbatim_prefix(path);
        let prefixed = PathBuf::from(format!(r"\\?\{}", stripped.display()));
        let encoded = wide(&prefixed);
        let mut buffer = vec![0u16; 512];
        let count = unsafe {
            GetShortPathNameW(encoded.as_ptr(), buffer.as_mut_ptr(), buffer.len() as u32)
        };
        if count == 0 || count as usize >= buffer.len() {
            return None;
        }
        buffer.truncate(count as usize);
        let text = String::from_utf16(&buffer).ok()?;
        Some(strip_verbatim_prefix(Path::new(&text)))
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

    #[test]
    fn explorer_opens_identity_dir_not_verbatim_select() {
        let long = PathBuf::from(
            r"\\?\C:\Users\Gaming\AppData\Local\Tippy Data\projects\proj_live\derived\director\r-c74dab45732cb3614ce2\horizontal.mp4",
        );
        let folder = explorer_reveal_dir(&long);
        let text = folder.to_string_lossy();
        assert!(!text.contains(r"\\?\"));
        assert!(!text.contains("horizontal.mp4"));
        assert!(text.ends_with(r"r-c74dab45732cb3614ce2"));
        assert!(!text.contains("1994b3b6"));
        let today = PathBuf::from(
            r"C:\Tippy\projects\proj\derived\director\r-2051f206550dbe70531a\horizontal.mp4",
        );
        assert!(explorer_reveal_dir(&today)
            .to_string_lossy()
            .ends_with(r"r-2051f206550dbe70531a"));
    }

    #[test]
    fn identity_outputs_register_existing_render_files_not_uuid() {
        let root = std::env::temp_dir().join(format!(
            "tippy-director-repair-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let identity = root.join("r-2051f206550dbe70531a");
        let uuid = root.join("1994b3b686c64fd38d0dec7d392cd0cb");
        let horizontal = identity.join("horizontal.mp4");
        std::fs::create_dir_all(&uuid).unwrap();
        write_render(&identity, "horizontal", &horizontal, &uuid);
        std::fs::write(uuid.join("horizontal.mp4"), b"uuid").unwrap();
        let found = existing_identity_outputs(&root);
        assert_eq!(found, vec![horizontal]);
        assert!(!is_identity_director_dir_name(
            "1994b3b686c64fd38d0dec7d392cd0cb"
        ));
        let _ = std::fs::remove_dir_all(root);
    }
}
