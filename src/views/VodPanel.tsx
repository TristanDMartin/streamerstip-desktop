import { pickVideo } from "../api";
import { useEffect, useMemo, useState } from "react";

import { createLocalEditGrant } from "../obs/captureContracts";
import { VOD_STEPS } from "../obs/mediaHandoff";
import {
  intelligenceModeLabel,
  intelligenceModeUsesClaudeMock,
  isIntelligenceMode,
  type IntelligenceMode,
} from "../obs/intelligenceMode";
import { decideDesktopProcessing, UNKNOWN_GPU, type ObsObservation, type ProcessingMode } from "../obs/scheduler";
import { planReplayManifest } from "../obs/sidecarPlan";
import { VodDesk, type SidecarRunner } from "../obs/vodDesk";

interface VodPanelProps {
  enabled: boolean;
  defaultScannerCli?: string;
  defaultWorkDir?: string;
  recordingPath?: string;
  ownerId: string;
  mode: ProcessingMode;
  activity: ObsObservation;
  suspendProcessing: boolean;
  creatorMode?: boolean;
  replayPath: string;
  replayAuthorized: boolean;
  replaySavedAt: string;
  editGrants: readonly unknown[];
}

const EMPTY_ACTIVITY: ObsObservation = {
  processDetected: false,
  streaming: false,
  recording: false,
  droppedFrames: null,
  laggedFrames: null,
};

export function VodPanel({
  enabled,
  defaultScannerCli = "",
  defaultWorkDir = "",
  recordingPath = "",
  ownerId,
  mode,
  activity,
  suspendProcessing,
  creatorMode = false,
  replayPath,
  replayAuthorized,
  replaySavedAt,
  editGrants,
}: VodPanelProps) {
  const decision = decideDesktopProcessing({
    requestedMode: mode,
    obs: activity,
    gpu: UNKNOWN_GPU,
  });
  const [folder, setFolder] = useState("");
  const [files, setFiles] = useState(recordingPath);
  const [cli, setCli] = useState(defaultScannerCli);
  useEffect(() => {
    if (defaultScannerCli.trim()) {
      setCli(defaultScannerCli);
    }
  }, [defaultScannerCli]);
  const [workDir, setWorkDir] = useState(defaultWorkDir);
  useEffect(() => setWorkDir(current => current || defaultWorkDir), [defaultWorkDir]);
  const [authorized, setAuthorized] = useState(false);
  const [audioTrack, setAudioTrack] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState("Idle.");
  const [candidates, setCandidates] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [outputs, setOutputs] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const [contentProfile, setContentProfile] = useState("gaming");
  const [intelligenceMode, setIntelligenceMode] = useState<IntelligenceMode>("tippy-local");
  const [evidenceShareConsent, setEvidenceShareConsent] = useState(false);
  const desk = useMemo(() => new VodDesk(browserSidecar, {
    nodePath: "node",
    scannerCli: cli,
    workDir,
  }, enabled), [cli, enabled, workDir]);
  const listed = files.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  const claudeMock = intelligenceModeUsesClaudeMock(intelligenceMode);

  async function processRecording() {
    setProcessing(true);
    setProgress(claudeMock
      ? "Tippy AI Enhanced (mocked Claude). No live API calls. Evidence stays on this PC."
      : "Tippy Local processing. Reuse the same recording and options to resume.");
    try {
      const result = await desk.process({ filePath: listed[0], ownerId, authorized, audioTrack, mode, activity,
        contentProfile: mode === "live" ? undefined : contentProfile,
        claudeMock,
        evidenceShareConsent: claudeMock ? evidenceShareConsent : true,
        resources: { suspendProcessing }, onLine: setProgress });
      const stdout = result.result?.stdout?.trim();
      let partial = false;
      if (stdout) {
        try { partial = JSON.parse(stdout.split("\n").at(-1) ?? "{}").complete === false; }
        catch { /* Existing cached jobs may print no summary. */ }
      }
      setProgress(result.ok
        ? partial ? "Partial highlights are available. Resume after restoring any unavailable local components."
          : claudeMock
            ? "AI Enhanced (mock) complete. Open AI Highlights — recommendations use the same library and playback contracts."
            : "Local processing complete. Open AI Highlights to review the results."
        : result.reason === "resources_suspended"
          ? "Analysis did not start because system resources are suspended. Use Check system resources in Settings until Processing can run, then try Process again."
          : result.reason === "evidence_consent_required"
            ? "Tippy AI Enhanced needs explicit consent to prepare local evidence packages for mocked Claude (nothing is uploaded)."
            : result.reason);
      if (result.ok && result.result?.stdout) setOutputs(result.result.stdout.trim().split("\n"));
    } catch (error) {
      const message = String(error);
      if (/cancelled|canceled|AbortError/i.test(message) && !/sidecar_missing/i.test(message)) {
        setProgress("Analysis canceled. The local job was stopped. Click Process or resume recording to continue from the last checkpoint when Processing can run.");
      } else if (/sidecar_missing/i.test(message)) {
        setProgress("The analysis process is no longer running (missing sidecar). Nothing new was marked complete. Check Process or resume if a checkpoint remains.");
      } else {
        setProgress(message);
      }
    } finally {
      setProcessing(false);
    }
  }

  if (creatorMode) {
    return (
      <section className="panel" data-testid="vod-stub">
        <h2>Import recording</h2>
        <p>
          {enabled
            ? "Add a local recording. Analysis stays on this PC."
            : "Recording import is ready. Start analysis from New Project."}
        </p>
        <button
          type="button"
          className="secondary"
          disabled={processing || !enabled}
          onClick={async () => {
            try {
              const path = await pickVideo();
              if (path) {
                setFiles(path);
                setAuthorized(false);
              }
            } catch (error) {
              setProgress(String(error));
            }
          }}
        >
          Browse recording
        </button>
        {files ? <p data-testid="streamready-import-path">{files}</p> : null}
      </section>
    );
  }

  return (
    <section className="panel" data-testid="vod-stub">
      <h2>VOD intelligence</h2>
      <p>
        {enabled
          ? "The local scanner is flagged on. Nothing is uploaded."
          : "desktopVodIntelligence is off. The steps below stay in this app and do not run."}
      </p>
      <p>
        {decision.downgraded
          ? `Processing stays on ${decision.effectiveMode} (${decision.reasons.join(", ")}).`
          : `Processing is ${decision.effectiveMode}. Policy ${decision.policy}.`}
        {suspendProcessing
          ? " Background processing is suspended until CPU and memory stay under the resume line."
          : " Background processing is allowed by the resource monitor."}
      </p>
      <ol>
        {VOD_STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <label>
        Folder
        <input value={folder} onChange={(event) => setFolder(event.target.value)} />
      </label>
      <label>
        Recordings, one path per line
        <textarea value={files} disabled={processing} onChange={(event) => {
          setFiles(event.target.value);
          setAuthorized(false);
        }} />
      </label>
      <button type="button" className="secondary" disabled={processing || !enabled} onClick={async () => {
        try {
          const path = await pickVideo();
          if (path) { setFiles(path); setAuthorized(false); }
        } catch (error) { setProgress(String(error)); }
      }}>Browse recording</button>
      <label>
        Scanner CLI
        <input value={cli} onChange={(event) => setCli(event.target.value)} />
      </label>
      <label>
        Work folder
        <input value={workDir} onChange={(event) => setWorkDir(event.target.value)} />
      </label>
      <label>
        <input
          type="checkbox"
          checked={authorized}
          onChange={(event) => setAuthorized(event.target.checked)}
        />
        I authorize local analysis of these files
      </label>
      <button type="button" className="secondary" onClick={() => void runAuthorize()}>
        Authorize folder
      </button>
      <button type="button" className="secondary" onClick={() => void runScan()}>
        Scan
      </button>
      <button type="button" className="secondary" onClick={() => {
        desk.cancel();
        if (processing) {
          setProgress("Cancel requested. Waiting for the local analysis process to stop…");
        }
      }}>
        Cancel
      </button>
      <label>Processing audio track (zero-based)
        <input type="number" min="0" step="1" value={audioTrack} onChange={(event) => setAudioTrack(Number(event.target.value))} />
      </label>
      <label>
        Content profile
        <select value={contentProfile} onChange={(event) => setContentProfile(event.target.value)} disabled={processing || mode === "live"}>
          <option value="gaming">gaming</option>
          <option value="podcast">podcast</option>
          <option value="reaction">reaction</option>
          <option value="tutorial">tutorial</option>
          <option value="educational">educational</option>
          <option value="silent_gameplay">silent_gameplay</option>
          <option value="other">other</option>
        </select>
      </label>
      <label data-testid="intelligence-mode">
        Intelligence
        <select
          value={intelligenceMode}
          disabled={processing || mode === "live"}
          onChange={(event) => {
            if (isIntelligenceMode(event.target.value)) setIntelligenceMode(event.target.value);
          }}
        >
          <option value="tippy-local">Tippy Local</option>
          <option value="tippy-ai-enhanced">Tippy AI Enhanced</option>
        </select>
      </label>
      <p className="notice" data-testid="intelligence-mode-note">
        {intelligenceModeLabel(intelligenceMode)}
        {claudeMock
          ? " — mocked Claude editorial only. No API keys in the app. Live Claude requires separate founder authorization."
          : " — offline local intelligence only."}
      </p>
      {claudeMock ? (
        <label data-testid="evidence-share-consent">
          <input
            type="checkbox"
            checked={evidenceShareConsent}
            onChange={(event) => setEvidenceShareConsent(event.target.checked)}
          />
          I allow Tippy to prepare bounded local evidence packages for mocked Claude (nothing is uploaded)
        </label>
      ) : null}
      <button type="button" className="secondary" disabled={processing || listed.length !== 1 || !authorized || !enabled}
        onClick={() => void processRecording()}>Process or resume recording</button>
      <p data-testid="vod-progress">{progress}</p>
      <ul>
        {candidates.map((id) => (
          <li key={id}>
            <label>
              <input
                type="checkbox"
                checked={selected.includes(id)}
                onChange={(event) => {
                  setSelected((current) => (
                    event.target.checked ? [...current, id] : current.filter((item) => item !== id)
                  ));
                }}
              />
              {id}
            </label>
          </li>
        ))}
      </ul>
      <button type="button" className="secondary" onClick={() => void runEdit()}>
        Send selected
      </button>
      <ul>
        {outputs.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <label>
        Replay category
        <input value={category} onChange={(event) => setCategory(event.target.value)} />
      </label>
      <button type="button" className="secondary" onClick={() => void runReplay()}>
        Send checked replay
      </button>
    </section>
  );

  async function runAuthorize(): Promise<void> {
    const result = await desk.authorize(ownerId, folder);
    setProgress(result.ok ? "Folder grant is local. Nothing was uploaded." : result.reason);
  }

  async function runScan(): Promise<void> {
    setProgress("Starting.");
    const first = listed[0] ?? "";
    const result = await desk.scan({
      grantPath: workDir ? `${workDir}/vod-grant.json` : "",
      filePath: first,
      authorized: authorized && listed.includes(first),
      mode,
      activity: activity ?? EMPTY_ACTIVITY,
      resources: { suspendProcessing },
      onLine: (line) => setProgress(line),
    });
    if (!result.ok) {
      setProgress(result.reason);
      return;
    }
    const lines = (result.result?.stdout ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
    setCandidates(lines);
    setProgress(lines.length > 0 ? "Candidates are ready to review." : "Scan finished with no candidates.");
  }

  async function runEdit(): Promise<void> {
    const sampleId = selected[0];
    if (!sampleId) {
      setProgress("not_selected");
      return;
    }
    const file = listed[0] ?? "";
    const grants = authorized && file
      ? [createLocalEditGrant({
        id: `vod:${file}`,
        ownerId,
        source: file,
        timestamp: new Date().toISOString(),
      })]
      : [];
    const result = await desk.edit({
      manifestPath: workDir ? `${workDir}/manifest.json` : "",
      ownerId,
      sampleId,
      selected: true,
      mode,
      activity,
      resources: { suspendProcessing },
      source: file,
      grants,
    });
    if (!result.ok) {
      setProgress(result.reason);
      return;
    }
    setOutputs((result.result?.stdout ?? "").split("\n").filter(Boolean));
    setProgress("Pipeline outputs are local. Nothing was uploaded.");
  }

  function runReplay(): void {
    const grant = replayAuthorized && replayPath
      ? {
        ownerId,
        replayPath,
        savedAt: replaySavedAt,
        consent: "creator_authorized_local_replay" as const,
      }
      : null;
    const planned = planReplayManifest({ grant, editGrants, category, durationSec: 30 });
    setProgress(planned.ok ? "Replay manifest is ready for the local pipeline." : planned.reason);
  }
}

const browserSidecar: SidecarRunner = async (run, signal, onLine) => {
  const { invoke } = await import("@tauri-apps/api/core");
  const id = await invoke<string>("sidecar_start", {
    program: run.argv[0],
    args: run.argv.slice(1),
  });
  const abort = (): void => {
    void invoke("sidecar_cancel", { id }).catch(() => undefined);
  };
  signal.addEventListener("abort", abort);
  if (signal.aborted) abort();
  const progressTimer = setInterval(() => {
    void invoke<string | null>("sidecar_progress", { id }).then((line) => {
      if (line && !signal.aborted) onLine(line);
    }).catch(() => undefined);
  }, 400);
  try {
    const stdout = await invoke<string>("sidecar_wait", { id });
    return { code: 0, stdout };
  } catch (error) {
    // Intentional cancel removes the job from the map, so wait often surfaces
    // sidecar_missing *after* abort. Only call that canceled when we aborted.
    if (signal.aborted) {
      throw new Error("cancelled");
    }
    if (/sidecar_missing/i.test(String(error))) {
      throw new Error("sidecar_missing");
    }
    throw error;
  } finally {
    clearInterval(progressTimer);
    signal.removeEventListener("abort", abort);
  }
};
