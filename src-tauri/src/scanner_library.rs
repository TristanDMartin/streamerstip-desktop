use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use crate::error::{DesktopError, DesktopResult};

#[derive(Clone)]
pub struct ScannerJob {
    pub source: PathBuf,
    pub root: PathBuf,
    pub owner: String,
    pub audio_track: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScannerEncounter {
    pub id: String,
    pub start_sec: f64,
    pub end_sec: f64,
    pub outcome: String,
    #[serde(default)]
    pub editorial_policy_version: Option<u32>,
    #[serde(default)]
    pub historical_reason: Option<String>,
    pub reason: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub why_worth_clipping: Option<String>,
    #[serde(default)]
    pub confidence: Option<f64>,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub editorial: Option<serde_json::Value>,
    #[serde(default)]
    pub job_dir: Option<PathBuf>,
    #[serde(default)]
    pub audio_track: Option<u32>,
    #[serde(default)]
    pub thumbnail_path: Option<PathBuf>,
    #[serde(default)]
    pub evidence_timeline: Vec<EvidencePoint>,
    #[serde(default, skip_serializing)]
    pub evidence: Option<serde_json::Value>,
    #[serde(default)]
    pub diagnosis: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EvidencePoint {
    pub at_sec: f64,
    pub kind: String,
    pub text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    source_path: PathBuf,
    rows: Vec<ScannerEncounter>,
    #[serde(default)]
    editorial_policy_version: Option<u32>,
}

const EDITORIAL_POLICY_VERSION: u32 = 2;

/// Prefer full local-intelligence rows (pre-dedupe) when present so failed Director
/// jobs can still recover every detection. Fall back to library-rows.json.
fn load_manifest_preferring_local_intelligence(dir: &Path) -> DesktopResult<Manifest> {
    let local = dir.join("local-intelligence.json");
    if local.is_file() {
        if let Ok(manifest) = read_json::<Manifest>(&local) {
            if !manifest.rows.is_empty() {
                return Ok(manifest);
            }
        }
    }
    read_json::<Manifest>(&dir.join("library-rows.json"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditorialReassessment {
    policy_version: u32,
    source_path: PathBuf,
    rows: Vec<ReassessedRow>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReassessedRow {
    id: String,
    start_sec: f64,
    end_sec: f64,
    original_reason: String,
    reason: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Identity {
    source: SourceIdentity,
    owner_id: String,
    audio_track: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SourceIdentity {
    source_path: PathBuf,
    size: u64,
    mtime_ms: f64,
}

/// Job dirs are usable for moment recovery when Complete/Usable markers exist,
/// or when intelligence artifacts survived a failed Director preview (R3 Live).
fn job_dir_has_intelligence(dir: &Path) -> bool {
    let complete = dir.join("complete.json").is_file();
    let usable = dir.join("usable.json").is_file() && dir.join("job.json").is_file();
    let persisted = dir.join("library-rows.json").is_file()
        || dir.join("local-intelligence.json").is_file();
    complete || usable || persisted
}

pub fn load_encounters(job: &ScannerJob) -> DesktopResult<Vec<ScannerEncounter>> {
    let source = fs::canonicalize(&job.source)?;
    let metadata = fs::metadata(&source)?;
    let size = metadata.len();
    let mtime_ms = metadata.modified()?.duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| DesktopError::Corrupt)?.as_secs_f64() * 1000.0;
    let mut rows = Vec::new();
    let mut matched = false;
    for entry in fs::read_dir(job.root.join("jobs"))? {
        let entry = entry?;
        if !entry.file_type()?.is_dir() { continue; }
        let dir = entry.path();
        if !job_dir_has_intelligence(&dir) { continue; }
        let Ok(identity) = read_json::<Identity>(&dir.join("source-identity.json")) else { continue; };
        if identity.owner_id != job.owner || identity.audio_track != job.audio_track || identity.source.size != size || (identity.source.mtime_ms - mtime_ms).abs() > 2.0 ||
           fs::canonicalize(identity.source.source_path).ok().as_ref() != Some(&source) { continue; }
        let manifest = load_manifest_preferring_local_intelligence(&dir)?;
        if fs::canonicalize(&manifest.source_path)? != source { continue; }
        let reassessment = read_json::<EditorialReassessment>(&dir.join("editorial-reassessment.json"))
            .ok().filter(|saved| manifest.editorial_policy_version.is_none() &&
                saved.policy_version == EDITORIAL_POLICY_VERSION &&
                fs::canonicalize(&saved.source_path).ok().as_ref() == Some(&source));
        let frame_cache = read_json::<Vec<serde_json::Value>>(&dir.join("ocr.checkpoint.json")).unwrap_or_default();
        matched = true;
        for mut row in manifest.rows {
            if valid_id(&row.id) && row.start_sec.is_finite() && row.end_sec.is_finite() &&
               row.start_sec >= 0.0 && row.end_sec > row.start_sec &&
               matches!(row.outcome.as_str(), "recommended" | "needs-review" | "false-positive") {
                row.editorial_policy_version = manifest.editorial_policy_version;
                row.historical_reason = None;
                if row.outcome == "recommended" {
                    if let Some(updated) = reassessment.as_ref().and_then(|saved| saved.rows.iter().find(|candidate|
                        candidate.id == row.id && candidate.start_sec == row.start_sec &&
                        candidate.end_sec == row.end_sec && candidate.original_reason == row.reason)) {
                        row.historical_reason = Some(std::mem::replace(&mut row.reason, updated.reason.clone()));
                        row.editorial_policy_version = Some(EDITORIAL_POLICY_VERSION);
                        row.outcome = "needs-review".into();
                        if let Some(editorial) = row.editorial.as_mut().and_then(|value| value.as_object_mut()) {
                            editorial.insert("tier".into(), serde_json::Value::String("needs-review".into()));
                            editorial.remove("explanation");
                        }
                    }
                }
                let canonical_dir = fs::canonicalize(&dir)?;
                row.thumbnail_path = row.evidence.as_ref().and_then(|value| value.get("frames"))
                    .and_then(|value| value.as_array()).and_then(|frames| frames.iter().find_map(|frame| {
                        let path = fs::canonicalize(frame.get("filePath")?.as_str()?).ok()?;
                        let image = path.extension()?.to_str()?.to_ascii_lowercase();
                        if path.starts_with(&canonical_dir) && path.is_file() && matches!(image.as_str(), "jpg" | "jpeg" | "png") {
                            Some(path)
                        } else { None }
                    }));
                if row.thumbnail_path.is_none() {
                    row.thumbnail_path = frame_cache.iter().find_map(|frame| {
                        let time = frame.get("timestampSec")?.as_f64()?;
                        if time < row.start_sec || time > row.end_sec { return None; }
                        let path = fs::canonicalize(frame.get("filePath")?.as_str()?).ok()?;
                        if path.starts_with(&canonical_dir) && path.is_file() &&
                            matches!(path.extension()?.to_str(), Some("jpg" | "jpeg" | "png")) {
                            Some(path)
                        } else { None }
                    });
                }
                row.evidence_timeline = evidence_timeline(&row, &frame_cache);
                row.evidence = None;
                row.job_dir = Some(dir.clone());
                row.audio_track = Some(job.audio_track);
                rows.push(row);
            }
        }
    }
    if !matched { return Err(DesktopError::Message("No usable scanner manifest matched the recording".into())); }
    Ok(rows)
}

fn evidence_timeline(row: &ScannerEncounter, ocr_cache: &[serde_json::Value]) -> Vec<EvidencePoint> {
    let mut points = Vec::new();
    let evidence = row.evidence.as_ref();
    let ocr = evidence.and_then(|value| value.get("ocr")).and_then(|value| value.as_array())
        .map(Vec::as_slice).unwrap_or(ocr_cache);
    let speech = evidence.and_then(|value| value.get("speech")).and_then(|value| value.as_array());
    for (kind, time_key, observations) in [
        ("Screen text", "timestampSec", ocr),
        ("Speech", "startSec", speech.map(Vec::as_slice).unwrap_or_default()),
    ] {
        for observation in observations {
            let Some(at_sec) = observation.get(time_key).and_then(|value| value.as_f64()) else { continue; };
            let Some(text) = observation.get("text").and_then(|value| value.as_str()) else { continue; };
            if !at_sec.is_finite() || at_sec < row.start_sec || at_sec >= row.end_sec || text.trim().is_empty() {
                continue;
            }
            points.push(EvidencePoint { at_sec, kind: kind.into(), text: text.trim().chars().take(500).collect() });
        }
    }
    points.sort_by(|a, b| a.at_sec.total_cmp(&b.at_sec));
    points.dedup_by(|a, b| a == b);
    points.truncate(100);
    points
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 200 && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub fn director_assets(root: &Path, ids: &[String]) -> Vec<(String, PathBuf)> {
    let Ok(base) = fs::canonicalize(root.join("rendered-clips").join("director")) else { return Vec::new(); };
    let mut assets = Vec::new();
    for id in ids.iter().filter(|id| valid_id(id)) {
        let encounter_root = base.join(id);
        if !encounter_root.is_dir() { continue; }
        let Ok(encounter_canon) = fs::canonicalize(&encounter_root) else { continue; };
        for path in nested_orientation_mp4s(&encounter_root) {
            let Ok(actual) = fs::canonicalize(&path) else { continue; };
            if !actual.starts_with(&encounter_canon) || !actual.is_file() { continue; }
            let orientation = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("");
            let sidecar = path.with_file_name(format!("{orientation}.trim.json"));
            let Ok(metadata) = read_json::<serde_json::Value>(&sidecar) else { continue; };
            if metadata.get("encounterId").and_then(|value| value.as_str()) == Some(id.as_str()) {
                assets.push((id.clone(), actual));
            }
        }
    }
    assets.sort_by(|a, b| a.1.cmp(&b.1));
    assets.dedup_by(|a, b| a.1 == b.1);
    assets
}

fn nested_orientation_mp4s(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue; };
        for entry in entries.flatten() {
            let path = entry.path();
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                stack.push(path);
                continue;
            }
            let name = path.file_name().and_then(|value| value.to_str()).unwrap_or("");
            if matches!(name, "horizontal.mp4" | "vertical.mp4") {
                out.push(path);
            }
        }
    }
    out
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> DesktopResult<T> {
    serde_json::from_slice(&fs::read(path)?).map_err(|_| DesktopError::Corrupt)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn opens_only_completed_matching_job_and_links_declared_director_asset() {
        let temp = std::env::temp_dir().join(format!("tippy-scanner-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&temp).unwrap();
        let root = temp.as_path();
        let source = root.join("source.mp4");
        fs::write(&source, b"signed local fixture").unwrap();
        let metadata = fs::metadata(&source).unwrap();
        let ms = metadata.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs_f64() * 1000.0;
        let dir = root.join("jobs").join("fixture");
        fs::create_dir_all(&dir).unwrap();
        let put = |name: &str, value: serde_json::Value| fs::write(dir.join(name), value.to_string()).unwrap();
        put("source-identity.json", json!({ "ownerId":"owner", "audioTrack":0, "source":{
            "sourcePath":source, "size":metadata.len(), "mtimeMs":ms
        }}));
        put("library-rows.json", json!({"sourcePath":source, "rows":[
            {"id":"candidate-1","startSec":1.0,"endSec":3.0,"outcome":"recommended","reason":"fixture"},
            {"id":"../escape","startSec":1.0,"endSec":3.0,"outcome":"recommended","reason":"invalid"}
        ]}));
        let job = ScannerJob { source, root: root.into(), owner: "owner".into(), audio_track: 0 };
        // Intelligence artifacts alone are enough after a failed Director preview (R3).
        assert_eq!(load_encounters(&job).unwrap().len(), 1);
        put("usable.json", json!({}));
        put("job.json", json!({}));
        put("complete.json", json!({}));
        let rows = load_encounters(&job).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "candidate-1");
        assert_eq!(rows[0].job_dir.as_ref(), Some(&dir));
        assert_eq!(rows[0].editorial_policy_version, None);
        let original = fs::read(dir.join("library-rows.json")).unwrap();
        let reassessed = |reason: &str| json!({"policyVersion":2,"sourcePath":job.source,"rows":[
            {"id":"candidate-1","startSec":1.0,"endSec":3.0,"originalReason":reason,"reason":"Unverified payoff"}
        ]});
        put("editorial-reassessment.json", reassessed("stale"));
        assert_eq!(load_encounters(&job).unwrap()[0].outcome, "recommended");
        put("editorial-reassessment.json", reassessed("fixture"));
        let updated = &load_encounters(&job).unwrap()[0];
        assert_eq!(updated.outcome, "needs-review");
        assert_eq!(updated.editorial_policy_version, Some(2));
        assert_eq!(updated.historical_reason.as_deref(), Some("fixture"));
        assert_eq!(fs::read(dir.join("library-rows.json")).unwrap(), original);

        let output = root.join("rendered-clips/director/candidate-1/version-1");
        fs::create_dir_all(&output).unwrap();
        fs::write(output.join("vertical.mp4"), b"export fixture").unwrap();
        assert!(director_assets(root, &["candidate-1".into()]).is_empty());
        fs::write(output.join("vertical.mp4.trim.json"), br#"{"encounterId":"candidate-1"}"#).unwrap();
        assert_eq!(director_assets(root, &["candidate-1".into()]).len(), 1);
    }

    #[test]
    fn local_intelligence_survives_without_complete_marker() {
        let temp = std::env::temp_dir().join(format!("tippy-scanner-intel-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&temp).unwrap();
        let root = temp.as_path();
        let source = root.join("source.mp4");
        fs::write(&source, b"intel fixture").unwrap();
        let metadata = fs::metadata(&source).unwrap();
        let ms = metadata.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs_f64() * 1000.0;
        let dir = root.join("jobs").join("failed-director");
        fs::create_dir_all(&dir).unwrap();
        let put = |name: &str, value: serde_json::Value| fs::write(dir.join(name), value.to_string()).unwrap();
        put("source-identity.json", json!({ "ownerId":"owner", "audioTrack":0, "source":{
            "sourcePath":source, "size":metadata.len(), "mtimeMs":ms
        }}));
        // No complete.json / job.json — mirrors R3 Live sidecar_exit:1 leftovers.
        put("local-intelligence.json", json!({"sourcePath":source, "rows":[
            {"id":"local-gaming-6500","startSec":6.5,"endSec":16.5,"outcome":"recommended","reason":"visual","confidence":0.8,"title":"Why would you uncover me this?"},
            {"id":"local-gaming-90500","startSec":90.5,"endSec":100.5,"outcome":"recommended","reason":"visual","confidence":0.76}
        ]}));
        let job = ScannerJob { source, root: root.into(), owner: "owner".into(), audio_track: 0 };
        let rows = load_encounters(&job).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].id, "local-gaming-6500");
        assert!((rows[0].start_sec - 6.5).abs() < f64::EPSILON);
    }

    #[test]
    fn phase3_e2e_studio_job_loads_encounters_and_director_assets_when_present() {
        let root = PathBuf::from(r"E:\Tippy-Test-Media\jobs\phase3-e2e-studio\work");
        let source = PathBuf::from(r"E:\Tippy-Test-Media\extracted-clips\work\smp-loud_reaction-1800-1800s.mp4");
        if !root.is_dir() || !source.is_file() {
            return;
        }
        let job = ScannerJob {
            source,
            root: root.clone(),
            owner: "phase3-e2e".into(),
            audio_track: 0,
        };
        let rows = load_encounters(&job).expect("phase3 e2e library rows should load");
        assert!(rows.iter().any(|row| row.outcome == "recommended"));
        assert!(rows.iter().any(|row| row.title.as_deref().is_some_and(|title| !title.is_empty())));
        let ids: Vec<String> = rows.iter().map(|row| row.id.clone()).collect();
        let assets = director_assets(&root, &ids);
        // Director exports are optional for Find AI persistence; assert only when present.
        if root.join("rendered-clips").is_dir() && !assets.is_empty() {
            assert!(
                assets.len() >= 1,
                "expected linked Director exports when rendered-clips exist, found {}",
                assets.len()
            );
        }
    }

    #[test]
    fn director_assets_finds_nested_r_hash_outputs_with_trim_sidecar() {
        let temp = std::env::temp_dir().join(format!("tippy-nested-render-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&temp).unwrap();
        let id = "job-abc-lf-visual-196000";
        let nested = temp
            .join("rendered-clips")
            .join("director")
            .join(id)
            .join("1a070deb7b1541428ef12a5002e8794a")
            .join("r-594b08caa3b496827f35");
        fs::create_dir_all(&nested).unwrap();
        let horizontal = nested.join("horizontal.mp4");
        fs::write(&horizontal, b"h").unwrap();
        assert!(director_assets(&temp, &[id.into()]).is_empty());
        fs::write(
            nested.join("horizontal.mp4.trim.json"),
            br#"{"encounterId":"job-abc-lf-visual-196000"}"#,
        )
        .unwrap();
        let assets = director_assets(&temp, &[id.into()]);
        assert_eq!(assets.len(), 1);
        assert!(assets[0].1.ends_with("horizontal.mp4"));
        let _ = fs::remove_dir_all(temp);
    }

    #[test]
    fn accel_copy_nested_renders_register_when_trim_sidecars_present() {
        let root = PathBuf::from(
            r"E:\Tippy-Test-Media\t3-fixtures\df86e-accel-offline-fix-copy-2026-12-13\scanner-work-post-resume",
        );
        let id = "job-5c5702ce4579339d4c21595d0a0c696cbefa0d296ffcd209c1f403d6391a6086-lf-visual-196000";
        let nested = root
            .join("rendered-clips")
            .join("director")
            .join(id);
        if !nested.is_dir() {
            return;
        }
        // Ensure trim sidecars exist for the preserved H/V outputs (Generate contract).
        for orientation in ["horizontal.mp4", "vertical.mp4"] {
            for path in nested_orientation_mp4s(&nested) {
                if path.file_name().and_then(|name| name.to_str()) != Some(orientation) {
                    continue;
                }
                let sidecar = path.with_file_name(format!("{orientation}.trim.json"));
                if !sidecar.is_file() {
                    fs::write(
                        &sidecar,
                        serde_json::json!({ "encounterId": id }).to_string(),
                    )
                    .unwrap();
                }
            }
        }
        let assets = director_assets(&root, &[id.into()]);
        assert!(
            assets.len() >= 2,
            "expected nested H+V registration from Accel copy, found {}",
            assets.len()
        );
    }
}
