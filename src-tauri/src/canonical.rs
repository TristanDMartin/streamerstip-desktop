//! Browse / import bridge onto the existing tippy-vod-scanner job path.
//! Does not implement a second intelligence engine — only readiness, planning,
//! Guard-gated spawn args, and encounter→moment mapping.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::flags::{self, FeatureFlags};
use crate::project::{Moment, MomentScores};
use crate::scanner_library::ScannerEncounter;

/// Free VRAM below this → Qwen temporal marked degraded (SigLIP may still run).
pub const QWEN_MIN_FREE_VRAM_MB: f64 = 4096.0;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalReadiness {
    pub flag_enabled: bool,
    /// True when Guard admitted a process-local canonical session (SAFE_STARTUP may still be on).
    pub session_authorized: bool,
    /// Effective post-override enablement used for Browse/import planning.
    pub effective_enabled: bool,
    /// Selected Browse engine: "canonical" | "scout" | "blocked".
    pub selected_engine: String,
    /// Full canonical job may start (never falls back to Rust Scout while effective).
    pub can_run: bool,
    pub scout_fallback_forbidden: bool,
    pub safe_startup_active: bool,
    pub speech_ready: bool,
    pub ocr_ready: bool,
    pub vision_ready: bool,
    pub qwen_ready: bool,
    pub scanner_cli: Option<String>,
    pub speech_python: Option<String>,
    pub ocr_python: Option<String>,
    pub vision_python: Option<String>,
    pub director_worker: Option<String>,
    pub free_vram_mb: Option<f64>,
    /// Resolved faster-whisper model id (HF / CT2), never a ggml path.
    pub faster_whisper_model: Option<String>,
    pub faster_whisper_model_ready: bool,
    pub rapid_ocr_ready: bool,
    pub siglip_ready: bool,
    pub qwen_model_ready: bool,
    pub degraded: Vec<String>,
    pub reasons: Vec<String>,
    pub blocked_reason: Option<String>,
}

pub fn readiness(feature_flags: &FeatureFlags) -> CanonicalReadiness {
    let session_authorized = crate::guard::is_canonical_session_authorized();
    let flag_enabled = feature_flags.desktop_vod_intelligence || session_authorized;
    let safe_startup_active = matches!(
        std::env::var("TIPPY_SAFE_STARTUP").as_deref(),
        Ok("1") | Ok("true") | Ok("TRUE")
    );
    let mut reasons = Vec::new();
    let mut degraded = Vec::new();
    // Sticky crash-clear notes must not block ordinary Scout unless a forbid is active.
    let blocked_reason = if flag_enabled || crate::guard::canonical_scout_fallback_forbidden() {
        crate::guard::canonical_session_block_reason()
    } else {
        None
    };
    if let Some(reason) = blocked_reason.as_ref() {
        reasons.push(format!("canonical session blocked: {reason}"));
    }
    if !flag_enabled {
        reasons.push("desktop_vod_intelligence is off (no Guard session authorization)".into());
    }
    let root = flags::resolved_streamerstip_react_root(feature_flags);
    let scanner_cli = root.as_ref().and_then(|value| {
        let cli = Path::new(value).join("services/tippy-vod-scanner/src/cli.ts");
        cli.is_file().then(|| cli.display().to_string())
    });
    if scanner_cli.is_none() {
        reasons.push("tippy-vod-scanner cli.ts not found (set TIPPY_STREAMERSTIP_REACT_ROOT or streamerstipReactRoot)".into());
    }
    let speech_python = env_python("TIPPY_FASTER_WHISPER_PYTHON");
    let ocr_python = env_python("TIPPY_OCR_PYTHON");
    let vision_python = env_python("TIPPY_VISION_PYTHON");
    let speech_ready = speech_python.is_some();
    let ocr_ready = ocr_python.is_some();
    let vision_ready = vision_python.is_some();
    let (faster_whisper_model, faster_whisper_model_ready) = resolve_faster_whisper_model();
    let rapid_ocr_ready = ocr_ready;
    let siglip_ready = vision_ready && hf_hub_model_present("models--google--siglip-base-patch16-224");
    let qwen_model_ready = vision_ready && hf_hub_model_present("models--Qwen--Qwen3-VL-2B-Instruct");
    if !speech_ready {
        reasons.push(
            "blocked:component=faster-whisper-python TIPPY_FASTER_WHISPER_PYTHON missing or not a file"
                .into(),
        );
    }
    if !faster_whisper_model_ready {
        reasons.push(format!(
            "blocked:component=faster-whisper-model TIPPY_WHISPER_MODEL must be HF/CT2 id (got {:?}); ggml is for TIPPY_WHISPER_CPP_MODEL only",
            std::env::var("TIPPY_WHISPER_MODEL").ok()
        ));
    }
    if !ocr_ready {
        degraded.push("RapidOCR unavailable — OCR stage will degrade".into());
    }
    if !vision_ready {
        degraded.push("Vision Python unavailable — SigLIP/Qwen will degrade to histogram nomination".into());
    }
    if vision_ready && !siglip_ready {
        reasons.push(
            "blocked:component=siglip HF cache models--google--siglip-base-patch16-224 missing".into(),
        );
    }
    if vision_ready && !qwen_model_ready {
        reasons.push(
            "blocked:component=qwen3-vl HF cache models--Qwen--Qwen3-VL-2B-Instruct missing".into(),
        );
    }
    let director_worker = root.as_ref().and_then(|value| {
        let path = Path::new(value).join("services/tippy-vod-scanner/src/desktopDirector.ts");
        path.is_file().then(|| path.display().to_string())
    });
    if director_worker.is_none() {
        reasons.push("desktopDirector.ts missing in scanner checkout".into());
    }
    let free_vram_mb = free_vram_mb();
    let mut qwen_ready = vision_ready;
    if vision_ready {
        match free_vram_mb {
            Some(free) if free < QWEN_MIN_FREE_VRAM_MB => {
                qwen_ready = false;
                degraded.push(format!(
                    "Qwen deferred: free VRAM {free:.0} MB < {QWEN_MIN_FREE_VRAM_MB:.0} MB ceiling"
                ));
            }
            None => {
                degraded.push(
                    "Qwen VRAM unknown (nvidia-smi unavailable) — temporal path may defer at runtime"
                        .into(),
                );
            }
            _ => {}
        }
    }
    // Minimum to start the canonical job: effective enable + CLI + speech model + Director.
    // OCR/vision gaps degrade stages; they do not unlock Rust Scout — unless SigLIP/Qwen
    // caches are required for this Preview canonical retest path (can_run stays strict).
    let scout_fallback_forbidden =
        flag_enabled || crate::guard::canonical_scout_fallback_forbidden();
    let effective_enabled = flag_enabled && blocked_reason.is_none();
    let can_run = effective_enabled
        && scanner_cli.is_some()
        && speech_ready
        && faster_whisper_model_ready
        && director_worker.is_some()
        && (!vision_ready || (siglip_ready && qwen_model_ready));
    let selected_engine = if scout_fallback_forbidden && !can_run {
        "blocked".into()
    } else if can_run || effective_enabled {
        "canonical".into()
    } else {
        "scout".into()
    };
    CanonicalReadiness {
        flag_enabled,
        session_authorized,
        effective_enabled,
        selected_engine,
        can_run,
        scout_fallback_forbidden,
        safe_startup_active,
        speech_ready,
        ocr_ready,
        vision_ready,
        qwen_ready: qwen_ready && qwen_model_ready,
        scanner_cli,
        speech_python,
        ocr_python,
        vision_python,
        director_worker,
        free_vram_mb,
        faster_whisper_model,
        faster_whisper_model_ready,
        rapid_ocr_ready,
        siglip_ready,
        qwen_model_ready,
        degraded,
        reasons,
        blocked_reason,
    }
}

fn resolve_faster_whisper_model() -> (Option<String>, bool) {
    let raw = std::env::var("TIPPY_WHISPER_MODEL").unwrap_or_else(|_| {
        crate::packaged_runtime::FASTER_WHISPER_HF_MODEL.to_string()
    });
    if raw.is_empty() {
        return (None, false);
    }
    let path = Path::new(&raw);
    if path.extension().is_some_and(|ext| ext == "bin") || raw.contains("ggml") {
        return (Some(raw), false);
    }
    let hub_ok = hf_hub_model_present("models--Systran--faster-whisper-small.en")
        || raw == "small.en"
        || raw.contains("faster-whisper");
    (Some(raw), hub_ok)
}

fn hf_hub_model_present(folder: &str) -> bool {
    let mut roots = Vec::new();
    if let Ok(hub) = std::env::var("HUGGINGFACE_HUB_CACHE") {
        roots.push(PathBuf::from(hub));
    }
    if let Ok(home) = std::env::var("HF_HOME") {
        roots.push(PathBuf::from(home).join("hub"));
    }
    if let Ok(runtime) = std::env::var("TIPPY_PACKAGED_RUNTIME") {
        roots.push(PathBuf::from(runtime).join("models/huggingface/hub"));
    }
    roots.into_iter().any(|root| root.join(folder).is_dir())
}

fn free_vram_mb() -> Option<f64> {
    // Readiness/preflight can run on the UI thread — use cache only.
    let host = crate::resources::cached_host_metrics();
    match (host.vram_total_mb, host.vram_used_mb) {
        (Some(total), Some(used)) if total >= used => Some(total - used),
        _ => None,
    }
}

fn env_python(key: &str) -> Option<String> {
    std::env::var_os(key).and_then(|value| {
        let path = PathBuf::from(value);
        path.is_file().then(|| path.display().to_string())
    })
}

/// True when Browse/import must use the canonical scanner job (not Rust Scout).
pub fn uses_canonical_import(feature_flags: &FeatureFlags) -> bool {
    feature_flags.desktop_vod_intelligence || crate::guard::is_canonical_session_authorized()
}

/// When canonical is required for this session (flag/session) but cannot run,
/// Browse must fail closed (never silently plan Rust Scout).
pub fn refuse_scout_fallback(feature_flags: &FeatureFlags) -> Option<String> {
    let ready = readiness(feature_flags);
    if !ready.scout_fallback_forbidden {
        return None;
    }
    // Only skip the refuse when canonical will actually be selected and can run.
    // A blocked authorize (forbidden sticky, session not authorized) must never Scout.
    if uses_canonical_import(feature_flags) && ready.can_run {
        return None;
    }
    Some(
        ready
            .blocked_reason
            .or_else(|| ready.reasons.first().cloned())
            .unwrap_or_else(|| {
                "Canonical intelligence is required for this session but is not runnable.".into()
            }),
    )
}

/// Find AI never silently defaults to Rust Scout.
/// Pass `allow_legacy_scout=false` for production routing; unit FakeEngine suites
/// may pass true via [`find_ai_legacy_scout_allowed`].
pub fn refuse_find_ai_silent_scout(
    feature_flags: &FeatureFlags,
    allow_legacy_scout: bool,
) -> Option<String> {
    if uses_canonical_import(feature_flags) {
        return None;
    }
    if allow_legacy_scout {
        return None;
    }
    Some(
        "Find AI uses Tippy VOD Intelligence (canonical). Scout is not the silent default — enable desktop_vod_intelligence or authorize a Guard session."
            .into(),
    )
}

/// Legacy Scout for Find AI is allowed only in unit tests or when explicitly opted in.
pub fn find_ai_legacy_scout_allowed() -> bool {
    if matches!(
        std::env::var("TIPPY_ALLOW_LEGACY_SCOUT").as_deref(),
        Ok("1") | Ok("true") | Ok("TRUE")
    ) {
        return true;
    }
    cfg!(test)
}

pub fn scanner_work_dir(project_root: &Path, project_id: &str, media_id: &str) -> PathBuf {
    project_root
        .join("projects")
        .join(project_id)
        .join("derived")
        .join(media_id)
        .join("scanner-work")
}

pub fn job_argv(cli: &str, source: &Path, out_dir: &Path, owner: &str, audio_track: u32) -> Vec<String> {
    vec![
        "--experimental-strip-types".into(),
        cli.into(),
        "job".into(),
        "--file".into(),
        source.display().to_string(),
        "--out".into(),
        out_dir.display().to_string(),
        "--owner".into(),
        owner.into(),
        "--desktop-local".into(),
        "true".into(),
        "--consent".into(),
        "creator_authorized_local_file".into(),
        "--audio-track".into(),
        audio_track.to_string(),
        // Enable existing YuNet FaceDetectorYN when weights + vision venv are present.
        // Falls back to motion inside the engine when YuNet is unavailable.
        "--face".into(),
        "yunet".into(),
        // Never pass --claude-mock. --fresh-analysis is opt-in; default is cache identity.
    ]
}

/// Map scanner library rows into project moments.
/// Recommended and Needs Review become moments; false-positive / Rejected stay library-only.
/// Editorial version bounds (social preferred) become the moment window when present.
/// Duplicate rows stay as separate moments. Canonical groups are copied after mapping.
pub fn moments_from_encounters(media_id: &str, rows: &[ScannerEncounter]) -> Vec<Moment> {
    let mut moments = Vec::new();
    for row in rows {
        if !matches!(row.outcome.as_str(), "recommended" | "needs-review") {
            continue;
        }
        if menu_or_loading_should_stay_library_only(row) {
            continue;
        }
        let (start_sec, end_sec) = editorial_bounds(row).unwrap_or((row.start_sec, row.end_sec));
        if !start_sec.is_finite() || !end_sec.is_finite() || end_sec <= start_sec {
            continue;
        }
        let start_ms = (start_sec * 1000.0).round().max(0.0) as u64;
        let end_ms = (end_sec * 1000.0).round().max(0.0) as u64;
        if end_ms <= start_ms {
            continue;
        }
        let confidence = row.confidence.unwrap_or(0.5).clamp(0.0, 1.0);
        let category = if row.outcome == "needs-review" {
            "Needs Review".into()
        } else {
            "Recommended".into()
        };
        let quote = creator_moment_title(row);
        let explanation = row
            .description
            .clone()
            .filter(|text| !text.trim().is_empty())
            .unwrap_or_else(|| row.reason.clone());
        moments.push(Moment {
            moment_id: format!("enc_{}", row.id),
            media_id: media_id.into(),
            start_ms,
            end_ms,
            usable_ms: end_ms.saturating_sub(start_ms),
            category,
            quote,
            explanation,
            preview_path: row
                .thumbnail_path
                .as_ref()
                .map(|path| path.display().to_string()),
            scores: MomentScores {
                hook_strength: confidence,
                emotion: confidence * 0.8,
                clarity: confidence,
                payoff: confidence * 0.85,
                pacing: 0.55,
                standalone_context: confidence,
            },
        });
    }
    moments
}

fn creator_moment_title(row: &ScannerEncounter) -> String {
    let candidates = [
        row.title.clone(),
        row.description.clone(),
        row.why_worth_clipping.clone(),
        Some(row.reason.clone()),
    ];
    for candidate in candidates.into_iter().flatten() {
        let text = candidate.trim();
        if text.is_empty() || is_internal_moment_title(text) {
            continue;
        }
        return text.to_string();
    }
    row.reason.clone()
}

fn is_internal_moment_title(text: &str) -> bool {
    let value = text.trim().to_ascii_lowercase();
    value == "unexpected visual beat"
        || value == "visual beat under review"
        || value == "speech moment under review"
        || value.contains("eligible without speech")
        || value.contains("significant visual change")
        || value.starts_with("encounter at ")
}

pub fn desktop_moment_id(library_row_id: &str) -> String {
    let id = library_row_id.trim();
    if id.starts_with("enc_") {
        id.to_string()
    } else {
        format!("enc_{id}")
    }
}

fn moment_id_set(moments: &[Moment]) -> std::collections::HashSet<String> {
    moments
        .iter()
        .map(|moment| moment.moment_id.clone())
        .collect()
}

/// Engine persist prefixes `enc_` onto job-scoped library ids
/// (`enc_job-<jobId>-<libraryRowId>`). Desktop moments stay `enc_<libraryRowId>`.
fn library_row_id_from_engine_moment_id(candidate_id: &str) -> Option<&str> {
    let id = candidate_id.trim();
    let rest = id.strip_prefix("enc_").unwrap_or(id);
    let after_job = rest.strip_prefix("job-")?;
    let (job, row) = after_job.split_once('-')?;
    if job.len() < 8 || row.is_empty() || !job.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    Some(row)
}

fn resolve_canonical_moment_id(
    candidate_id: &str,
    moment_ids: &std::collections::HashSet<String>,
) -> Option<String> {
    let id = candidate_id.trim();
    if id.is_empty() {
        return None;
    }
    if moment_ids.contains(id) {
        return Some(id.to_string());
    }
    let prefixed = desktop_moment_id(id);
    if moment_ids.contains(&prefixed) {
        return Some(prefixed);
    }
    let row_id = library_row_id_from_engine_moment_id(id)?;
    if moment_ids.contains(row_id) {
        return Some(row_id.to_string());
    }
    let mapped = desktop_moment_id(row_id);
    moment_ids.contains(&mapped).then_some(mapped)
}

/// Remap engine or library ids onto `enc_<libraryRowId>` and accept the payload
/// only when every member exists on the mapped project moments.
pub fn remap_canonical_highlights(
    payload: &serde_json::Value,
    moments: &[Moment],
) -> Option<serde_json::Value> {
    if payload.get("schemaVersion").and_then(|value| value.as_u64()) != Some(1) {
        return None;
    }
    let groups = payload.get("groups")?.as_array()?;
    if !moments.is_empty() && groups.is_empty() {
        return None;
    }
    let moment_ids = moment_id_set(moments);
    let mut seen = std::collections::HashSet::new();
    let mut remapped_groups = Vec::new();
    for group in groups {
        let representative = group.get("representativeId")?.as_str()?;
        let members = group.get("memberIds")?.as_array()?;
        if members.is_empty() {
            return None;
        }
        let mut member_ids = Vec::new();
        for member in members {
            let resolved = resolve_canonical_moment_id(member.as_str()?, &moment_ids)?;
            if !seen.insert(resolved.clone()) {
                return None;
            }
            member_ids.push(resolved);
        }
        let representative_id = resolve_canonical_moment_id(representative, &moment_ids)?;
        if !member_ids.iter().any(|id| id == &representative_id) {
            return None;
        }
        let mut next = group.clone();
        if let Some(object) = next.as_object_mut() {
            object.insert(
                "representativeId".into(),
                serde_json::Value::String(representative_id),
            );
            object.insert(
                "memberIds".into(),
                serde_json::Value::Array(
                    member_ids
                        .into_iter()
                        .map(serde_json::Value::String)
                        .collect(),
                ),
            );
        }
        remapped_groups.push(next);
    }
    Some(serde_json::json!({
        "schemaVersion": 1,
        "groups": remapped_groups,
    }))
}

fn read_canonical_highlights_file(path: &Path) -> Option<serde_json::Value> {
    let raw = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    value.get("canonicalHighlights").cloned()
}

fn scanner_highlight_paths(scanner_work: &Path) -> Vec<PathBuf> {
    let mut candidates = vec![
        scanner_work.join("local-intelligence.json"),
        scanner_work.join("library-rows.json"),
    ];
    if let Ok(entries) = std::fs::read_dir(scanner_work.join("jobs")) {
        let mut job_dirs: Vec<PathBuf> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.is_dir())
            .collect();
        job_dirs.sort();
        for dir in job_dirs {
            candidates.push(dir.join("local-intelligence.json"));
            candidates.push(dir.join("library-rows.json"));
        }
    }
    candidates
}

fn payload_member_count(payload: &serde_json::Value) -> usize {
    payload
        .get("groups")
        .and_then(|groups| groups.as_array())
        .map(|groups| {
            groups
                .iter()
                .map(|group| {
                    group
                        .get("memberIds")
                        .and_then(|members| members.as_array())
                        .map(|members| members.len())
                        .unwrap_or(0)
                })
                .sum()
        })
        .unwrap_or(0)
}

/// Remapped payload whose member ids all exist on the mapped moments.
/// When several scanner manifests are valid, keep the one that covers more members.
pub fn remapped_canonical_highlights_from_scanner_work(
    scanner_work: &Path,
    moments: &[Moment],
) -> Option<serde_json::Value> {
    let mut best: Option<serde_json::Value> = None;
    let mut best_count = 0;
    for path in scanner_highlight_paths(scanner_work) {
        let Some(payload) = read_canonical_highlights_file(&path) else {
            continue;
        };
        let Some(remapped) = remap_canonical_highlights(&payload, moments) else {
            continue;
        };
        let count = payload_member_count(&remapped);
        if best.is_none() || count > best_count {
            best_count = count;
            best = Some(remapped);
        }
    }
    best
}

pub fn copy_canonical_highlights_after_mapping(
    project: &mut crate::project::Project,
    scanner_work: &Path,
) {
    let from_scanner =
        remapped_canonical_highlights_from_scanner_work(scanner_work, &project.moments);
    let from_project = project
        .canonical_highlights
        .as_ref()
        .and_then(|payload| remap_canonical_highlights(payload, &project.moments));
    project.canonical_highlights = from_scanner.or(from_project);
}

/// Recover remapped groups for an already-saved project that still has scanner
/// artifacts and no valid `canonicalHighlights`. Does not reanalyze.
pub fn recover_canonical_highlights_from_project_media(
    project: &mut crate::project::Project,
    project_root: &Path,
) -> bool {
    if project.moments.is_empty() {
        return false;
    }
    let before = project.canonical_highlights.clone();
    if let Some(payload) = project.canonical_highlights.clone() {
        if let Some(remapped) = remap_canonical_highlights(&payload, &project.moments) {
            project.canonical_highlights = Some(remapped);
        }
    }
    let valid = project
        .canonical_highlights
        .as_ref()
        .and_then(|payload| remap_canonical_highlights(payload, &project.moments))
        .is_some();
    if !valid {
        let mut media_ids: Vec<String> = project
            .media
            .iter()
            .map(|media| media.media_id.clone())
            .collect();
        for moment in &project.moments {
            if !media_ids.iter().any(|id| id == &moment.media_id) {
                media_ids.push(moment.media_id.clone());
            }
        }
        for media_id in media_ids {
            let scanner_work = scanner_work_dir(project_root, &project.project_id, &media_id);
            if !scanner_work.is_dir() {
                continue;
            }
            copy_canonical_highlights_after_mapping(project, &scanner_work);
            if project.canonical_highlights.is_some() {
                break;
            }
        }
    }
    project.canonical_highlights != before
}

fn menu_or_loading_should_stay_library_only(row: &ScannerEncounter) -> bool {
    let reason = row
        .diagnosis
        .as_ref()
        .and_then(|value| value.get("reason"))
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    row.diagnosis
        .as_ref()
        .and_then(|value| value.get("blocker"))
        .and_then(|value| value.as_str())
        == Some("insufficient-editorial-significance")
        && reason.contains("menu")
}

fn editorial_bounds(row: &ScannerEncounter) -> Option<(f64, f64)> {
    let editorial = row.editorial.as_ref()?;
    let versions = editorial.get("versions")?.as_array()?;
    let mut social: Option<(f64, f64, bool)> = None;
    let mut full: Option<(f64, f64)> = None;
    let mut quick: Option<(f64, f64)> = None;
    for cut in versions {
        let Some(id) = cut.get("id").and_then(|value| value.as_str()) else {
            continue;
        };
        let Some(start) = cut.get("startSec").and_then(|value| value.as_f64()) else {
            continue;
        };
        let Some(end) = cut.get("endSec").and_then(|value| value.as_f64()) else {
            continue;
        };
        if end <= start {
            continue;
        }
        let content = cut
            .get("boundary")
            .and_then(|value| value.as_str())
            == Some("content");
        match id {
            "social" => social = Some((start, end, content)),
            "full" => full = Some((start, end)),
            "quick" => quick = Some((start, end)),
            _ => {}
        }
    }
    // Prefer a content-backed social cut. If social is only a speech-fallback shrink
    // (<< full window), keep the full nominated cause→payoff span instead.
    if let (Some((s0, s1, content)), Some((f0, f1))) = (social, full) {
        let social_dur = s1 - s0;
        let full_dur = f1 - f0;
        if content || full_dur <= 0.0 || social_dur >= full_dur * 0.6 {
            return Some((s0, s1));
        }
        return Some((f0, f1));
    }
    social
        .map(|(start, end, _)| (start, end))
        .or(full)
        .or(quick)
}

/// Map scanner `transcript.json` (passages + words) into desktop caption segments.
/// Searches `scanner-work/jobs/*/transcript.json` without re-running ASR.
pub fn transcript_segments_from_scanner_work(
    scanner_work: &Path,
) -> Option<Vec<crate::project::TranscriptSegment>> {
    let jobs = scanner_work.join("jobs");
    let transcript_path = if scanner_work.join("transcript.json").is_file() {
        scanner_work.join("transcript.json")
    } else if jobs.is_dir() {
        std::fs::read_dir(&jobs)
            .ok()?
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.path().join("transcript.json"))
            .find(|path| path.is_file())?
    } else {
        return None;
    };
    let raw = std::fs::read_to_string(transcript_path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    // Desktop scanner writes word timestamps under sourceWords; `words` is often a count.
    let words = value
        .get("sourceWords")
        .and_then(|item| item.as_array())
        .or_else(|| value.get("words").and_then(|item| item.as_array()))
        .cloned()
        .unwrap_or_default();
    // Longform jobs may omit passages while still carrying Whisper sourceWords.
    let passages = value
        .get("passages")
        .and_then(|item| item.as_array())
        .cloned()
        .unwrap_or_default();
    if passages.is_empty() && !words.is_empty() {
        let passage_words = words
            .iter()
            .filter_map(|word| {
                let w_start = word.get("startSec")?.as_f64()?;
                let w_end = word.get("endSec")?.as_f64()?;
                let w_text = word
                    .get("word")
                    .or_else(|| word.get("text"))
                    .and_then(|item| item.as_str())?
                    .trim();
                if w_text.is_empty() || w_end <= w_start {
                    return None;
                }
                Some(crate::project::TranscriptWord {
                    start_ms: (w_start * 1000.0).round().max(0.0) as u64,
                    end_ms: (w_end * 1000.0).round().max(0.0) as u64,
                    text: w_text.into(),
                })
            })
            .collect::<Vec<_>>();
        if passage_words.is_empty() {
            return None;
        }
        let start_ms = passage_words[0].start_ms;
        let end_ms = passage_words.last().map(|word| word.end_ms).unwrap_or(start_ms);
        let text = passage_words
            .iter()
            .map(|word| word.text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let profanity = crate::speech::flags_profanity(&text);
        return Some(vec![crate::project::TranscriptSegment {
            segment_id: "scan_seg_source_words".into(),
            start_ms,
            end_ms,
            text,
            speaker: None,
            profanity,
            words: passage_words,
        }]);
    }
    let mut segments = Vec::new();
    for (index, passage) in passages.iter().enumerate() {
        let start_sec = passage.get("startSec")?.as_f64()?;
        let end_sec = passage.get("endSec")?.as_f64()?;
        let text = passage
            .get("text")
            .and_then(|item| item.as_str())
            .unwrap_or("")
            .trim();
        if text.is_empty() || end_sec <= start_sec {
            continue;
        }
        let start_ms = (start_sec * 1000.0).round().max(0.0) as u64;
        let end_ms = (end_sec * 1000.0).round().max(0.0) as u64;
        let passage_words = words
            .iter()
            .filter_map(|word| {
                let w_start = word.get("startSec")?.as_f64()?;
                let w_end = word.get("endSec")?.as_f64()?;
                let w_text = word
                    .get("word")
                    .or_else(|| word.get("text"))
                    .and_then(|item| item.as_str())?
                    .trim();
                if w_text.is_empty() || w_end <= w_start {
                    return None;
                }
                if w_end < start_sec - 0.05 || w_start > end_sec + 0.05 {
                    return None;
                }
                Some(crate::project::TranscriptWord {
                    start_ms: (w_start * 1000.0).round().max(0.0) as u64,
                    end_ms: (w_end * 1000.0).round().max(0.0) as u64,
                    text: w_text.into(),
                })
            })
            .collect::<Vec<_>>();
        segments.push(crate::project::TranscriptSegment {
            segment_id: format!("scan_seg_{index}"),
            start_ms,
            end_ms,
            text: text.into(),
            speaker: None,
            profanity: crate::speech::flags_profanity(text),
            words: passage_words,
        });
    }
    (!segments.is_empty()).then_some(segments)
}

/// Flatten stored transcript words for Director. Phrase captions are not words.
pub fn source_words_json(
    segments: &[crate::project::TranscriptSegment],
) -> Vec<serde_json::Value> {
    let mut words = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    for segment in segments {
        for word in &segment.words {
            let text = word.text.trim();
            if text.is_empty() || word.end_ms <= word.start_ms {
                continue;
            }
            let key = (word.start_ms, word.end_ms, text.to_string());
            if !seen.insert(key) {
                continue;
            }
            words.push(serde_json::json!({
                "word": text,
                "startSec": word.start_ms as f64 / 1000.0,
                "endSec": word.end_ms as f64 / 1000.0,
            }));
        }
    }
    words
}

pub fn transcript_from_job_dir(job_dir: &Path) -> Option<Vec<crate::project::TranscriptSegment>> {
    transcript_segments_from_scanner_work(job_dir).or_else(|| {
        job_dir
            .parent()
            .and_then(Path::parent)
            .and_then(transcript_segments_from_scanner_work)
    })
}

pub fn source_words_from_job_dir(job_dir: &Path) -> Vec<serde_json::Value> {
    transcript_from_job_dir(job_dir)
        .map(|segments| source_words_json(&segments))
        .unwrap_or_default()
}

/// Component readiness labels for operator reports (no inference).
pub fn component_status(ready: &CanonicalReadiness) -> Vec<(&'static str, &'static str)> {
    vec![
        (
            "faster-whisper (TIPPY_FASTER_WHISPER_PYTHON)",
            if ready.speech_python.is_some() {
                "path present — functional only after provider import succeeds at runtime"
            } else {
                "not ready on this desktop (env path missing)"
            },
        ),
        (
            "RapidOCR (TIPPY_OCR_PYTHON)",
            if ready.ocr_python.is_some() {
                "path present — functional only after provider import succeeds at runtime"
            } else {
                "not ready on this desktop (env path missing)"
            },
        ),
        (
            "SigLIP / Qwen vision (TIPPY_VISION_PYTHON)",
            if ready.vision_python.is_some() {
                "path present — Qwen loads only when VRAM headroom check passes; may degrade"
            } else {
                "not ready on this desktop (env path missing)"
            },
        ),
        (
            "desktopDirector / tippy-media",
            if ready.director_worker.is_some() {
                "worker file present — export path exists when flag on"
            } else {
                "not ready (desktopDirector.ts missing)"
            },
        ),
        (
            "Rust Whisper Scout (legacy Browse)",
            if ready.flag_enabled {
                "bypassed when desktop_vod_intelligence is on"
            } else {
                "not the Find AI silent default — enable canonical or authorize Guard"
            },
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scanner_library::ScannerEncounter;
    use serde_json::json;

    #[test]
    fn import_plan_gate_follows_flag_not_scout_by_default() {
        let _lock = crate::guard::canonical_session_test_lock();
        crate::guard::reset_canonical_session_for_test();
        let mut flags = FeatureFlags::default();
        assert!(!uses_canonical_import(&flags));
        flags.desktop_vod_intelligence = true;
        assert!(uses_canonical_import(&flags));
        let ready = readiness(&flags);
        assert!(ready.scout_fallback_forbidden);
        assert!(!ready.can_run); // missing CLI/python in unit env is expected
        assert_eq!(ready.selected_engine, "blocked");
        assert!(refuse_scout_fallback(&flags).is_some());
    }

    #[test]
    fn find_ai_refuses_silent_scout_when_legacy_disallowed() {
        let _lock = crate::guard::canonical_session_test_lock();
        crate::guard::reset_canonical_session_for_test();
        let mut flags = FeatureFlags::default();
        assert!(!uses_canonical_import(&flags));
        let refused = refuse_find_ai_silent_scout(&flags, false);
        assert!(refused.is_some());
        assert!(refused.unwrap().contains("not the silent default"));
        assert!(refuse_find_ai_silent_scout(&flags, true).is_none());
        flags.desktop_vod_intelligence = true;
        assert!(refuse_find_ai_silent_scout(&flags, false).is_none());
    }

    #[test]
    fn flag_on_never_selects_scout_plan() {
        assert!(crate::runtime::plan_has_canonical(
            &crate::runtime::plan_import_canonical()
        ));
        assert!(!crate::runtime::plan_has_scout(
            &crate::runtime::plan_import_canonical()
        ));
    }

    #[test]
    fn blocked_canonical_never_falls_back_to_scout_plan() {
        let _lock = crate::guard::canonical_session_test_lock();
        crate::guard::reset_canonical_session_for_test();
        crate::guard::mark_canonical_session_blocked("unit blocked");
        let flags = FeatureFlags::default();
        assert!(!uses_canonical_import(&flags));
        assert!(refuse_scout_fallback(&flags).is_some());
        assert!(!crate::runtime::plan_has_scout(
            &crate::runtime::plan_import_canonical()
        ));
        assert!(crate::guard::canonical_scout_fallback_forbidden());
        crate::guard::reset_canonical_session_for_test();
    }

    #[test]
    fn rejected_encounters_do_not_become_moments() {
        let rows = vec![
            encounter("a", "recommended", 10.0, 25.0, None),
            encounter("b", "needs-review", 40.0, 55.0, None),
            encounter("c", "false-positive", 70.0, 80.0, None),
        ];
        let moments = moments_from_encounters("media_1", &rows);
        assert_eq!(moments.len(), 2);
        assert_eq!(moments[0].category, "Recommended");
        assert_eq!(moments[1].category, "Needs Review");
        assert!(moments.iter().all(|moment| moment.moment_id.starts_with("enc_")));
    }

    #[test]
    fn needs_review_moment_uses_evidence_title_instead_of_generic_label() {
        let mut row = encounter("review", "needs-review", 4.5, 11.5, None);
        row.title = Some("Speech moment under review".into());
        row.description = Some("Rooftop traversal before the fight".into());
        let moments = moments_from_encounters("media_1", &[row]);
        assert_eq!(moments[0].quote, "Rooftop traversal before the fight");
    }

    #[test]
    fn menu_diagnosis_does_not_become_a_moment() {
        let mut menu = encounter("menu", "needs-review", 4.0, 12.0, None);
        menu.diagnosis = Some(json!({
            "blocker": "insufficient-editorial-significance",
            "reason": "The sequence was described as a menu and supplies no independently verified gameplay event."
        }));
        let mut death = encounter("death", "needs-review", 20.0, 32.0, None);
        death.diagnosis = Some(json!({
            "blocker": "insufficient-editorial-significance",
            "reason": "A death was supported, but the available evidence did not establish a payoff."
        }));
        let moments = moments_from_encounters("media_1", &[menu, death]);
        assert_eq!(moments.len(), 1);
        assert_eq!(moments[0].moment_id, "enc_death");
    }

    #[test]
    fn social_editorial_bounds_win_over_raw_window() {
        let editorial = json!({
            "versions": [
                { "id": "quick", "startSec": 12.0, "endSec": 18.0 },
                { "id": "social", "startSec": 10.0, "endSec": 28.0, "boundary": "content" },
                { "id": "full", "startSec": 8.0, "endSec": 32.0 }
            ]
        });
        let rows = vec![encounter("soc", "recommended", 8.0, 32.0, Some(editorial))];
        let moments = moments_from_encounters("media_1", &rows);
        assert_eq!(moments.len(), 1);
        assert_eq!(moments[0].start_ms, 10_000);
        assert_eq!(moments[0].end_ms, 28_000);
        assert_eq!(moments[0].usable_ms, 18_000);
    }

    #[test]
    fn speech_fallback_social_does_not_overwrite_full_window() {
        // Cached T3 local-gaming-6500 shape: speech social 3.32s vs full 10s.
        let editorial = json!({
            "versions": [
                { "id": "quick", "startSec": 6.5, "endSec": 7.82, "boundary": "fallback" },
                { "id": "social", "startSec": 6.5, "endSec": 9.82, "boundary": "fallback" },
                { "id": "full", "startSec": 6.5, "endSec": 16.5, "boundary": "content" }
            ]
        });
        let rows = vec![encounter("t3", "recommended", 6.5, 16.5, Some(editorial))];
        let moments = moments_from_encounters("media_1", &rows);
        assert_eq!(moments.len(), 1);
        assert_eq!(moments[0].start_ms, 6_500);
        assert_eq!(moments[0].end_ms, 16_500);
        assert_eq!(moments[0].usable_ms, 10_000);
    }

    #[test]
    fn distant_identical_footage_keeps_every_mapped_moment() {
        let mut first = encounter("repeat-a", "recommended", 164.0, 174.0, None);
        first.title = Some("Door opens".into());
        first.description = Some("Door opens".into());
        first.evidence_timeline = vec![
            crate::scanner_library::EvidencePoint { at_sec: 164.0, kind: "frame".into(), text: "f1".into() },
            crate::scanner_library::EvidencePoint { at_sec: 165.0, kind: "frame".into(), text: "f2".into() },
        ];
        let mut second = encounter("repeat-b", "recommended", 1390.0, 1400.0, None);
        second.title = Some("Door opens".into());
        second.description = Some("Door opens".into());
        second.confidence = Some(0.95);
        second.evidence_timeline = first.evidence_timeline.clone();
        let moments = moments_from_encounters("media_1", &[first, second]);
        let ids: Vec<_> = moments.iter().map(|moment| moment.moment_id.as_str()).collect();
        assert_eq!(ids, vec!["enc_repeat-a", "enc_repeat-b"]);
    }

    fn write_scanner_highlights(
        scanner_work: &Path,
        job_id: &str,
        payload: serde_json::Value,
    ) {
        let job = scanner_work.join("jobs").join(job_id);
        std::fs::create_dir_all(&job).unwrap();
        std::fs::write(
            job.join("local-intelligence.json"),
            serde_json::to_vec_pretty(&json!({
                "sourcePath": "unseen.mp4",
                "rows": [],
                "canonicalHighlights": payload,
            }))
            .unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn valid_canonical_payload_survives_ingest_and_restart() {
        let root = std::env::temp_dir().join(format!("tippy-canonical-{}", uuid::Uuid::new_v4()));
        let store = crate::project::ProjectStore::new(root.clone()).unwrap();
        let mut project = store.create_project("Canonical ingest", "owner_1").unwrap();
        let media_id = "media_unseen";
        let rows = vec![
            encounter("keep", "recommended", 12.0, 20.0, None),
            encounter("copy", "recommended", 48.0, 56.0, None),
            encounter("other", "needs-review", 90.0, 98.0, None),
            encounter("ignored", "false-positive", 110.0, 118.0, None),
        ];
        project.moments = moments_from_encounters(media_id, &rows);
        project.exports.push(crate::project::ExportRecord {
            export_id: "exp_kept".into(),
            media_id: media_id.into(),
            path: "exports/kept.mp4".into(),
            created_at: "2026-12-18T00:00:00.000Z".into(),
            sequence_id: String::new(),
        });
        let scanner_work = scanner_work_dir(&store.root, &project.project_id, media_id);
        write_scanner_highlights(
            &scanner_work,
            "job-unseen",
            json!({
                "schemaVersion": 1,
                "groups": [
                    {
                        "representativeId": "keep",
                        "memberIds": ["keep", "copy"],
                        "reasons": ["repeated-footage"],
                    },
                    {
                        "representativeId": "other",
                        "memberIds": ["other"],
                    }
                ]
            }),
        );
        copy_canonical_highlights_after_mapping(&mut project, &scanner_work);
        store.save_project(&project, true).unwrap();
        let loaded = store.load_project(&project.project_id).unwrap();
        let mapped_ids: Vec<_> = loaded
            .moments
            .iter()
            .map(|moment| moment.moment_id.as_str())
            .collect();
        assert_eq!(mapped_ids, vec!["enc_keep", "enc_copy", "enc_other"]);
        let payload = loaded.canonical_highlights.expect("saved payload");
        assert_eq!(payload["schemaVersion"], 1);
        assert_eq!(payload["groups"][0]["representativeId"], "enc_keep");
        assert_eq!(
            payload["groups"][0]["memberIds"],
            json!(["enc_keep", "enc_copy"])
        );
        assert_eq!(payload["groups"][1]["memberIds"], json!(["enc_other"]));
        assert_eq!(loaded.exports.len(), 1);
        assert_eq!(loaded.exports[0].export_id, "exp_kept");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn missing_canonical_member_falls_back_without_dropping_moments() {
        let root = std::env::temp_dir().join(format!("tippy-canonical-miss-{}", uuid::Uuid::new_v4()));
        let store = crate::project::ProjectStore::new(root.clone()).unwrap();
        let mut project = store.create_project("Canonical fallback", "owner_1").unwrap();
        let media_id = "media_unseen";
        let rows = vec![
            encounter("keep", "recommended", 12.0, 20.0, None),
            encounter("copy", "recommended", 48.0, 56.0, None),
        ];
        project.moments = moments_from_encounters(media_id, &rows);
        let scanner_work = scanner_work_dir(&store.root, &project.project_id, media_id);
        write_scanner_highlights(
            &scanner_work,
            "job-unseen",
            json!({
                "schemaVersion": 1,
                "groups": [
                    {
                        "representativeId": "keep",
                        "memberIds": ["keep", "missing-member"],
                    }
                ]
            }),
        );
        copy_canonical_highlights_after_mapping(&mut project, &scanner_work);
        store.save_project(&project, true).unwrap();
        let loaded = store.load_project(&project.project_id).unwrap();
        let mapped_ids: Vec<_> = loaded
            .moments
            .iter()
            .map(|moment| moment.moment_id.as_str())
            .collect();
        assert_eq!(mapped_ids, vec!["enc_keep", "enc_copy"]);
        assert!(loaded.canonical_highlights.is_none());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn job_prefixed_engine_ids_remap_onto_saved_moments() {
        let root = std::env::temp_dir().join(format!("tippy-canonical-job-{}", uuid::Uuid::new_v4()));
        let store = crate::project::ProjectStore::new(root.clone()).unwrap();
        let mut project = store.create_project("Canonical job ids", "owner_1").unwrap();
        let media_id = "media_unseen";
        let rows = vec![
            encounter("keep", "recommended", 12.0, 20.0, None),
            encounter("copy", "recommended", 48.0, 56.0, None),
            encounter("review", "needs-review", 90.0, 98.0, None),
        ];
        project.moments = moments_from_encounters(media_id, &rows);
        project.exports.push(crate::project::ExportRecord {
            export_id: "exp_kept".into(),
            media_id: media_id.into(),
            path: "exports/kept.mp4".into(),
            created_at: "2026-12-18T00:00:00.000Z".into(),
            sequence_id: String::new(),
        });
        let job_id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let scanner_work = scanner_work_dir(&store.root, &project.project_id, media_id);
        write_scanner_highlights(
            &scanner_work,
            job_id,
            json!({
                "schemaVersion": 1,
                "groups": [
                    {
                        "representativeId": format!("enc_job-{job_id}-keep"),
                        "memberIds": [
                            format!("enc_job-{job_id}-keep"),
                            format!("enc_job-{job_id}-copy")
                        ],
                        "reasons": ["repeated-footage"],
                    },
                    {
                        "representativeId": format!("enc_job-{job_id}-review"),
                        "memberIds": [format!("enc_job-{job_id}-review")],
                    }
                ]
            }),
        );
        copy_canonical_highlights_after_mapping(&mut project, &scanner_work);
        store.save_project(&project, true).unwrap();
        let loaded = store.load_project(&project.project_id).unwrap();
        let mapped_ids: Vec<_> = loaded
            .moments
            .iter()
            .map(|moment| moment.moment_id.as_str())
            .collect();
        assert_eq!(mapped_ids, vec!["enc_keep", "enc_copy", "enc_review"]);
        let payload = loaded.canonical_highlights.expect("saved payload");
        assert_eq!(payload["schemaVersion"], 1);
        assert_eq!(payload["groups"][0]["representativeId"], "enc_keep");
        assert_eq!(
            payload["groups"][0]["memberIds"],
            json!(["enc_keep", "enc_copy"])
        );
        assert_eq!(payload["groups"][1]["memberIds"], json!(["enc_review"]));
        assert_eq!(loaded.exports.len(), 1);
        let mut recovered = store.load_project(&project.project_id).unwrap();
        recovered.canonical_highlights = None;
        store.save_project(&recovered, true).unwrap();
        let mut opened = store.load_project(&project.project_id).unwrap();
        assert!(opened.canonical_highlights.is_none());
        assert!(recover_canonical_highlights_from_project_media(
            &mut opened,
            &store.root
        ));
        store.save_project(&opened, true).unwrap();
        let restored = store.load_project(&project.project_id).unwrap();
        assert_eq!(
            restored.canonical_highlights.unwrap()["groups"][1]["memberIds"],
            json!(["enc_review"])
        );
        assert_eq!(restored.moments.len(), 3);
        assert_eq!(restored.exports.len(), 1);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn scanner_transcript_json_maps_to_caption_segments() {
        let root = std::env::temp_dir().join(format!("tippy-transcript-{}", uuid::Uuid::new_v4()));
        let job = root.join("jobs").join("abc");
        std::fs::create_dir_all(&job).unwrap();
        std::fs::write(
            job.join("transcript.json"),
            r#"{
              "provider":"faster-whisper",
              "passages":[{"startSec":6.18,"endSec":6.82,"text":"Ain't no way."}],
              "words": 3,
              "sourceWords":[
                {"word":"Ain't","startSec":6.18,"endSec":6.4},
                {"word":"no","startSec":6.4,"endSec":6.6},
                {"word":"way.","startSec":6.6,"endSec":6.82}
              ]
            }"#,
        )
        .unwrap();
        let segments = transcript_segments_from_scanner_work(&root).expect("segments");
        assert_eq!(segments.len(), 1);
        assert_eq!(segments[0].text, "Ain't no way.");
        assert_eq!(segments[0].start_ms, 6_180);
        assert_eq!(segments[0].end_ms, 6_820);
        assert_eq!(segments[0].words.len(), 3);
        let words = source_words_json(&segments);
        assert_eq!(words.len(), 3);
        assert_eq!(words[0]["word"], "Ain't");
        assert_eq!(words[0]["startSec"], 6.18);
        assert_eq!(source_words_json(&[]).len(), 0);
        let from_job = transcript_from_job_dir(&job).expect("job-dir transcript");
        assert_eq!(from_job[0].words.len(), 3);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn longform_source_words_work_without_passages() {
        let root = std::env::temp_dir().join(format!("tippy-swords-{}", uuid::Uuid::new_v4()));
        let job = root.join("jobs").join("lf");
        std::fs::create_dir_all(&job).unwrap();
        std::fs::write(
            job.join("transcript.json"),
            r#"{
              "provider":"faster-whisper",
              "words": 7,
              "sourceWords":[
                {"word":"What","startSec":189.89,"endSec":190.09},
                {"word":"you","startSec":190.09,"endSec":190.21},
                {"word":"mean","startSec":190.21,"endSec":190.35},
                {"word":"a","startSec":190.35,"endSec":190.51},
                {"word":"door","startSec":190.51,"endSec":190.67},
                {"word":"don't","startSec":190.67,"endSec":190.91},
                {"word":"worky?","startSec":190.91,"endSec":191.35}
              ]
            }"#,
        )
        .unwrap();
        let words = source_words_from_job_dir(&job);
        assert_eq!(words.len(), 7);
        assert_eq!(words[4]["word"], "door");
        assert!((words[0]["startSec"].as_f64().unwrap() - 189.89).abs() < 0.001);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn accel_copy_transcript_yields_words_in_187_197() {
        let job = PathBuf::from(
            r"E:\Tippy-Test-Media\t3-fixtures\df86e-accel-offline-fix-copy-2026-12-13\scanner-work-post-resume\jobs\5c5702ce4579339d4c21595d0a0c696cbefa0d296ffcd209c1f403d6391a6086",
        );
        if !job.join("transcript.json").is_file() {
            return;
        }
        let words = source_words_from_job_dir(&job);
        assert!(words.len() >= 7, "expected Whisper sourceWords, found {}", words.len());
        let in_window = words.iter().filter(|word| {
            let start = word.get("startSec").and_then(|value| value.as_f64()).unwrap_or(-1.0);
            start >= 187.0 && start < 197.0
        });
        assert!(in_window.count() >= 5);
    }

    #[test]
    fn phrase_captions_are_not_source_words() {
        let segments = vec![crate::project::TranscriptSegment {
            segment_id: "cue".into(),
            start_ms: 95_330,
            end_ms: 96_150,
            text: "Wait, what just happened?".into(),
            speaker: None,
            profanity: false,
            words: Vec::new(),
        }];
        assert!(source_words_json(&segments).is_empty());
    }

    #[test]
    fn job_argv_is_desktop_local_single_job() {
        let args = job_argv(
            "D:/engine/services/tippy-vod-scanner/src/cli.ts",
            Path::new("D:/clips/game.mp4"),
            Path::new("D:/out/scanner-work"),
            "owner_1",
            0,
        );
        assert_eq!(args[2], "job");
        assert!(args.contains(&"--desktop-local".into()));
        assert!(args.windows(2).any(|pair| pair[0] == "--face" && pair[1] == "yunet"));
        assert!(!args.iter().any(|arg| arg == "scout_moments"));
        assert!(!args.iter().any(|arg| arg == "transcribe_media"));
        assert!(!args.windows(2).any(|pair| pair[0] == "--claude-mock"));
        assert!(!args.windows(2).any(|pair| pair[0] == "--fresh-analysis"));
    }

    fn encounter(
        id: &str,
        outcome: &str,
        start: f64,
        end: f64,
        editorial: Option<serde_json::Value>,
    ) -> ScannerEncounter {
        ScannerEncounter {
            id: id.into(),
            start_sec: start,
            end_sec: end,
            outcome: outcome.into(),
            editorial_policy_version: Some(2),
            historical_reason: None,
            reason: "test".into(),
            title: Some(format!("title-{id}")),
            description: None,
            why_worth_clipping: None,
            confidence: Some(0.9),
            path: None,
            editorial,
            job_dir: None,
            audio_track: Some(0),
            thumbnail_path: None,
            evidence_timeline: Vec::new(),
            evidence: None,
            diagnosis: None,
        }
    }
}
