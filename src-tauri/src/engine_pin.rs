use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::flags::FeatureFlags;

const ENGINE_PIN_MD: &str = include_str!("../../ENGINE_PIN.md");
const ENGINE_VERSION_JSON: &str = include_str!("../../engine-version.json");

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EngineIdentity {
    pub expected_sha: String,
    pub actual_sha: Option<String>,
    pub loaded_root: Option<String>,
    pub canonical_root: Option<String>,
    pub source: String,
    pub matches: bool,
    pub refuse_message: String,
}

#[derive(Debug, Clone)]
struct Candidate {
    source: &'static str,
    root: PathBuf,
}

pub fn expected_engine_sha() -> String {
    parse_manifest_engine_sha(ENGINE_VERSION_JSON)
        .or_else(|| parse_expected_engine_sha(ENGINE_PIN_MD))
        .unwrap_or_else(|| "0292bab5f7ae8ae8598ca1216543e140832d04a1".into())
}

pub fn parse_manifest_engine_sha(manifest: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(manifest).ok()?;
    let sha = value.get("expectedEngineSha")?.as_str()?.trim();
    hex_sha(sha)
}

pub fn parse_expected_engine_sha(markdown: &str) -> Option<String> {
    let bytes = markdown.as_bytes();
    let mut index = 0;
    while index + 42 <= bytes.len() {
        if bytes[index] == b'`' && bytes[index + 41] == b'`' {
            let slice = &markdown[index + 1..index + 41];
            if slice.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Some(slice.to_ascii_lowercase());
            }
        }
        index += 1;
    }
    None
}

pub fn engine_sha_matches(actual: &str, expected: &str) -> bool {
    let actual = actual.trim().to_ascii_lowercase();
    let expected = expected.trim().to_ascii_lowercase();
    if actual.len() < 7 || expected.len() < 7 {
        return false;
    }
    actual == expected || actual.starts_with(&expected) || expected.starts_with(&actual)
}

pub fn inspect_git_head(root: &Path) -> Option<String> {
    let git = root.join(".git");
    if git.is_file() {
        let text = fs::read_to_string(&git).ok()?;
        let dir = text.strip_prefix("gitdir:")?.trim();
        let path = if Path::new(dir).is_absolute() {
            PathBuf::from(dir)
        } else {
            root.join(dir)
        };
        return inspect_git_dir(&path);
    }
    if git.is_dir() {
        return inspect_git_dir(&git);
    }
    None
}

fn inspect_git_dir(git_dir: &Path) -> Option<String> {
    let head = fs::read_to_string(git_dir.join("HEAD")).ok()?;
    let head = head.trim();
    if let Some(reference) = head.strip_prefix("ref: ") {
        if let Ok(value) = fs::read_to_string(git_dir.join(reference)) {
            return hex_sha(value.trim());
        }
        // Git worktrees keep refs under the common dir (commondir), not gitdir alone.
        let common = read_commondir(git_dir)?;
        let value = fs::read_to_string(common.join(reference)).ok()?;
        return hex_sha(value.trim());
    }
    hex_sha(head)
}

fn read_commondir(git_dir: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(git_dir.join("commondir")).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = Path::new(trimmed);
    if path.is_absolute() {
        Some(path.to_path_buf())
    } else {
        Some(git_dir.join(path))
    }
}

fn hex_sha(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if (trimmed.len() == 40 || trimmed.len() == 64)
        && trimmed.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        Some(trimmed.to_ascii_lowercase())
    } else {
        None
    }
}

pub fn packaged_engine_root() -> Option<PathBuf> {
    if let Some(runtime) = env::var_os("TIPPY_PACKAGED_RUNTIME") {
        let engine = PathBuf::from(runtime).join("engine");
        if engine.exists() {
            return Some(engine);
        }
    }
    let executable = env::current_exe().ok()?;
    let engine = executable.parent()?.join("tippy-runtime").join("engine");
    engine.exists().then_some(engine)
}

pub fn resolve_from_flags(flags: &FeatureFlags) -> EngineIdentity {
    let env_root = crate::sidecar::streamerstip_react_root_from_env();
    let flags_root = flags
        .streamerstip_react_root
        .as_ref()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let packaged = packaged_engine_root();
    resolve_engine(
        &expected_engine_sha(),
        env_root.as_deref(),
        flags_root.as_deref(),
        packaged.as_deref(),
    )
}

pub fn resolve_engine(
    expected_sha: &str,
    env_root: Option<&str>,
    flags_root: Option<&str>,
    packaged_engine: Option<&Path>,
) -> EngineIdentity {
    let mut candidates = Vec::new();
    push_candidate(&mut candidates, "env", env_root.map(PathBuf::from));
    push_candidate(&mut candidates, "flags", flags_root.map(PathBuf::from));
    push_candidate(
        &mut candidates,
        "packaged",
        packaged_engine.map(Path::to_path_buf),
    );
    let expected = expected_sha.trim().to_ascii_lowercase();
    let matching = candidates.iter().find(|candidate| {
        inspect_git_head(&candidate.root)
            .is_some_and(|sha| engine_sha_matches(&sha, &expected))
    });
    let chosen = matching.or(candidates.first());
    identity_from_candidate(&expected, chosen)
}

fn push_candidate(candidates: &mut Vec<Candidate>, source: &'static str, root: Option<PathBuf>) {
    let Some(root) = root.filter(|path| !path.as_os_str().is_empty()) else {
        return;
    };
    if candidates
        .iter()
        .any(|existing| existing.root == root)
    {
        return;
    }
    candidates.push(Candidate { source, root });
}

fn identity_from_candidate(expected: &str, chosen: Option<&Candidate>) -> EngineIdentity {
    let Some(chosen) = chosen else {
        return EngineIdentity {
            expected_sha: expected.to_string(),
            actual_sha: None,
            loaded_root: None,
            canonical_root: None,
            source: "none".into(),
            matches: false,
            refuse_message: refuse_message(expected, None, None, None, "none"),
        };
    };
    let canonical = fs::canonicalize(&chosen.root).unwrap_or_else(|_| chosen.root.clone());
    let actual = inspect_git_head(&chosen.root).or_else(|| inspect_git_head(&canonical));
    let matches = actual
        .as_deref()
        .is_some_and(|sha| engine_sha_matches(sha, expected));
    let loaded = chosen.root.display().to_string();
    let canonical_text = canonical.display().to_string();
    EngineIdentity {
        refuse_message: if matches {
            String::new()
        } else {
            refuse_message(
                expected,
                actual.as_deref(),
                Some(&loaded),
                Some(&canonical_text),
                chosen.source,
            )
        },
        expected_sha: expected.to_string(),
        actual_sha: actual,
        loaded_root: Some(loaded),
        canonical_root: Some(canonical_text),
        source: chosen.source.into(),
        matches,
    }
}

pub fn refuse_message(
    expected: &str,
    actual: Option<&str>,
    loaded: Option<&str>,
    canonical: Option<&str>,
    source: &str,
) -> String {
    format!(
        "Generate refused: loaded engine SHA does not match expected.\nexpected: {}\nactual:   {}\nloaded:   {}\ncanonical: {}\nsource: {}",
        expected,
        actual.unwrap_or("(unreadable)"),
        loaded.unwrap_or("(none)"),
        canonical.unwrap_or("(none)"),
        source
    )
}

pub fn require_expected_engine(flags: &FeatureFlags) -> Result<EngineIdentity, String> {
    let identity = resolve_from_flags(flags);
    if identity.matches {
        return Ok(identity);
    }
    Err(identity.refuse_message)
}

/// Bind PATH tools from a packaged runtime, but never let a stale engine junction
/// overwrite an env/flags checkout that matches ENGINE_PIN.
pub fn validate_startup_engine(flags: &FeatureFlags) -> EngineIdentity {
    let identity = resolve_from_flags(flags);
    let Some(runtime) = packaged_engine_root() else {
        return identity;
    };
    let packaged = identity_from_candidate(
        &identity.expected_sha,
        Some(&Candidate {
            source: "packaged",
            root: runtime,
        }),
    );
    if packaged.matches {
        identity
    } else {
        packaged
    }
}

pub fn bind_packaged_engine_root(runtime: &Path) {
    let packaged_engine = runtime.join("engine");
    let existing = crate::sidecar::streamerstip_react_root_from_env();
    let identity = resolve_engine(
        &expected_engine_sha(),
        existing.as_deref(),
        None,
        packaged_engine.exists().then_some(packaged_engine.as_path()),
    );
    if identity.matches {
        if let Some(root) = identity.loaded_root {
            env::set_var("TIPPY_STREAMERSTIP_REACT_ROOT", root);
        }
        return;
    }
    if existing.is_some() {
        return;
    }
    env::remove_var("TIPPY_STREAMERSTIP_REACT_ROOT");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_git_head(root: &Path, sha: &str) {
        let git = root.join(".git");
        fs::create_dir_all(&git).unwrap();
        fs::write(git.join("HEAD"), format!("{sha}\n")).unwrap();
    }

    fn temp_dir(label: &str) -> PathBuf {
        let path = env::temp_dir().join(format!(
            "tippy-engine-pin-{label}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn engine_pin_markdown_first_sha_is_unified_candidate() {
        let parsed = parse_manifest_engine_sha(ENGINE_VERSION_JSON).unwrap();
        assert_eq!(parsed, "0292bab5f7ae8ae8598ca1216543e140832d04a1");
        assert_eq!(expected_engine_sha(), parsed);
        assert_eq!(
            parse_expected_engine_sha(ENGINE_PIN_MD).as_deref(),
            Some(parsed.as_str())
        );
        assert!(!parsed.starts_with("29340c3"));
        assert_ne!(parsed, "8be1613db33c778090a5d34bd1a2316086b4a676");
        assert_ne!(parsed, "5e9fb55e798d96e21e47ab55cc14406a49ffada2");
        assert_ne!(parsed, "05baf90efb6aa4d920aa5d088ad878c7667cfa3a");
        assert_ne!(parsed, "53a626b4ba3461ef44570cec03492e1551424835");
        assert_ne!(parsed, "23e1295f4a4ca3995d663518894213602c0ca1c1");
        assert_ne!(parsed, "fc63404b02ef572bdd672b74f0adc5ea71c2006d");
        assert!(ENGINE_PIN_MD.contains("5edfed96807c4230176f1137a7f286d5fef3020b"));
        assert!(ENGINE_PIN_MD.contains("9d0b6b6180882fc799edd2215e4610f3d6e129ca"));
        assert!(ENGINE_PIN_MD.contains("ef6d8bc4f970607a4199ce1ce838d3a0abfe24c1"));
        assert!(ENGINE_PIN_MD.contains("89d3db5ccbc986d9c5d8fce96c3979652ccb7b5d"));
        assert!(ENGINE_PIN_MD.contains("ffc04213a24c96c4f35b73e5896e3ae2950f25da"));
        assert!(ENGINE_PIN_MD.contains("4500291c8ac61ecdf39273419f87c19f348775ce"));
        assert!(ENGINE_PIN_MD.contains("feed6490994824ceeb92cee56e46ae5cffc30abe"));
        assert!(ENGINE_PIN_MD.contains("providerBatch.ts"));
        assert!(ENGINE_PIN_MD.contains("af50ef84047fe8920fa5968ee1539abed86f71c2"));
        assert!(ENGINE_PIN_MD.contains("DF-86"));
        assert!(ENGINE_PIN_MD.contains("engine-df86d-cancel-resume-a428"));
    }

    #[test]
    fn prefers_matching_env_over_stale_packaged_junction() {
        let expected = temp_dir("expected");
        let stale = temp_dir("stale");
        write_git_head(&expected, "9d308344eac2d301031f69de5d7908e55861cfdd");
        write_git_head(&stale, "feed6490994824ceeb92cee56e46ae5cffc30abe");
        let packaged = temp_dir("packaged");
        let engine = packaged.join("engine");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&stale, &engine).unwrap();
        #[cfg(windows)]
        {
            if std::os::windows::fs::symlink_dir(&stale, &engine).is_err() {
                fs::create_dir_all(&engine).unwrap();
                write_git_head(&engine, "feed6490994824ceeb92cee56e46ae5cffc30abe");
            }
        }
        let identity = resolve_engine(
            "9d308344eac2d301031f69de5d7908e55861cfdd",
            Some(expected.to_str().unwrap()),
            None,
            Some(&engine),
        );
        assert!(identity.matches);
        assert_eq!(identity.source, "env");
        assert_eq!(
            identity.actual_sha.as_deref(),
            Some("9d308344eac2d301031f69de5d7908e55861cfdd")
        );
        assert!(!identity.loaded_root.unwrap().contains("feed6490"));
        let _ = fs::remove_dir_all(expected);
        let _ = fs::remove_dir_all(stale);
        let _ = fs::remove_dir_all(packaged);
    }

    #[test]
    fn refuses_stale_junction_when_it_is_the_only_engine() {
        let stale = temp_dir("only-stale");
        write_git_head(&stale, "feed6490994824ceeb92cee56e46ae5cffc30abe");
        let identity = resolve_engine(
            "9d308344eac2d301031f69de5d7908e55861cfdd",
            None,
            None,
            Some(&stale),
        );
        assert!(!identity.matches);
        assert_eq!(identity.source, "packaged");
        assert_eq!(
            identity.actual_sha.as_deref(),
            Some("feed6490994824ceeb92cee56e46ae5cffc30abe")
        );
        assert!(identity.refuse_message.contains("expected: 9d308344"));
        assert!(identity.refuse_message.contains("actual:   feed6490"));
        assert!(!identity.refuse_message.contains("expected: ef6d8bc4"));
        assert!(!identity.refuse_message.contains("expected: 89d3db5c"));
        let _ = fs::remove_dir_all(stale);
    }

    #[test]
    fn inspect_git_head_follows_worktree_commondir_refs() {
        let main = temp_dir("wt-main");
        let common = main.join(".git");
        fs::create_dir_all(common.join("refs/heads")).unwrap();
        fs::write(
            common.join("refs/heads/cursor-pin-branch"),
            "9d308344eac2d301031f69de5d7908e55861cfdd\n",
        )
        .unwrap();
        let work = temp_dir("wt-work");
        let gitdir = work.join("gitdir-store");
        fs::create_dir_all(&gitdir).unwrap();
        fs::write(gitdir.join("commondir"), format!("{}\n", common.display())).unwrap();
        fs::write(gitdir.join("HEAD"), "ref: refs/heads/cursor-pin-branch\n").unwrap();
        fs::write(work.join(".git"), format!("gitdir: {}\n", gitdir.display())).unwrap();
        assert_eq!(
            inspect_git_head(&work).as_deref(),
            Some("9d308344eac2d301031f69de5d7908e55861cfdd")
        );
        let _ = fs::remove_dir_all(main);
        let _ = fs::remove_dir_all(work);
    }

    #[test]
    fn short_sha_matches_full_pin() {
        assert!(engine_sha_matches(
            "9d308344",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "a42249d6",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "29cffe26",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "af50ef84",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "5edfed96",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "d170b1d0",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "9d0b6b61",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "d19f4ca5",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "c8128e51",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "454d5c41",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "ef6d8bc4",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "5e2bb462",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "89d3db5c",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "4500291c",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "ffc04213",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        assert!(!engine_sha_matches(
            "feed6490",
            "9d308344eac2d301031f69de5d7908e55861cfdd"
        ));
        let pin = expected_engine_sha();
        assert!(engine_sha_matches(
            "0292bab5f7ae8ae8598ca1216543e140832d04a1",
            &pin
        ));
        assert!(!engine_sha_matches(
            "5e9fb55e798d96e21e47ab55cc14406a49ffada2",
            &pin
        ));
        assert!(!engine_sha_matches(
            "05baf90efb6aa4d920aa5d088ad878c7667cfa3a",
            &pin
        ));
        assert!(!engine_sha_matches(
            "53a626b4ba3461ef44570cec03492e1551424835",
            &pin
        ));
        assert!(!engine_sha_matches(
            "8be1613db33c778090a5d34bd1a2316086b4a676",
            &pin
        ));
        assert!(!engine_sha_matches(
            "23e1295f4a4ca3995d663518894213602c0ca1c1",
            &pin
        ));
        assert!(!engine_sha_matches(
            "fc63404b02ef572bdd672b74f0adc5ea71c2006d",
            &pin
        ));
        assert!(!engine_sha_matches(
            "9d308344eac2d301031f69de5d7908e55861cfdd",
            &pin
        ));
    }

    #[test]
    fn bind_does_not_overwrite_matching_env_with_stale_packaged() {
        let expected = temp_dir("bind-expected");
        let stale = temp_dir("bind-stale");
        write_git_head(&expected, "9d308344eac2d301031f69de5d7908e55861cfdd");
        write_git_head(&stale, "feed6490994824ceeb92cee56e46ae5cffc30abe");
        let runtime = temp_dir("bind-runtime");
        let engine = runtime.join("engine");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&stale, &engine).unwrap();
        #[cfg(windows)]
        {
            if std::os::windows::fs::symlink_dir(&stale, &engine).is_err() {
                fs::create_dir_all(&engine).unwrap();
                write_git_head(&engine, "feed6490994824ceeb92cee56e46ae5cffc30abe");
            }
        }
        let previous = env::var("TIPPY_STREAMERSTIP_REACT_ROOT").ok();
        env::set_var("TIPPY_STREAMERSTIP_REACT_ROOT", &expected);
        bind_packaged_engine_root(&runtime);
        let bound = env::var("TIPPY_STREAMERSTIP_REACT_ROOT").unwrap();
        assert_eq!(PathBuf::from(&bound), expected);
        match previous {
            Some(value) => env::set_var("TIPPY_STREAMERSTIP_REACT_ROOT", value),
            None => env::remove_var("TIPPY_STREAMERSTIP_REACT_ROOT"),
        }
        let _ = fs::remove_dir_all(expected);
        let _ = fs::remove_dir_all(stale);
        let _ = fs::remove_dir_all(runtime);
    }
}
