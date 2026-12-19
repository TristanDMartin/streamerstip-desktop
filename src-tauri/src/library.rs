use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::atomic::{atomic_write, write_json};
use crate::error::{DesktopError, DesktopResult};
use crate::project::{new_id, now_iso, Project, ProjectStore, WebcamGeometry};

pub const LIBRARY_SCHEMA_VERSION: u32 = 2;
pub const ASPECT_HORIZONTAL: &str = "horizontal";
pub const ASPECT_VERTICAL: &str = "vertical";
pub const ASPECT_SQUARE: &str = "square";
pub const ASPECT_UNKNOWN: &str = "unknown";
pub const KIND_ORIGINAL: &str = "original";
pub const KIND_EXPORT: &str = "export";
pub const KIND_GENERATED: &str = "generated";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryFolder {
    pub id: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    pub name: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryItem {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub source_path: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub media_id: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    /// Source file size when known (metadata only; not a decoded buffer).
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub thumbnail_path: Option<String>,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub trashed_at: Option<String>,
    pub created_at: String,
    #[serde(default)]
    pub missing: bool,
    #[serde(default = "default_aspect")]
    pub aspect: String,
    #[serde(default)]
    pub encounter: Option<crate::scanner_library::ScannerEncounter>,
    #[serde(default)]
    pub encounter_id: Option<String>,
    /// Create Short / sequence export identity (e.g. `enc_job-…-41500`).
    #[serde(default)]
    pub moment_id: Option<String>,
    #[serde(default)]
    pub encounter_bounds: Option<EncounterBounds>,
    #[serde(default)]
    pub encounter_feedback: Option<String>,
    #[serde(default)]
    pub encounter_decision: Option<EncounterDecision>,
    #[serde(default)]
    pub webcam_geometry: Option<WebcamGeometry>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EncounterBounds {
    pub start_sec: f64,
    pub end_sec: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EncounterDecision {
    pub decision: String,
    pub version: Option<String>,
    pub bounds: EncounterBounds,
    pub decided_at: String,
}

fn default_aspect() -> String {
    ASPECT_UNKNOWN.into()
}

pub fn aspect_from_dimensions(width: Option<u32>, height: Option<u32>) -> String {
    match (width, height) {
        (Some(w), Some(h)) if w > 0 && h > 0 => {
            let ratio = w as f64 / h as f64;
            if (ratio - 1.0).abs() < 0.08 {
                ASPECT_SQUARE.into()
            } else if w > h {
                ASPECT_HORIZONTAL.into()
            } else {
                ASPECT_VERTICAL.into()
            }
        }
        _ => ASPECT_UNKNOWN.into(),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryMembership {
    pub folder_id: String,
    pub item_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryCatalog {
    pub schema_version: u32,
    pub folders: Vec<LibraryFolder>,
    pub items: Vec<LibraryItem>,
    pub memberships: Vec<LibraryMembership>,
}

impl Default for LibraryCatalog {
    fn default() -> Self {
        Self {
            schema_version: LIBRARY_SCHEMA_VERSION,
            folders: Vec::new(),
            items: Vec::new(),
            memberships: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySnapshot {
    pub folders: Vec<LibraryFolder>,
    pub items: Vec<LibraryItem>,
    pub memberships: Vec<LibraryMembership>,
}

pub struct LibraryStore {
    path: PathBuf,
    catalog: LibraryCatalog,
}

impl LibraryStore {
    pub fn open(root: &Path) -> DesktopResult<Self> {
        fs::create_dir_all(root)?;
        let path = root.join("library.json");
        let catalog = if path.exists() {
            let bytes = fs::read(&path)?;
            let mut catalog: LibraryCatalog =
                serde_json::from_slice(&bytes).unwrap_or_else(|_| LibraryCatalog::default());
            if catalog.schema_version < LIBRARY_SCHEMA_VERSION {
                catalog.schema_version = LIBRARY_SCHEMA_VERSION;
            }
            for item in &mut catalog.items {
                if item.aspect == ASPECT_UNKNOWN {
                    item.aspect = aspect_from_dimensions(item.width, item.height);
                }
            }
            catalog
        } else {
            let catalog = LibraryCatalog::default();
            write_json(&path, &catalog)?;
            catalog
        };
        Ok(Self { path, catalog })
    }

    pub fn snapshot(&mut self) -> LibrarySnapshot {
        let catalog = self.catalog.items.clone();
        let items = catalog
            .iter()
            .map(|item| {
                let mut hydrated = item.clone();
                hydrated.missing = !Path::new(&hydrated.source_path).is_file();
                if hydrated.aspect == ASPECT_UNKNOWN {
                    let next = aspect_from_dimensions(hydrated.width, hydrated.height);
                    if next != ASPECT_UNKNOWN {
                        hydrated.aspect = next;
                    }
                } else if hydrated.width.is_some() && hydrated.height.is_some() {
                    hydrated.aspect =
                        aspect_from_dimensions(hydrated.width, hydrated.height);
                }
                if hydrated.webcam_geometry.is_none() {
                    if let Some(geometry) = inherited_webcam_geometry(item, &catalog) {
                        hydrated.webcam_geometry = Some(geometry.clone());
                    }
                }
                hydrated
            })
            .collect();
        LibrarySnapshot {
            folders: self.catalog.folders.clone(),
            items,
            memberships: self.catalog.memberships.clone(),
        }
    }

    pub fn create_folder(
        &mut self,
        parent_id: Option<&str>,
        name: &str,
    ) -> DesktopResult<LibraryFolder> {
        let name = require_name(name)?;
        if let Some(parent_id) = parent_id {
            self.require_folder(parent_id)?;
        }
        let folder = LibraryFolder {
            id: new_id("fold"),
            parent_id: parent_id.map(str::to_string),
            name,
            created_at: now_iso(),
        };
        self.catalog.folders.push(folder.clone());
        self.persist()?;
        Ok(folder)
    }

    pub fn rename_folder(&mut self, folder_id: &str, name: &str) -> DesktopResult<LibraryFolder> {
        let name = require_name(name)?;
        let folder = self.folder_mut(folder_id)?;
        folder.name = name;
        let cloned = folder.clone();
        self.persist()?;
        Ok(cloned)
    }

    pub fn move_folder(
        &mut self,
        folder_id: &str,
        parent_id: Option<&str>,
    ) -> DesktopResult<LibraryFolder> {
        self.require_folder(folder_id)?;
        if let Some(parent_id) = parent_id {
            self.require_folder(parent_id)?;
            if parent_id == folder_id || self.is_descendant(folder_id, parent_id) {
                return Err(DesktopError::Message(
                    "a folder cannot be moved into itself or one of its children".into(),
                ));
            }
        }
        let folder = self.folder_mut(folder_id)?;
        folder.parent_id = parent_id.map(str::to_string);
        let cloned = folder.clone();
        self.persist()?;
        Ok(cloned)
    }

    pub fn delete_folder(&mut self, folder_id: &str) -> DesktopResult<()> {
        self.require_folder(folder_id)?;
        let mut remove: HashSet<String> = HashSet::new();
        remove.insert(folder_id.to_string());
        let mut grew = true;
        while grew {
            grew = false;
            for folder in &self.catalog.folders {
                if let Some(parent) = &folder.parent_id {
                    if remove.contains(parent) && remove.insert(folder.id.clone()) {
                        grew = true;
                    }
                }
            }
        }
        self.catalog
            .folders
            .retain(|folder| !remove.contains(&folder.id));
        self.catalog
            .memberships
            .retain(|membership| !remove.contains(&membership.folder_id));
        self.persist()?;
        Ok(())
    }

    pub fn add_item_to_folder(&mut self, folder_id: &str, item_id: &str) -> DesktopResult<()> {
        self.require_folder(folder_id)?;
        self.require_item(item_id)?;
        let exists = self
            .catalog
            .memberships
            .iter()
            .any(|membership| membership.folder_id == folder_id && membership.item_id == item_id);
        if !exists {
            self.catalog.memberships.push(LibraryMembership {
                folder_id: folder_id.to_string(),
                item_id: item_id.to_string(),
            });
            self.persist()?;
        }
        Ok(())
    }

    pub fn remove_item_from_folder(&mut self, folder_id: &str, item_id: &str) -> DesktopResult<()> {
        self.catalog
            .memberships
            .retain(|membership| !(membership.folder_id == folder_id && membership.item_id == item_id));
        self.persist()?;
        Ok(())
    }

    pub fn rename_item(&mut self, item_id: &str, title: &str) -> DesktopResult<LibraryItem> {
        let title = require_name(title)?;
        let item = self.item_mut(item_id)?;
        item.title = title;
        let cloned = item.clone();
        self.persist()?;
        Ok(self.with_missing(cloned))
    }

    pub fn favorite_item(&mut self, item_id: &str, favorite: bool) -> DesktopResult<LibraryItem> {
        let item = self.item_mut(item_id)?;
        item.favorite = favorite;
        let cloned = item.clone();
        self.persist()?;
        Ok(self.with_missing(cloned))
    }

    pub fn trash_item(&mut self, item_id: &str) -> DesktopResult<LibraryItem> {
        let item = self.item_mut(item_id)?;
        if item.trashed_at.is_none() {
            item.trashed_at = Some(now_iso());
        }
        let cloned = item.clone();
        self.persist()?;
        Ok(self.with_missing(cloned))
    }

    pub fn restore_item(&mut self, item_id: &str) -> DesktopResult<LibraryItem> {
        let item = self.item_mut(item_id)?;
        item.trashed_at = None;
        let cloned = item.clone();
        self.persist()?;
        Ok(self.with_missing(cloned))
    }

    pub fn permanently_delete_item(&mut self, item_id: &str) -> DesktopResult<()> {
        let index = self
            .catalog
            .items
            .iter()
            .position(|item| item.id == item_id)
            .ok_or_else(|| DesktopError::Message("that library item was not found".into()))?;
        let item = self.catalog.items[index].clone();
        if is_original_kind(&item.kind) {
            return Err(DesktopError::Message(
                "original source recordings cannot be permanently deleted".into(),
            ));
        }
        if !is_generated_kind(&item.kind) {
            return Err(DesktopError::Message(
                "only generated or exported items can be permanently deleted".into(),
            ));
        }
        let shared = self.catalog.items.iter().any(|other| {
            other.id != item.id && same_path(&other.source_path, &item.source_path)
        });
        self.catalog.items.remove(index);
        self.catalog
            .memberships
            .retain(|membership| membership.item_id != item_id);
        if !shared {
            let path = PathBuf::from(&item.source_path);
            if path.is_file() {
                fs::remove_file(&path)?;
            }
        }
        self.persist()?;
        Ok(())
    }

    pub fn relink_item(&mut self, item_id: &str, source_path: &str) -> DesktopResult<LibraryItem> {
        let trimmed = source_path.trim();
        if trimmed.is_empty() {
            return Err(DesktopError::Message("a source path is required".into()));
        }
        let item = self.item_mut(item_id)?;
        item.source_path = trimmed.to_string();
        item.missing = !Path::new(trimmed).is_file();
        let cloned = item.clone();
        self.persist()?;
        Ok(cloned)
    }

    pub fn search(&mut self, query: &str) -> Vec<LibraryItem> {
        self.refresh_missing();
        let needle = query.trim().to_lowercase();
        self.catalog
            .items
            .iter()
            .filter(|item| item.trashed_at.is_none())
            .filter(|item| {
                if needle.is_empty() {
                    return true;
                }
                item.title.to_lowercase().contains(&needle)
                    || item.source_path.to_lowercase().contains(&needle)
                    || item.kind.to_lowercase().contains(&needle)
            })
            .cloned()
            .collect()
    }

    pub fn ingest_scanner(
        &mut self, source: &str, rows: Vec<crate::scanner_library::ScannerEncounter>,
        assets: Vec<(String, String, crate::media::ProbeInfo)>,
    ) -> DesktopResult<()> {
        let mut rows = rows;
        rows.sort_by(|left, right| {
            outcome_rank(&right.outcome)
                .cmp(&outcome_rank(&left.outcome))
                .then(
                    right.confidence.unwrap_or(0.0)
                        .partial_cmp(&left.confidence.unwrap_or(0.0))
                        .unwrap_or(std::cmp::Ordering::Equal),
                )
        });
        // Persist YuNet crop from any job folder onto the original so V Generate inherits it.
        if let Some(job_dir) = rows.iter().find_map(|row| row.job_dir.as_ref()) {
            if let Some(geometry) = webcam_geometry_from_detection_file(job_dir) {
                let _ = persist_original_webcam_geometry(&mut self.catalog, source, geometry);
            }
        }
        for row in rows {
            let id = format!("encounter:{}", row.id);
            if let Some(item) = self.catalog.items.iter_mut().find(|item| item.id == id) {
                item.title = refreshed_encounter_title(item, &row);
                item.thumbnail_path = row.thumbnail_path.as_ref().map(|path| path.to_string_lossy().into_owned());
                item.duration_ms = Some(((row.end_sec - row.start_sec) * 1000.0).round() as u64);
                item.encounter = Some(row);
                continue;
            }
            // Same-event overlap: stronger outcome upgrades/merges; weaker incoming is skipped.
            // Stage-resume Recommended must win over a prior overlapping Needs Review card.
            if let Some(index) = self.catalog.items.iter().position(|item| {
                item.kind == "encounter"
                    && item.trashed_at.is_none()
                    && same_path(&item.source_path, source)
                    && item.encounter.as_ref().is_some_and(|existing| {
                        overlapping_same_event(existing, &row)
                            || crate::highlight_identity::same_highlight_event(existing, &row)
                    })
            }) {
                let existing_outcome = self.catalog.items[index]
                    .encounter
                    .as_ref()
                    .map(|encounter| encounter.outcome.as_str())
                    .unwrap_or("");
                if outcome_rank(&row.outcome) >= outcome_rank(existing_outcome) {
                    let previous_id = self.catalog.items[index]
                        .encounter
                        .as_ref()
                        .map(|encounter| encounter.id.clone())
                        .unwrap_or_default();
                    let next_id = format!("encounter:{}", row.id);
                    let id_taken = self.catalog.items.iter().any(|other| other.id == next_id);
                    {
                        let item = &mut self.catalog.items[index];
                        item.title = refreshed_encounter_title(item, &row);
                        item.duration_ms = Some(((row.end_sec - row.start_sec) * 1000.0).round() as u64);
                        item.thumbnail_path = row.thumbnail_path.as_ref().map(|path| path.to_string_lossy().into_owned());
                        item.encounter = Some(row.clone());
                        if item.id != next_id && !id_taken {
                            item.id = next_id;
                        }
                    }
                    if !previous_id.is_empty() && previous_id != row.id {
                        for linked in &mut self.catalog.items {
                            if linked.encounter_id.as_deref() == Some(previous_id.as_str()) {
                                linked.encounter_id = Some(row.id.clone());
                            }
                        }
                    }
                }
                continue;
            }
            let title = row.title.clone().filter(|value| !value.trim().is_empty())
                .unwrap_or_else(|| format!("Encounter at {:.1}s", row.start_sec));
            self.catalog.items.push(LibraryItem {
                id, kind: "encounter".into(), title,
                source_path: source.into(), project_id: None, media_id: None, width: None, height: None,
                duration_ms: Some(((row.end_sec - row.start_sec) * 1000.0).round() as u64),
                size_bytes: fs::metadata(source).ok().map(|meta| meta.len()),
                thumbnail_path: row.thumbnail_path.as_ref().map(|path| path.to_string_lossy().into_owned()), favorite: false, trashed_at: None, created_at: now_iso(),
                missing: !Path::new(source).is_file(), aspect: ASPECT_UNKNOWN.into(),
                encounter: Some(row), encounter_id: None, moment_id: None, encounter_bounds: None, encounter_feedback: None, encounter_decision: None,
                webcam_geometry: None,
            });
        }
        for (encounter_id, path, probe) in assets {
            let title = Path::new(&path).file_name().map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| "Director export".into());
            self.upsert_path(KIND_EXPORT, &title, &path, None, None,
                Some(probe.width), Some(probe.height), Some(probe.duration_ms));
            if let Some(item) = self.catalog.items.iter_mut().find(|item| same_path(&item.source_path, &path)) {
                if item.kind == KIND_EXPORT {
                    item.encounter_id = Some(encounter_id);
                    let thumbnail = Path::new(&path).with_file_name("thumbnail.jpg");
                    if thumbnail.is_file() { item.thumbnail_path = Some(thumbnail.to_string_lossy().into_owned()); }
                }
            }
        }
        self.persist()
    }

    pub fn save_encounter_bounds(
        &mut self, id: &str, bounds: Option<EncounterBounds>,
    ) -> DesktopResult<LibrarySnapshot> {
        let item = self.item_mut(id)?;
        if item.encounter.is_none() || item.trashed_at.is_some() {
            return Err(DesktopError::Message("Select an active scanner encounter.".into()));
        }
        item.encounter_bounds = bounds;
        self.persist()?;
        Ok(self.snapshot())
    }

    pub fn save_encounter_decision(
        &mut self, id: &str, decision: Option<EncounterDecision>,
    ) -> DesktopResult<LibrarySnapshot> {
        let item = self.item_mut(id)?;
        if item.encounter.is_none() || item.trashed_at.is_some() {
            return Err(DesktopError::Message("Select an active scanner encounter.".into()));
        }
        let previous = std::mem::replace(&mut item.encounter_decision, decision);
        if let Err(error) = self.persist() {
            self.item_mut(id)?.encounter_decision = previous;
            return Err(error);
        }
        Ok(self.snapshot())
    }

    pub fn record_encounter_feedback(&mut self, id: &str, action: &str) -> DesktopResult<LibrarySnapshot> {
        use std::io::Write;
        if !matches!(action, "post-worthy" | "starts-too-early" | "starts-too-late" | "nothing-interesting") {
            return Err(DesktopError::Message("Choose a supported feedback option.".into()));
        }
        let item = self.item_mut(id)?;
        let row = item.encounter.as_ref().filter(|_| item.trashed_at.is_none())
            .ok_or_else(|| DesktopError::Message("Select an active scanner encounter.".into()))?;
        let root = row.job_dir.as_deref().and_then(Path::parent).and_then(Path::parent)
            .ok_or_else(|| DesktopError::Message("The encounter has no source job.".into()))?;
        let folder = root.join("feedback");
        fs::create_dir_all(&folder)?;
        let event = serde_json::json!({
            "at": now_iso(), "id": row.id, "action": action, "sourcePath": item.source_path,
            "aiBounds": { "startSec": row.start_sec, "endSec": row.end_sec },
        });
        let mut log = fs::OpenOptions::new().create(true).append(true).open(folder.join("moments.jsonl"))?;
        log.write_all(format!("{event}\n").as_bytes())?;
        log.sync_data()?;
        item.encounter_feedback = Some(action.to_string());
        self.persist()?;
        Ok(self.snapshot())
    }

    pub fn index_director_project_export(
        &mut self, project_id: &str, media_id: &str, path: &str,
        probe: &crate::media::ProbeInfo, thumbnail: &Path, encounter_id: Option<&str>,
    ) -> DesktopResult<()> {
        let title = Path::new(path).file_name().and_then(|name| name.to_str()).unwrap_or("Director export");
        self.upsert_path(KIND_EXPORT, title, path, Some(project_id), Some(media_id),
            Some(probe.width), Some(probe.height), Some(probe.duration_ms));
        if let Some(item) = self.catalog.items.iter_mut().find(|item| item.source_path == path) {
            item.encounter_id = encounter_id.map(str::to_owned);
            if thumbnail.is_file() { item.thumbnail_path = Some(thumbnail.to_string_lossy().into_owned()); }
        }
        self.persist()
    }

    pub fn upsert_project(&mut self, project: &Project) -> DesktopResult<()> {
        for media in &project.media {
            self.upsert_path(
                KIND_ORIGINAL,
                &media.file_name,
                &media.original_path,
                Some(&project.project_id),
                Some(&media.media_id),
                media.probe.as_ref().map(|probe| probe.width),
                media.probe.as_ref().map(|probe| probe.height),
                media.probe.as_ref().map(|probe| probe.duration_ms),
            );
            if let Some(item) = self.catalog.items.iter_mut().find(|item| {
                item.kind == KIND_ORIGINAL && same_path(&item.source_path, &media.original_path)
            }) {
                let from_probe = media.probe.as_ref().map(|probe| probe.size_bytes);
                let size = media
                    .source_bytes
                    .max(from_probe.unwrap_or(0));
                if size > 0 {
                    item.size_bytes = Some(size);
                }
                if media.webcam_geometry.is_some() {
                    item.webcam_geometry = media.webcam_geometry.clone();
                }
            }
        }
        for media in &project.media {
            if let Some(path) = &media.thumbnail_path {
                if let Some(item) = self.catalog.items.iter_mut()
                    .find(|item| item.kind == KIND_ORIGINAL && same_path(&item.source_path, &media.original_path))
                {
                    item.thumbnail_path = Some(path.clone());
                }
            }
        }
        for export in &project.exports {
            let title = Path::new(&export.path)
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| "export".into());
            self.upsert_path(
                KIND_EXPORT,
                &title,
                &export.path,
                Some(&project.project_id),
                Some(&export.media_id),
                None,
                None,
                None,
            );
        }
        for sequence in &project.sequences {
            let Some(path) = sequence.preview_path.as_deref() else {
                continue;
            };
            if path.trim().is_empty() {
                continue;
            }
            let title = Path::new(path)
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| sequence.name.clone());
            self.upsert_path(
                KIND_EXPORT,
                &title,
                path,
                Some(&project.project_id),
                sequence.clips.first().map(|clip| clip.media_id.as_str()),
                None,
                None,
                None,
            );
            // Preserve Create Short identity on short-seq library rows (path-unique; no duplicates).
            if !sequence.moment_id.trim().is_empty() {
                if let Some(item) = self
                    .catalog
                    .items
                    .iter_mut()
                    .find(|item| item.kind != "encounter" && same_path(&item.source_path, path))
                {
                    item.moment_id = Some(sequence.moment_id.clone());
                    let encounter_id = sequence
                        .moment_id
                        .strip_prefix("enc_")
                        .unwrap_or(sequence.moment_id.as_str());
                    item.encounter_id = Some(encounter_id.to_string());
                }
            }
        }
        self.persist()
    }

    pub fn index_existing_identity_exports(
        &mut self,
        project_id: &str,
        media_id: Option<&str>,
        director_root: &Path,
    ) -> DesktopResult<usize> {
        let mut added = 0usize;
        for path in crate::director_output::existing_identity_outputs(director_root) {
            let path_str = path.to_string_lossy().into_owned();
            if self.catalog.items.iter().any(|item| {
                item.trashed_at.is_none() && same_path(&item.source_path, &path_str)
            }) {
                continue;
            }
            let title = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("Director export");
            self.upsert_path(
                KIND_EXPORT,
                title,
                &path_str,
                Some(project_id),
                media_id,
                None,
                None,
                None,
            );
            added += 1;
        }
        if added > 0 {
            self.persist()?;
        }
        Ok(added)
    }

    pub fn apply_probe_metadata(
        &mut self,
        source_path: &str,
        width: u32,
        height: u32,
        duration_ms: u64,
    ) -> DesktopResult<bool> {
        let Some(existing) = self
            .catalog
            .items
            .iter_mut()
            .find(|item| item.kind != "encounter" && same_path(&item.source_path, source_path))
        else {
            return Ok(false);
        };
        let aspect = aspect_from_dimensions(Some(width), Some(height));
        if existing.width == Some(width)
            && existing.height == Some(height)
            && existing.duration_ms == Some(duration_ms)
            && existing.aspect == aspect
        {
            return Ok(false);
        }
        existing.width = Some(width);
        existing.height = Some(height);
        existing.duration_ms = Some(duration_ms);
        existing.aspect = aspect;
        self.persist()?;
        Ok(true)
    }

    fn upsert_path(
        &mut self,
        kind: &str,
        title: &str,
        source_path: &str,
        project_id: Option<&str>,
        media_id: Option<&str>,
        width: Option<u32>,
        height: Option<u32>,
        duration_ms: Option<u64>,
    ) {
        if source_path.trim().is_empty() {
            return;
        }
        if let Some(existing) = self
            .catalog
            .items
            .iter_mut()
            .find(|item| item.kind != "encounter" && same_path(&item.source_path, source_path))
        {
            if existing.title.is_empty() {
                existing.title = title.to_string();
            }
            if existing.project_id.is_none() {
                existing.project_id = project_id.map(str::to_string);
            }
            if existing.media_id.is_none() {
                existing.media_id = media_id.map(str::to_string);
            }
            if existing.width.is_none() {
                existing.width = width;
            }
            if existing.height.is_none() {
                existing.height = height;
            }
            if existing.duration_ms.is_none() {
                existing.duration_ms = duration_ms;
            }
            if existing.size_bytes.is_none() {
                existing.size_bytes = fs::metadata(source_path).ok().map(|meta| meta.len());
            }
            if width.is_some() || height.is_some() {
                existing.aspect =
                    aspect_from_dimensions(existing.width.or(width), existing.height.or(height));
            }
            if is_original_kind(&existing.kind) {
                return;
            }
            if is_original_kind(kind) {
                existing.kind = KIND_ORIGINAL.into();
            }
            return;
        }
        self.catalog.items.push(LibraryItem {
            id: new_id("lib"),
            kind: kind.to_string(),
            title: title.to_string(),
            source_path: source_path.to_string(),
            project_id: project_id.map(str::to_string),
            media_id: media_id.map(str::to_string),
            width,
            height,
            duration_ms,
            size_bytes: fs::metadata(source_path).ok().map(|meta| meta.len()),
            thumbnail_path: None,
            favorite: false,
            trashed_at: None,
            created_at: now_iso(),
            missing: !Path::new(source_path).is_file(),
            aspect: aspect_from_dimensions(width, height),
            encounter: None,
            encounter_id: None,
            moment_id: None,
            encounter_bounds: None,
            encounter_feedback: None, encounter_decision: None,
            webcam_geometry: None,
        });
    }

    fn persist(&self) -> DesktopResult<()> {
        let mut bytes = serde_json::to_vec_pretty(&self.catalog)
            .map_err(|err| DesktopError::Message(err.to_string()))?;
        bytes.push(b'\n');
        if fs::read(&self.path).ok().as_deref() == Some(bytes.as_slice()) {
            return Ok(());
        }
        atomic_write(&self.path, &bytes)?;
        Ok(())
    }

    fn refresh_missing(&mut self) {
        for item in &mut self.catalog.items {
            item.missing = !Path::new(&item.source_path).is_file();
        }
    }

    fn with_missing(&self, mut item: LibraryItem) -> LibraryItem {
        item.missing = !Path::new(&item.source_path).is_file();
        item
    }

    fn require_folder(&self, folder_id: &str) -> DesktopResult<&LibraryFolder> {
        self.catalog
            .folders
            .iter()
            .find(|folder| folder.id == folder_id)
            .ok_or_else(|| DesktopError::Message("that folder was not found".into()))
    }

    fn folder_mut(&mut self, folder_id: &str) -> DesktopResult<&mut LibraryFolder> {
        self.catalog
            .folders
            .iter_mut()
            .find(|folder| folder.id == folder_id)
            .ok_or_else(|| DesktopError::Message("that folder was not found".into()))
    }

    fn require_item(&self, item_id: &str) -> DesktopResult<&LibraryItem> {
        self.catalog
            .items
            .iter()
            .find(|item| item.id == item_id)
            .ok_or_else(|| DesktopError::Message("that library item was not found".into()))
    }

    fn item_mut(&mut self, item_id: &str) -> DesktopResult<&mut LibraryItem> {
        self.catalog
            .items
            .iter_mut()
            .find(|item| item.id == item_id)
            .ok_or_else(|| DesktopError::Message("that library item was not found".into()))
    }

    fn is_descendant(&self, ancestor_id: &str, node_id: &str) -> bool {
        let mut current = Some(node_id.to_string());
        let mut guard = 0usize;
        while let Some(id) = current {
            if id == ancestor_id {
                return true;
            }
            current = self
                .catalog
                .folders
                .iter()
                .find(|folder| folder.id == id)
                .and_then(|folder| folder.parent_id.clone());
            guard += 1;
            if guard > self.catalog.folders.len() + 2 {
                break;
            }
        }
        false
    }
}

pub fn index_all(
    projects: &ProjectStore,
    library: &mut LibraryStore,
) -> DesktopResult<LibrarySnapshot> {
    for id in projects.list_ids()? {
        if let Ok(project) = projects.load_project(&id) {
            library.upsert_project(&project)?;
            index_project_identity_exports(projects, library, &project)?;
        }
    }
    Ok(library.snapshot())
}

pub fn index_project(
    projects: &ProjectStore,
    library: &mut LibraryStore,
    project_id: &str,
) -> DesktopResult<LibrarySnapshot> {
    let project = projects.load_project(project_id)?;
    library.upsert_project(&project)?;
    index_project_identity_exports(projects, library, &project)?;
    Ok(library.snapshot())
}

fn index_project_identity_exports(
    projects: &ProjectStore,
    library: &mut LibraryStore,
    project: &Project,
) -> DesktopResult<()> {
    let Ok(dir) = projects.project_dir(&project.project_id) else {
        return Ok(());
    };
    library.index_existing_identity_exports(
        &project.project_id,
        project.media.first().map(|media| media.media_id.as_str()),
        &dir.join("derived").join("director"),
    )?;
    Ok(())
}

fn require_name(name: &str) -> DesktopResult<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(DesktopError::Message("folder name is required".into()));
    }
    if trimmed.chars().count() > 80 {
        return Err(DesktopError::Message(
            "folder name must be 80 characters or fewer".into(),
        ));
    }
    Ok(trimmed.to_string())
}

fn is_original_kind(kind: &str) -> bool {
    kind == KIND_ORIGINAL
}

/// Encounter rows do not store webcam. Inherit the original recording's crop.
pub fn inherited_webcam_geometry<'a>(
    item: &'a LibraryItem,
    catalog: &'a [LibraryItem],
) -> Option<&'a WebcamGeometry> {
    if let Some(geometry) = item.webcam_geometry.as_ref() {
        return Some(geometry);
    }
    catalog.iter().find_map(|row| {
        if !is_original_kind(&row.kind) || row.trashed_at.is_some() {
            return None;
        }
        if !same_path(&row.source_path, &item.source_path) {
            return None;
        }
        row.webcam_geometry.as_ref()
    })
}

/// Cached Find AI YuNet crop from job folder (cc304a9 fallback when original has no stored crop).
/// DF-86c: never promote uncertain / plurality / multi-corner detections to confirmed geometry.
pub fn webcam_geometry_from_detection_file(job_dir: &Path) -> Option<WebcamGeometry> {
    let path = job_dir.join("webcam-detection.json");
    let raw = fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let state = value.get("state")?.as_str()?;
    if state != "detected" {
        return None;
    }
    let reason = value.get("reason").and_then(|item| item.as_str()).unwrap_or("");
    if reason.to_ascii_lowercase().contains("plurality") {
        return None;
    }
    if let Some(boxes) = value.get("boxes").and_then(|item| item.as_array()) {
        let mut corners = std::collections::BTreeSet::new();
        for box_value in boxes {
            if let Some(corner) = box_value.get("corner").and_then(|item| item.as_str()) {
                corners.insert(corner.to_ascii_lowercase());
            }
        }
        if corners.len() > 1 {
            return None;
        }
    }
    let crop = value.get("cropPercent")?.as_str()?.trim();
    if crop.is_empty() || crop == "0,0,0,0" {
        return None;
    }
    let shape = value
        .get("shape")
        .and_then(|item| item.as_str())
        .unwrap_or("circular")
        .to_string();
    let corner = value
        .get("corner")
        .and_then(|item| item.as_str())
        .unwrap_or("top_right")
        .replace('_', "-");
    Some(WebcamGeometry {
        crop: crop.to_string(),
        shape,
        corner,
        confidence: "medium".into(),
        source: "detected".into(),
        updated_at: Some(now_iso()),
    })
}

/// Persist detected crop onto the original library row so Open in editor / V Generate inherit it.
pub fn persist_original_webcam_geometry(
    catalog: &mut LibraryCatalog,
    source: &str,
    geometry: WebcamGeometry,
) -> bool {
    let Some(item) = catalog.items.iter_mut().find(|row| {
        is_original_kind(&row.kind) && row.trashed_at.is_none() && same_path(&row.source_path, source)
    }) else {
        return false;
    };
    if item.webcam_geometry.is_some() {
        return false;
    }
    item.webcam_geometry = Some(geometry);
    true
}

impl LibraryStore {
    pub fn apply_detected_webcam_geometry(
        &mut self,
        source: &str,
        geometry: WebcamGeometry,
    ) -> DesktopResult<bool> {
        if !persist_original_webcam_geometry(&mut self.catalog, source, geometry) {
            return Ok(false);
        }
        self.persist()?;
        Ok(true)
    }
}

fn is_generated_kind(kind: &str) -> bool {
    kind == KIND_EXPORT || kind == KIND_GENERATED
}

pub(crate) fn same_path(left: &str, right: &str) -> bool {
    let left_path = PathBuf::from(left);
    let right_path = PathBuf::from(right);
    if let (Ok(left_canon), Ok(right_canon)) = (left_path.canonicalize(), right_path.canonicalize())
    {
        return left_canon == right_canon;
    }
    Path::new(left) == Path::new(right)
}

fn normalize_title(title: &str) -> String {
    title
        .chars()
        .map(|ch| if ch.is_alphanumeric() || ch.is_whitespace() { ch.to_ascii_lowercase() } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn title_similarity(left: &str, right: &str) -> f64 {
    let left_norm = normalize_title(left);
    let right_norm = normalize_title(right);
    let left_tokens: Vec<&str> = left_norm.split_whitespace().filter(|token| token.len() > 2).collect();
    let right_tokens: Vec<&str> = right_norm.split_whitespace().filter(|token| token.len() > 2).collect();
    if left_tokens.is_empty() || right_tokens.is_empty() {
        return 0.0;
    }
    let mut shared = 0usize;
    for token in &left_tokens {
        if right_tokens.iter().any(|other| other == token) {
            shared += 1;
        }
    }
    let denom = left_tokens.len() + right_tokens.len() - shared;
    if denom == 0 { 0.0 } else { shared as f64 / denom as f64 }
}

fn refreshed_encounter_title(
    item: &LibraryItem,
    row: &crate::scanner_library::ScannerEncounter,
) -> String {
    let next = row
        .title
        .clone()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| row.description.clone().filter(|value| !value.trim().is_empty()))
        .unwrap_or_else(|| format!("Encounter at {:.1}s", row.start_sec));
    let current = item.title.trim();
    let previous = item
        .encounter
        .as_ref()
        .and_then(|encounter| encounter.title.clone())
        .unwrap_or_default();
    if current.is_empty()
        || current == previous.trim()
        || current.eq_ignore_ascii_case("unexpected visual beat")
        || current.eq_ignore_ascii_case("visual beat under review")
        || current.eq_ignore_ascii_case("speech moment under review")
    {
        return next;
    }
    item.title.clone()
}

fn outcome_rank(outcome: &str) -> u8 {
    match outcome {
        "recommended" => 3,
        "needs-review" => 2,
        "false-positive" => 0,
        _ => 1,
    }
}

fn overlapping_same_event(
    existing: &crate::scanner_library::ScannerEncounter,
    incoming: &crate::scanner_library::ScannerEncounter,
) -> bool {
    let overlap = (existing.end_sec.min(incoming.end_sec) - existing.start_sec.max(incoming.start_sec)).max(0.0);
    if overlap <= 0.0 {
        return false;
    }
    let existing_span = (existing.end_sec - existing.start_sec).max(0.001);
    let incoming_span = (incoming.end_sec - incoming.start_sec).max(0.001);
    let union = existing_span + incoming_span - overlap;
    let iou = if union > 0.0 { overlap / union } else { 0.0 };
    let containment = overlap / existing_span.min(incoming_span);
    if iou < 0.28 && containment < 0.55 {
        return false;
    }
    if (existing.start_sec - incoming.start_sec).abs() <= 0.35
        && (existing.end_sec - incoming.end_sec).abs() <= 0.35
    {
        return true;
    }
    let left_title = existing.title.clone().unwrap_or_default();
    let right_title = incoming.title.clone().unwrap_or_default();
    if left_title.trim().is_empty() || right_title.trim().is_empty() {
        return true;
    }
    if normalize_title(&left_title) == normalize_title(&right_title) {
        return true;
    }
    if title_similarity(&left_title, &right_title) >= 0.34 {
        return true;
    }
    // Strong temporal overlap on visual-only nominations: stage-resume Recommended
    // must merge with a prior Needs Review card even when titles differ.
    let visual = existing
        .path
        .as_deref()
        .or(incoming.path.as_deref())
        .is_some_and(|path| path.contains("visual"));
    visual && iou >= 0.32
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::{ExportRecord, MediaAsset, ProjectStore};

    fn temp_root() -> PathBuf {
        std::env::temp_dir().join(format!("tippy-library-{}", uuid::Uuid::new_v4().simple()))
    }

    fn store() -> (PathBuf, LibraryStore) {
        let dir = temp_root();
        let store = LibraryStore::open(&dir).unwrap();
        (dir, store)
    }

    fn write_video(dir: &Path, name: &str) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, b"video-bytes").unwrap();
        path
    }

    fn project_with_media(root: &Path, original: &Path, export: Option<&Path>) -> Project {
        let projects = ProjectStore::new(root.to_path_buf()).unwrap();
        let mut project = projects.create_project("Library project", "owner_1").unwrap();
        project.media.push(MediaAsset {
            media_id: "media_1".into(),
            original_path: original.display().to_string(),
            file_name: original
                .file_name()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            proxy_path: None,
            audio_path: None,
            thumbnail_path: None,
            preview_path: None,
            preview_window_start_ms: 0,
            preview_windows: Vec::new(),
            waveform: Vec::new(),
            probe: None,
            imported_at: now_iso(),
            source_bytes: fs::metadata(original).map(|meta| meta.len()).unwrap_or(0),
            scenes: Vec::new(),
            silences: Vec::new(),
            webcam_geometry: None,
        });
        if let Some(export) = export {
            project.exports.push(ExportRecord {
                export_id: "export_1".into(),
                media_id: "media_1".into(),
                path: export.display().to_string(),
                created_at: now_iso(),
                sequence_id: String::new(),
            });
        }
        projects.save_project(&project, false).unwrap();
        project
    }

    #[test]
    fn folders_can_nest() {
        let (dir, mut store) = store();
        let parent = store.create_folder(None, "Streams").unwrap();
        let child = store.create_folder(Some(&parent.id), "Friday").unwrap();
        assert_eq!(child.parent_id.as_deref(), Some(parent.id.as_str()));
        let nested = store.create_folder(Some(&child.id), "Highlights").unwrap();
        assert_eq!(nested.parent_id.as_deref(), Some(child.id.as_str()));
        let snapshot = store.snapshot();
        assert_eq!(snapshot.folders.len(), 3);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn membership_does_not_copy_the_source_file() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "vod.mp4");
        let original = fs::read(&source).unwrap();
        let folder = store.create_folder(None, "Clips").unwrap();
        store.upsert_path(
            KIND_ORIGINAL,
            "vod.mp4",
            &source.display().to_string(),
            None,
            None,
            None,
            None,
            None,
        );
        store.persist().unwrap();
        let item_id = store.catalog.items[0].id.clone();
        store.add_item_to_folder(&folder.id, &item_id).unwrap();
        assert_eq!(fs::read(&source).unwrap(), original);
        let copies: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .filter(|entry| {
                entry.path().extension().and_then(|ext| ext.to_str()) == Some("mp4")
            })
            .collect();
        assert_eq!(copies.len(), 1);
        assert_eq!(store.snapshot().memberships.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn deleting_a_folder_does_not_delete_the_source() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "keep.mp4");
        let folder = store.create_folder(None, "Temp").unwrap();
        store.upsert_path(
            KIND_ORIGINAL,
            "keep.mp4",
            &source.display().to_string(),
            None,
            None,
            None,
            None,
            None,
        );
        store.persist().unwrap();
        let item_id = store.catalog.items[0].id.clone();
        store.add_item_to_folder(&folder.id, &item_id).unwrap();
        store.delete_folder(&folder.id).unwrap();
        assert!(source.is_file());
        assert!(store.catalog.folders.is_empty());
        assert!(store.catalog.memberships.is_empty());
        assert_eq!(store.catalog.items.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn trash_can_be_restored() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "clip.mp4");
        store.upsert_path(
            KIND_ORIGINAL,
            "clip.mp4",
            &source.display().to_string(),
            None,
            None,
            None,
            None,
            None,
        );
        store.persist().unwrap();
        let item_id = store.catalog.items[0].id.clone();
        let trashed = store.trash_item(&item_id).unwrap();
        assert!(trashed.trashed_at.is_some());
        let restored = store.restore_item(&item_id).unwrap();
        assert!(restored.trashed_at.is_none());
        assert!(source.is_file());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn permanent_delete_refuses_original_recordings() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "original.mp4");
        store.upsert_path(
            KIND_ORIGINAL,
            "original.mp4",
            &source.display().to_string(),
            None,
            None,
            None,
            None,
            None,
        );
        store.persist().unwrap();
        let item_id = store.catalog.items[0].id.clone();
        let err = store.permanently_delete_item(&item_id).unwrap_err();
        assert!(err.to_string().contains("original"));
        assert!(source.is_file());
        assert_eq!(store.catalog.items.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn trash_restore_and_permanent_delete_never_remove_original_source_file() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "keep-original.mp4");
        let path = source.display().to_string();
        store.upsert_path(
            KIND_ORIGINAL,
            "keep-original.mp4",
            &path,
            None,
            None,
            None,
            None,
            None,
        );
        store.persist().unwrap();
        let item_id = store.catalog.items[0].id.clone();
        store.trash_item(&item_id).unwrap();
        assert!(source.is_file(), "trash is soft state only");
        store.restore_item(&item_id).unwrap();
        assert!(source.is_file());
        store.trash_item(&item_id).unwrap();
        let err = store.permanently_delete_item(&item_id).unwrap_err();
        assert!(err.to_string().contains("original"));
        assert!(source.is_file(), "permanent delete must refuse originals");
        assert_eq!(store.catalog.items.len(), 1);
        assert!(store.catalog.items[0].trashed_at.is_some());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn duplicate_paths_upsert_the_same_item() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "same.mp4");
        let path = source.display().to_string();
        let project = project_with_media(&dir, &source, None);
        store.upsert_project(&project).unwrap();
        store.upsert_project(&project).unwrap();
        store.upsert_path(
            KIND_ORIGINAL,
            "same.mp4",
            &path,
            Some(&project.project_id),
            Some("media_1"),
            Some(1920),
            Some(1080),
            Some(12_000),
        );
        store.persist().unwrap();
        assert_eq!(store.catalog.items.len(), 1);
        assert_eq!(store.catalog.items[0].kind, KIND_ORIGINAL);
        assert_eq!(store.catalog.items[0].width, Some(1920));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn short_sequence_exports_preserve_moment_and_encounter_ids() {
        use crate::project::{Sequence, SequenceClip};
        let (dir, mut store) = store();
        let original = write_video(&dir, "source.mp4");
        let short = write_video(&dir, "short-seq_abc.mp4");
        let mut project = project_with_media(&dir, &original, None);
        let moment_id =
            "enc_job-35260dce8e5f991db48543737ba9c72b6ba3ac566b93a753063edf7b490b21e9-local-gaming-41500";
        project.sequences.push(Sequence {
            sequence_id: "seq_1".into(),
            name: "Tippy Short".into(),
            clips: vec![SequenceClip {
                media_id: "media_1".into(),
                start_ms: 41_500,
                end_ms: 51_500,
            }],
            moment_id: moment_id.into(),
            variation: "tippy".into(),
            aspect_ratio: "9:16".into(),
            caption_theme: String::new(),
            export_preset: String::new(),
            captions: Vec::new(),
            changes: Vec::new(),
            preview_path: Some(short.display().to_string()),
            source_start_ms: 41_500,
            source_end_ms: 51_500,
            editor: Default::default(),
            assembly_layout: None,
        });
        store.upsert_project(&project).unwrap();
        store.upsert_project(&project).unwrap();
        let exports: Vec<_> = store
            .catalog
            .items
            .iter()
            .filter(|item| item.kind == KIND_EXPORT)
            .collect();
        assert_eq!(exports.len(), 1, "path-unique short-seq must not duplicate");
        assert_eq!(exports[0].moment_id.as_deref(), Some(moment_id));
        assert_eq!(
            exports[0].encounter_id.as_deref(),
            Some("job-35260dce8e5f991db48543737ba9c72b6ba3ac566b93a753063edf7b490b21e9-local-gaming-41500")
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn generated_export_can_be_permanently_deleted_when_unshared() {
        let (dir, mut store) = store();
        let original = write_video(&dir, "source.mp4");
        let export = write_video(&dir, "short.mp4");
        let project = project_with_media(&dir, &original, Some(&export));
        store.upsert_project(&project).unwrap();
        let export_id = store
            .catalog
            .items
            .iter()
            .find(|item| item.kind == KIND_EXPORT)
            .unwrap()
            .id
            .clone();
        store.permanently_delete_item(&export_id).unwrap();
        assert!(!export.exists());
        assert!(original.exists());
        assert_eq!(store.catalog.items.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn shared_generated_file_is_kept_when_one_item_is_removed() {
        let (dir, mut store) = store();
        let export = write_video(&dir, "shared-export.mp4");
        let path = export.display().to_string();
        store.upsert_path(
            KIND_EXPORT,
            "shared-export.mp4",
            &path,
            Some("proj_a"),
            Some("media_a"),
            None,
            None,
            None,
        );
        store.catalog.items.push(LibraryItem {
            id: new_id("lib"),
            kind: KIND_EXPORT.into(),
            title: "alias".into(),
            source_path: path,
            project_id: Some("proj_b".into()),
            media_id: Some("media_b".into()),
            width: None,
            height: None,
            duration_ms: None,
            size_bytes: None,
            thumbnail_path: None,
            favorite: false,
            trashed_at: None,
            created_at: now_iso(),
            missing: false,
            aspect: ASPECT_UNKNOWN.into(),
            encounter: None,
            encounter_id: None,
            moment_id: None,
            encounter_bounds: None,
            encounter_feedback: None, encounter_decision: None,
            webcam_geometry: None,
        });
        store.persist().unwrap();
        let first_id = store.catalog.items[0].id.clone();
        // The upsert collapsed to one item; force two catalog rows on the same path.
        assert_eq!(store.catalog.items.len(), 2);
        store.permanently_delete_item(&first_id).unwrap();
        assert!(export.exists());
        assert_eq!(store.catalog.items.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn missing_file_is_flagged_and_relink_updates_the_path() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "gone.mp4");
        store.upsert_path(
            KIND_ORIGINAL,
            "gone.mp4",
            &source.display().to_string(),
            None,
            None,
            None,
            None,
            None,
        );
        store.persist().unwrap();
        fs::remove_file(&source).unwrap();
        let snapshot = store.snapshot();
        assert!(snapshot.items[0].missing);
        let relinked = write_video(&dir, "back.mp4");
        let item_id = snapshot.items[0].id.clone();
        let updated = store
            .relink_item(&item_id, &relinked.display().to_string())
            .unwrap();
        assert!(!updated.missing);
        assert_eq!(updated.source_path, relinked.display().to_string());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn nested_folder_move_refuses_a_cycle() {
        let (dir, mut store) = store();
        let parent = store.create_folder(None, "Parent").unwrap();
        let child = store.create_folder(Some(&parent.id), "Child").unwrap();
        let err = store
            .move_folder(&parent.id, Some(&child.id))
            .unwrap_err();
        assert!(err.to_string().contains("cannot be moved"));
        store.move_folder(&child.id, None).unwrap();
        assert_eq!(store.catalog.folders[1].parent_id, None);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn aspect_follows_probe_dimensions() {
        assert_eq!(aspect_from_dimensions(Some(1920), Some(1080)), ASPECT_HORIZONTAL);
        assert_eq!(aspect_from_dimensions(Some(1080), Some(1920)), ASPECT_VERTICAL);
        assert_eq!(aspect_from_dimensions(Some(1080), Some(1080)), ASPECT_SQUARE);
        assert_eq!(aspect_from_dimensions(None, Some(1080)), ASPECT_UNKNOWN);
    }

    #[test]
    fn library_item_can_be_renamed() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "named.mp4");
        store.upsert_path(
            KIND_ORIGINAL,
            "old title",
            &source.display().to_string(),
            None,
            None,
            None,
            None,
            None,
        );
        store.persist().unwrap();
        let item_id = store.catalog.items[0].id.clone();
        let renamed = store.rename_item(&item_id, "Friday stream").unwrap();
        assert_eq!(renamed.title, "Friday stream");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn index_all_reads_project_media_without_duplicating_paths() {
        let (dir, mut library) = store();
        let original = write_video(&dir, "stream.mp4");
        let export = write_video(&dir, "export.mp4");
        let project = project_with_media(&dir, &original, Some(&export));
        let projects = ProjectStore::new(dir.clone()).unwrap();
        let snapshot = index_project(&projects, &mut library, &project.project_id).unwrap();
        assert_eq!(snapshot.items.len(), 2);
        let again = index_all(&projects, &mut library).unwrap();
        assert_eq!(again.items.len(), 2);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn listing_a_completed_catalog_does_not_rewrite_library_or_add_encounters() {
        let (dir, mut library) = store();
        let original = write_video(&dir, "stream.mp4");
        let project = project_with_media(&dir, &original, None);
        let projects = ProjectStore::new(dir.clone()).unwrap();
        index_project(&projects, &mut library, &project.project_id).unwrap();
        library
            .ingest_scanner(
                &original.display().to_string(),
                vec![encounter_row(
                    "clip-1",
                    "recommended",
                    10.0,
                    18.0,
                    Some("Door open"),
                )],
                Vec::new(),
            )
            .unwrap();
        let before = fs::read(dir.join("library.json")).unwrap();
        let encounter_count = library
            .catalog
            .items
            .iter()
            .filter(|item| item.kind == "encounter")
            .count();
        let snapshot = index_all(&projects, &mut library).unwrap();
        let after = fs::read(dir.join("library.json")).unwrap();
        assert_eq!(before, after);
        assert_eq!(
            snapshot
                .items
                .iter()
                .filter(|item| item.kind == "encounter")
                .count(),
            encounter_count
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn index_all_registers_on_disk_identity_mp4_not_uuid() {
        let (dir, mut library) = store();
        let original = write_video(&dir, "stream.mp4");
        let project = project_with_media(&dir, &original, None);
        let projects = ProjectStore::new(dir.clone()).unwrap();
        let director = projects
            .project_dir(&project.project_id)
            .unwrap()
            .join("derived")
            .join("director");
        let identity = director.join("r-2051f206550dbe70531a");
        let uuid = director.join("1994b3b686c64fd38d0dec7d392cd0cb");
        fs::create_dir_all(&identity).unwrap();
        fs::create_dir_all(&uuid).unwrap();
        let horizontal = identity.join("horizontal.mp4");
        fs::write(&horizontal, b"mp4").unwrap();
        fs::write(
            identity.join("director-render.json"),
            serde_json::json!({
                "outputs": [{ "id": "horizontal", "path": horizontal }],
                "outputDir": identity,
                "requestedOutputDir": uuid,
            })
            .to_string(),
        )
        .unwrap();
        fs::write(uuid.join("horizontal.mp4"), b"uuid").unwrap();
        let snapshot = index_all(&projects, &mut library).unwrap();
        let exports: Vec<_> = snapshot
            .items
            .iter()
            .filter(|item| item.kind == KIND_EXPORT)
            .collect();
        assert_eq!(exports.len(), 1);
        assert!(exports[0].source_path.contains("r-2051f206"));
        assert!(!exports[0].source_path.contains("1994b3b6"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn phase3_ingest_persists_highlights_and_director_exports_across_reopen() {
        let job_root = PathBuf::from(r"E:\Tippy-Test-Media\jobs\phase3-e2e-studio\work");
        let source = PathBuf::from(r"E:\Tippy-Test-Media\extracted-clips\work\smp-loud_reaction-1800-1800s.mp4");
        if !job_root.is_dir() || !source.is_file() {
            return;
        }
        let job = crate::scanner_library::ScannerJob {
            source: source.clone(),
            root: job_root.clone(),
            owner: "phase3-e2e".into(),
            audio_track: 0,
        };
        let rows = crate::scanner_library::load_encounters(&job).expect("load e2e encounters");
        let ids: Vec<String> = rows.iter().map(|row| row.id.clone()).collect();
        let assets = crate::scanner_library::director_assets(&job_root, &ids);
        // Host fixture may be present but incomplete (fewer than 3 director assets).
        // Skip rather than fail CI/local runs; same early-return contract as missing paths.
        if rows.is_empty() || assets.len() < 3 {
            return;
        }
        let (dir, mut store) = store();
        let probed: Vec<(String, String, crate::media::ProbeInfo)> = assets
            .into_iter()
            .map(|(id, path)| {
                let orientation = path.file_name().and_then(|name| name.to_str()).unwrap_or("");
                let (width, height) = if orientation == "vertical.mp4" { (1080, 1920) } else { (1920, 1080) };
                (
                    id,
                    path.to_string_lossy().into_owned(),
                    crate::media::ProbeInfo {
                        duration_ms: 10_000,
                        width,
                        height,
                        frame_rate: 30.0,
                        video_codec: "h264".into(),
                        audio_codec: "aac".into(),
                        size_bytes: 1_000_000,
                    },
                )
            })
            .collect();
        store
            .ingest_scanner(&source.to_string_lossy(), rows.clone(), probed)
            .expect("ingest scanner job into library");
        let first = store.snapshot();
        let encounter_count = first.items.iter().filter(|item| item.kind == "encounter").count();
        let export_count = first.items.iter().filter(|item| item.kind == KIND_EXPORT && item.encounter_id.is_some()).count();
        // Overlapping same-event rows collapse at ingest; distinct nearby speech moments remain.
        assert!(encounter_count >= 2, "expected deduped AI Highlights encounters, found {encounter_count}");
        assert!(export_count >= 3, "expected linked Director exports, found {export_count}");
        assert!(first.items.iter().any(|item| {
            item.kind == "encounter"
                && item.title != format!("Encounter at {:.1}s", item.encounter.as_ref().map(|row| row.start_sec).unwrap_or(0.0))
        }));
        let titles: Vec<_> = first.items.iter()
            .filter(|item| item.kind == "encounter")
            .map(|item| item.title.to_ascii_lowercase())
            .collect();
        assert!(titles.iter().any(|title| title.contains("black") || title.contains("wait")));
        drop(store);
        let mut reopened = LibraryStore::open(&dir).expect("reopen library after restart");
        let second = reopened.snapshot();
        assert_eq!(
            second.items.iter().filter(|item| item.kind == "encounter").count(),
            encounter_count
        );
        assert_eq!(
            second.items.iter().filter(|item| item.kind == KIND_EXPORT && item.encounter_id.is_some()).count(),
            export_count
        );
        assert!(second.items.iter().any(|item| {
            item.kind == "encounter" && item.encounter.as_ref().is_some_and(|row| row.outcome == "recommended")
        }));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn encounter_inherits_original_webcam_crop() {
        let original: LibraryItem = serde_json::from_value(serde_json::json!({
            "id": "lib_original",
            "kind": "original",
            "title": "vod.mp4",
            "sourcePath": "E:/vod.mp4",
            "createdAt": "2026-12-13T00:00:00Z",
            "webcamGeometry": {
                "crop": "82.5,10,12.5,13.3333",
                "shape": "circular",
                "corner": "top-right",
                "confidence": "medium",
                "source": "detected"
            }
        })).unwrap();
        let encounter: LibraryItem = serde_json::from_value(serde_json::json!({
            "id": "encounter:local-gaming-57500",
            "kind": "encounter",
            "title": "Why is it black though?",
            "sourcePath": "E:/vod.mp4",
            "createdAt": "2026-12-13T00:00:00Z",
            "webcamGeometry": null
        })).unwrap();
        let catalog = [original, encounter.clone()];
        let inherited = inherited_webcam_geometry(&encounter, &catalog).unwrap();
        assert_eq!(inherited.crop, "82.5,10,12.5,13.3333");
        assert_eq!(inherited.shape, "circular");
        let dir = std::env::temp_dir().join(format!("tippy-inherit-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let mut store = LibraryStore::open(&dir).unwrap();
        store.catalog.items = catalog.to_vec();
        let snapshot = store.snapshot();
        let hydrated = snapshot.items.iter().find(|item| item.id == encounter.id).unwrap();
        assert_eq!(hydrated.webcam_geometry.as_ref().map(|geometry| geometry.crop.as_str()), Some("82.5,10,12.5,13.3333"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn detection_file_supplies_webcam_crop_for_v_generate() {
        let dir = std::env::temp_dir().join(format!("tippy-webcam-{}", uuid::Uuid::new_v4().simple()));
        let job = dir.join("job");
        fs::create_dir_all(&job).unwrap();
        fs::write(
            job.join("webcam-detection.json"),
            r#"{"state":"detected","corner":"top_right","shape":"circular","cropPercent":"82.5000,3.3300,15.0000,20.0000","reason":"Webcam detected at top-right (circular).","boxes":[{"corner":"top_right"},{"corner":"top_right"}]}"#,
        )
        .unwrap();
        let geometry = webcam_geometry_from_detection_file(&job).expect("crop");
        assert_eq!(geometry.crop, "82.5000,3.3300,15.0000,20.0000");
        assert_eq!(geometry.shape, "circular");
        assert_eq!(geometry.corner, "top-right");
        assert_eq!(geometry.source, "detected");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn df86c_plurality_detection_is_not_persisted_as_confirmed_geometry() {
        let dir = std::env::temp_dir().join(format!("tippy-webcam-df86c-{}", uuid::Uuid::new_v4().simple()));
        let job = dir.join("job");
        fs::create_dir_all(&job).unwrap();
        // Exact DF-86c crop + plurality reason that must not become confirmed geometry.
        fs::write(
            job.join("webcam-detection.json"),
            r#"{"state":"detected","corner":"top_right","shape":"rectangular","cropPercent":"89.0090,15.0989,4.7606,10.4483","reason":"Webcam plurality at top-right (rectangular); 6 frames vs 3 minority.","boxes":[{"corner":"top_right"},{"corner":"top_left"},{"corner":"top_right"},{"corner":"bottom_right"}]}"#,
        )
        .unwrap();
        assert!(webcam_geometry_from_detection_file(&job).is_none());
        fs::write(
            job.join("webcam-detection.json"),
            r#"{"state":"uncertain","reason":"YuNet face boxes disagree on corner. Presence is not confirmed."}"#,
        )
        .unwrap();
        assert!(webcam_geometry_from_detection_file(&job).is_none());
        let _ = fs::remove_dir_all(dir);
    }

    fn encounter_row(
        id: &str,
        outcome: &str,
        start_sec: f64,
        end_sec: f64,
        title: Option<&str>,
    ) -> crate::scanner_library::ScannerEncounter {
        crate::scanner_library::ScannerEncounter {
            id: id.into(),
            start_sec,
            end_sec,
            outcome: outcome.into(),
            editorial_policy_version: None,
            historical_reason: None,
            reason: "fixture".into(),
            title: title.map(str::to_string),
            description: None,
            why_worth_clipping: None,
            confidence: Some(0.8),
            path: Some("visual-only".into()),
            editorial: None,
            job_dir: None,
            audio_track: None,
            thumbnail_path: None,
            evidence_timeline: Vec::new(),
            evidence: None,
            diagnosis: None,
        }
    }

    #[test]
    fn recommended_upgrades_overlapping_needs_review_on_ingest() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "reaction.mp4");
        let source_s = source.to_string_lossy().into_owned();
        store
            .ingest_scanner(
                &source_s,
                vec![encounter_row(
                    "job-hash-lf-visual-196000",
                    "needs-review",
                    192.0,
                    202.0,
                    None,
                )],
                Vec::new(),
            )
            .unwrap();
        assert_eq!(
            store
                .snapshot()
                .items
                .iter()
                .filter(|item| item.kind == "encounter")
                .count(),
            1
        );
        store
            .ingest_scanner(
                &source_s,
                vec![encounter_row(
                    "lf-visual-191000",
                    "recommended",
                    187.0,
                    197.0,
                    None,
                )],
                Vec::new(),
            )
            .unwrap();
        let encounters: Vec<_> = store
            .snapshot()
            .items
            .into_iter()
            .filter(|item| item.kind == "encounter")
            .collect();
        assert_eq!(encounters.len(), 1, "overlap must merge, not duplicate");
        let item = &encounters[0];
        assert_eq!(item.id, "encounter:lf-visual-191000");
        let row = item.encounter.as_ref().unwrap();
        assert_eq!(row.outcome, "recommended");
        assert_eq!(row.id, "lf-visual-191000");
        assert!((row.start_sec - 187.0).abs() < f64::EPSILON);
        assert!((row.end_sec - 197.0).abs() < f64::EPSILON);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn ingest_refreshes_stale_title_and_keeps_current_encounter_id() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "reaction.mp4");
        let source_s = source.to_string_lossy().into_owned();
        store
            .ingest_scanner(
                &source_s,
                vec![encounter_row(
                    "local-gaming-12500",
                    "recommended",
                    12.5,
                    32.5,
                    Some("Unexpected visual beat"),
                )],
                Vec::new(),
            )
            .unwrap();
        store
            .ingest_scanner(
                &source_s,
                vec![encounter_row(
                    "local-gaming-11000",
                    "recommended",
                    15.0,
                    22.5,
                    Some("Knockdown and elimination"),
                )],
                Vec::new(),
            )
            .unwrap();
        let encounters: Vec<_> = store
            .snapshot()
            .items
            .into_iter()
            .filter(|item| item.kind == "encounter")
            .collect();
        assert_eq!(encounters.len(), 1);
        assert_eq!(encounters[0].id, "encounter:local-gaming-11000");
        assert_eq!(encounters[0].title, "Knockdown and elimination");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn ingest_registers_export_assets_for_encounter() {
        let (dir, mut store) = store();
        let source = write_video(&dir, "reaction.mp4");
        let export = write_video(&dir, "horizontal.mp4");
        let probe = crate::media::ProbeInfo {
            duration_ms: 10_000,
            width: 1920,
            height: 1080,
            frame_rate: 30.0,
            video_codec: "h264".into(),
            audio_codec: "aac".into(),
            size_bytes: 12_000,
        };
        store
            .ingest_scanner(
                &source.to_string_lossy(),
                vec![encounter_row("lf-visual-191000", "recommended", 187.0, 197.0, None)],
                vec![("lf-visual-191000".into(), export.to_string_lossy().into_owned(), probe)],
            )
            .unwrap();
        let snap = store.snapshot();
        let exports: Vec<_> = snap
            .items
            .iter()
            .filter(|item| item.kind == KIND_EXPORT)
            .collect();
        assert_eq!(exports.len(), 1);
        assert_eq!(exports[0].encounter_id.as_deref(), Some("lf-visual-191000"));
        let _ = fs::remove_dir_all(dir);
    }
}
