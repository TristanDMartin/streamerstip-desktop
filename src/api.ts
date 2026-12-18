import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type {
  AppMeta,
  AssemblyLayout,
  EncounterBounds,
  LibraryCatalog,
  LibraryFolder,
  Project,
  TimelineEdit,
  TippyEvent,
  TippyReply,
  Workspace,
} from "./types";

export function getAppMeta(): Promise<AppMeta> {
  return invoke<AppMeta>("app_meta");
}

export function listWorkspace(): Promise<Workspace> {
  return invoke<Workspace>("list_workspace");
}

export interface HostResourcesReading {
  cpuPercent: number | null;
  memoryPercent: number | null;
  gpuUtilPercent: number | null;
  vramTotalMb: number | null;
  vramUsedMb: number | null;
  encoderUtilPercent: number | null;
  availPhysMb?: number | null;
  commitPercent?: number | null;
  memoryMeasured?: boolean;
}

export function hostResources(): Promise<HostResourcesReading> {
  return invoke<HostResourcesReading>("host_resources");
}

export function logResourceDecision(line: string): Promise<void> {
  return invoke<void>("log_resource_decision", { line });
}

/** Matches `guard::GuardSnapshotDto` from the desktop Tippy Guard backend (PR #16). */
export interface BackendGuardSnapshot {
  schemaVersion: number;
  policy: string;
  profile: string;
  level: string;
  pressureLevel?: string;
  crashRecovery: boolean;
  emergencyActive: boolean;
  processingAllowed: boolean;
  intensiveBlocked: boolean;
  restartLoopBlocked: boolean;
  uncleanExitCount: number;
  lastIssue: string | null;
  lastHeartbeatAt: string;
  message: string;
  telemetryHealth?: string;
  containmentStatus?: string;
  containmentVerified?: boolean;
  activeAiProvider?: string | null;
  processingStage?: string | null;
  analysisWindowsCompleted?: number | null;
  analysisWindowsTotal?: number | null;
  lastVerifiedCheckpoint?: string | null;
  workerMemoryMb?: number | null;
}

export interface ProcessKillResult {
  pid: number;
  requested: boolean;
  verifiedDead: boolean;
}

export function isBackendGuardSnapshot(value: unknown): value is BackendGuardSnapshot {
  if (!value || typeof value !== "object") return false;
  const snap = value as BackendGuardSnapshot;
  return (
    snap.schemaVersion === 1 &&
    typeof snap.policy === "string" &&
    typeof snap.profile === "string" &&
    typeof snap.emergencyActive === "boolean" &&
    typeof snap.intensiveBlocked === "boolean" &&
    typeof snap.crashRecovery === "boolean"
  );
}

/** Contract command — returns null when the backend Guard handler is unavailable. */
export async function guardGetSnapshot(): Promise<BackendGuardSnapshot | null> {
  try {
    const snap = await invoke<BackendGuardSnapshot>("guard_get_snapshot");
    return isBackendGuardSnapshot(snap) ? snap : null;
  } catch {
    return null;
  }
}

export async function guardSetProfile(
  profile: string,
): Promise<BackendGuardSnapshot | null> {
  try {
    const snap = await invoke<BackendGuardSnapshot>("guard_set_profile", { profile });
    return isBackendGuardSnapshot(snap) ? snap : null;
  } catch {
    return null;
  }
}

export async function guardAcknowledgeEmergency(): Promise<BackendGuardSnapshot | null> {
  try {
    const snap = await invoke<BackendGuardSnapshot>("guard_acknowledge_emergency");
    return isBackendGuardSnapshot(snap) ? snap : null;
  } catch {
    return null;
  }
}

export async function guardResumeSafeMode(): Promise<BackendGuardSnapshot> {
  return invoke<BackendGuardSnapshot>("guard_resume_safe_mode");
}

export interface GuardRecoveryStatus {
  projectId: string | null;
  projectName: string | null;
  stage: string | null;
  lastVerifiedProgress: number | null;
  processingStopped: boolean;
  workersTerminated: boolean;
  checkpointExists: boolean;
  sourceRecordingStatus: string;
  recoveryState: string;
}

export async function guardRecoveryStatus(): Promise<GuardRecoveryStatus | null> {
  try {
    return await invoke<GuardRecoveryStatus>("guard_recovery_status");
  } catch {
    return null;
  }
}

/** Test-only; requires TIPPY_GUARD_SIMULATE=1 on the desktop process. */
export async function guardSimulateEmergency(): Promise<BackendGuardSnapshot | null> {
  try {
    const snap = await invoke<BackendGuardSnapshot>("guard_simulate_emergency");
    return isBackendGuardSnapshot(snap) ? snap : null;
  } catch {
    return null;
  }
}

export async function guardEmergencyStop(
  issue?: string,
): Promise<BackendGuardSnapshot | null> {
  try {
    const snap = await invoke<BackendGuardSnapshot>("guard_emergency_stop", {
      issue: issue ?? null,
    });
    return isBackendGuardSnapshot(snap) ? snap : null;
  } catch {
    return null;
  }
}

export function onGuardEmergency(
  handler: (payload: unknown) => void,
): Promise<UnlistenFn> {
  return listen("tippy://guard/emergency", (event) => handler(event.payload));
}

export function onGuardSnapshot(
  handler: (payload: unknown) => void,
): Promise<UnlistenFn> {
  return listen("tippy://guard/snapshot", (event) => handler(event.payload));
}

export function onGuardKills(
  handler: (payload: ProcessKillResult[]) => void,
): Promise<UnlistenFn> {
  return listen("tippy://guard/kills", (event) => {
    const payload = event.payload;
    if (Array.isArray(payload)) {
      handler(payload as ProcessKillResult[]);
    }
  });
}

export function createProject(name: string): Promise<Project> {
  return invoke<Project>("create_project", { name });
}

export function openProject(projectId: string): Promise<Project> {
  return invoke<Project>("open_project", { projectId });
}

export function pickVideo(audio = false): Promise<string | null> {
  return invoke<string | null>("pick_video", { audio });
}

export function preparePlayback(sourcePath: string): Promise<string> {
  return invoke<string>("prepare_playback", { sourcePath });
}

export function importVideo(projectId: string, path: string): Promise<Project> {
  return invoke<Project>("import_video", { projectId, path });
}

export function startMediaAnalysis(
  projectId: string,
  mediaId: string,
): Promise<Project> {
  return invoke<Project>("start_media_analysis", { projectId, mediaId });
}

export function requestPreviewWindow(
  projectId: string,
  mediaId: string,
  startMs?: number,
  prefetch = false,
): Promise<Project> {
  return invoke<Project>("request_preview_window", {
    prefetch,
    projectId,
    mediaId,
    startMs: startMs ?? null,
  });
}

export function requestPlaybackProxy(
  projectId: string,
  mediaId: string,
): Promise<Project> {
  return invoke<Project>("request_playback_proxy", { projectId, mediaId });
}

export function cancelDirectorRender(projectId: string): Promise<void> {
  return invoke<void>("cancel_director_render", { projectId });
}

export function sampleSourceLayout(projectId: string): Promise<number[][]> {
  return invoke<number[][]>("sample_source_layout", { projectId });
}

export function exportAssembly(projectId: string, orientation: "horizontal" | "vertical", settings: AssemblyLayout, previewOnly = false): Promise<Project> {
  return invoke<Project>("director_export_assembly", { projectId, orientation, settings, previewOnly });
}

export function exportVideo(
  projectId: string,
  mediaId: string,
): Promise<Project> {
  return invoke<Project>("export_video", { projectId, mediaId });
}

export function createShort(projectId: string, momentId: string): Promise<Project> {
  return invoke<Project>("create_short", { projectId, momentId });
}

export function undoShortChange(
  projectId: string,
  sequenceId: string,
): Promise<Project> {
  return invoke<Project>("undo_short_change", { projectId, sequenceId });
}

export function acceptShortChanges(
  projectId: string,
  sequenceId: string,
): Promise<Project> {
  return invoke<Project>("accept_short_changes", { projectId, sequenceId });
}

export function exportShort(projectId: string, sequenceId: string): Promise<Project> {
  return invoke<Project>("export_short", { projectId, sequenceId });
}

export function editTimeline(
  projectId: string,
  edit: TimelineEdit,
): Promise<Project> {
  return invoke<Project>("edit_timeline", { projectId, edit });
}

export function cancelJob(projectId: string, jobId: string): Promise<Project> {
  return invoke<Project>("cancel_job", { projectId, jobId });
}

export function pauseJob(projectId: string, jobId: string): Promise<Project> {
  return invoke<Project>("pause_job", { projectId, jobId });
}

export function resumeJob(projectId: string, jobId: string): Promise<Project> {
  return invoke<Project>("resume_job", { projectId, jobId });
}

export interface LongformCheckpointProgressDto {
  lastCompletedIndex: number;
  windowCount: number;
  status: string;
  exitReason?: string | null;
  nextWindowIndex: number;
}

export function longformCheckpointProgress(
  projectId: string,
  mediaId: string,
): Promise<LongformCheckpointProgressDto | null> {
  return invoke<LongformCheckpointProgressDto | null>("longform_checkpoint_progress", {
    projectId,
    mediaId,
  });
}

export function retryJob(projectId: string, jobId: string): Promise<Project> {
  return invoke<Project>("retry_job", { projectId, jobId });
}

export function submitTippy(text: string, projectId?: string): Promise<TippyReply> {
  return invoke<TippyReply>("submit_tippy", { text, projectId: projectId ?? null });
}

export function onTippyEvent(
  handler: (event: TippyEvent) => void,
): Promise<UnlistenFn> {
  return listen<TippyEvent>("tippy-event", (event) => {
    handler(event.payload);
  });
}

export interface ObsChatSignal {
  idempotencyKey?: string;
  phrase?: string;
}

export function projectFromHighlight(itemId: string, version: string | null): Promise<Project> {
  return invoke<Project>("project_from_highlight", { itemId, version });
}

export function saveHighlightBounds(itemId: string, bounds: EncounterBounds | null): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("save_highlight_bounds", { itemId, bounds });
}

export function decideHighlight(itemId: string, decision: "approved" | "rejected" | null, version: string | null): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("decide_highlight", { itemId, decision, version });
}

export function recordHighlightFeedback(itemId: string, action: string): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("record_highlight_feedback", { itemId, action });
}

export function exportScannerEncounter(options: {
  itemId: string;
  orientation: "horizontal" | "vertical";
  layout: "full" | "balanced" | "floating" | "gameplay";
  region: string;
  captions: boolean;
  version: string | null;
  cameraSize?: number;
  cameraX?: number;
  cameraY?: number;
  placementMode?: "automatic" | "manual";
}): Promise<void> {
  return invoke<void>("director_export_encounter", options);
}

export function listLibrary(): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("list_library");
}

export function revealLibraryAsset(sourcePath: string): Promise<void> {
  return invoke<void>("reveal_library_asset", { sourcePath });
}

export function createFolder(
  name: string,
  parentId?: string | null,
): Promise<LibraryFolder> {
  return invoke<LibraryFolder>("create_folder", {
    name,
    parentId: parentId ?? null,
  });
}

export function renameFolder(folderId: string, name: string): Promise<LibraryFolder> {
  return invoke<LibraryFolder>("rename_folder", { folderId, name });
}

export function moveFolder(
  folderId: string,
  parentId?: string | null,
): Promise<LibraryFolder> {
  return invoke<LibraryFolder>("move_folder", {
    folderId,
    parentId: parentId ?? null,
  });
}

export function deleteFolder(folderId: string): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("delete_folder", { folderId });
}

export function addItemToFolder(
  folderId: string,
  itemId: string,
): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("add_item_to_folder", { folderId, itemId });
}

export function removeItemFromFolder(
  folderId: string,
  itemId: string,
): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("remove_item_from_folder", { folderId, itemId });
}

export function renameLibraryItem(
  itemId: string,
  title: string,
): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("rename_library_item", { itemId, title });
}

export function favoriteItem(
  itemId: string,
  favorite: boolean,
): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("favorite_item", { itemId, favorite });
}

export function trashItem(itemId: string): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("trash_item", { itemId });
}

export function restoreItem(itemId: string): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("restore_item", { itemId });
}

export function permanentlyDeleteItem(itemId: string): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("permanently_delete_item", { itemId });
}

export function relinkItem(
  itemId: string,
  sourcePath: string,
): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("relink_item", { itemId, sourcePath });
}

export function searchLibrary(query: string): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("search_library", { query });
}

export function indexProjectMedia(projectId: string): Promise<LibraryCatalog> {
  return invoke<LibraryCatalog>("index_project_media", { projectId });
}

export function onObsChatCapture(
  handler: (signal: ObsChatSignal) => void,
): Promise<UnlistenFn> {
  return listen<string>("obs-chat-capture", (event) => {
    try {
      const parsed = JSON.parse(event.payload) as ObsChatSignal;
      handler(parsed);
    } catch {
      handler({});
    }
  });
}
