import { useEffect, useMemo, useRef, useState } from "react";

import { onObsChatCapture } from "../api";
import { TippyApp, type AppStatus } from "../obs/app";
import { simulateChatEvent } from "../obs/simulatedChat";
import { createLocalEditGrant, revokeLocalEditGrant } from "../obs/captureContracts";
import { bindGlobalHotkey } from "../obs/globalHotkey";
import {
  clipsAuthorizedForUpload,
  rememberClip,
  setUploadAuthorization,
  type StoredClip,
} from "../obs/inventory";
import { planObsReplayGrant } from "../obs/mediaHandoff";
import {
  initialResourceState,
  rememberResourceLog,
  resourceSampleFrom,
  stepResourceMonitor,
  type HostReading,
  type ResourceDecision,
} from "../obs/resourceMonitor";
import {
  detectCriticalPressure,
  isResourceProfile,
  limitsForProfile,
  preferredStartupProfile,
  resolveEffectiveProfile,
  RESOURCE_PROFILE_LABELS,
  RESOURCE_PROFILES,
  type ResourceProfile,
} from "../obs/resourceProfile";
import { type ObsObservation, type ProcessingMode } from "../obs/scheduler";
import { obsReadiness } from "../obs/readiness";
import { persistObsConnected } from "../lib/obsHomeStatus";
import { VodPanel } from "./VodPanel";

const INVENTORY_KEY = "tippy.obsInventory";
const RESOURCE_LOG_KEY = "tippy.resourceLog";
const RESOURCE_PROFILE_KEY = "tippy.resourceProfile";

interface CaptureViewProps {
  deviceId: string;
  chatEnabled: boolean;
  vodEnabled: boolean;
  vodScannerCli?: string;
  vodWorkDir?: string;
  recordingPath?: string;
}

const idleObservation: ObsObservation = {
  processDetected: false,
  streaming: false,
  recording: false,
  droppedFrames: null,
  laggedFrames: null,
};

export function CaptureView({
  deviceId,
  chatEnabled,
  vodEnabled,
  vodScannerCli = "",
  vodWorkDir = "",
  recordingPath = "",
}: CaptureViewProps) {
  const app = useMemo(
    () => new TippyApp({ deviceId, hostname: "this-pc" }),
    [deviceId],
  );
  const [status, setStatus] = useState<AppStatus>(() => app.status());
  const [password, setPassword] = useState("");
  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState(4455);
  const [consent, setConsent] = useState(false);
  const [localEditChecked, setLocalEditChecked] = useState(false);
  const [hotkeyNote, setHotkeyNote] = useState("Registering the global shortcut.");
  const [resourceProfile, setResourceProfile] = useState<ResourceProfile>(() => loadResourceProfile());
  const [activity, setActivity] = useState<ObsObservation>(idleObservation);
  const effectiveProfile = resolveEffectiveProfile(resourceProfile, activity);
  const profileLimits = limitsForProfile(effectiveProfile);
  const mode: ProcessingMode = profileLimits.processingMode;
  const [resourceNote, setResourceNote] = useState("Processing is suspended until CPU and memory are measured.");
  const [suspendProcessing, setSuspendProcessing] = useState(true);
  const [criticalPressure, setCriticalPressure] = useState(false);
  const resourceState = useRef(initialResourceState());
  const connected = useRef(false);
  connected.current = status.connected;
  const [inputName, setInputName] = useState("");
  const [latencyMs, setLatencyMs] = useState(2500);
  const [keywordText, setKeywordText] = useState("!clip, clip that, clip it, highlight, pog, hype");
  const [tiktokRunning, setTiktokRunning] = useState(false);
  const [inventory, setInventory] = useState<StoredClip[]>(() => loadInventory());
  const report = obsReadiness(status, {
    streaming: activity.streaming,
    recording: activity.recording,
    tiktokLiveStudioRunning: tiktokRunning,
  });

  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = app.status();
      setStatus(next);
      persistObsConnected(Boolean(next.connected));
      setInventory((current) => {
        const merged = mergeInventory(current, next.candidates);
        if (merged !== current) saveInventory([...merged]);
        return [...merged];
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [app]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void sampleResources(
        app,
        connected.current,
        resourceState,
        resourceProfile,
        setActivity,
        setResourceNote,
        setSuspendProcessing,
        setCriticalPressure,
      );
    }, 5000);
    return () => window.clearInterval(timer);
  }, [app, resourceProfile]);

  useEffect(() => {
    localStorage.setItem(RESOURCE_PROFILE_KEY, resourceProfile);
  }, [resourceProfile]);

  useEffect(() => {
    let unbind: (() => Promise<void>) | undefined;
    let active = true;
    void bindGlobalHotkey(status.hotkey, () => {
      void app.saveMoment("hotkey").then(() => setStatus(app.status()));
    })
      .then((binding) => {
        if (!active) {
          void binding.unbind();
          return;
        }
        unbind = binding.unbind;
        setHotkeyNote(`Global shortcut ${binding.accelerator} is registered with the operating system.`);
      })
      .catch(() => {
        if (active) {
          setHotkeyNote("Global shortcut is not registered in this session. Capture still works from Save moment.");
        }
      });
    return () => {
      active = false;
      void unbind?.();
    };
  }, [app, status.hotkey]);

  useEffect(() => {
    if (!chatEnabled) return undefined;
    let unlisten: (() => void) | undefined;
    void onObsChatCapture((signal) => {
      const result = app.ingestChat(
        {
          idempotencyKey: signal.idempotencyKey ?? "",
          phrase: signal.phrase ?? "",
        },
        true,
      );
      if (!result.accepted) setStatus(app.status());
    }).then((stop) => {
      unlisten = stop;
    });
    return () => {
      unlisten?.();
    };
  }, [app, chatEnabled]);

  async function save(trigger: "manual" | "hotkey") {
    const result = await app.saveMoment(trigger);
    const next = app.status();
    setStatus(next);
    if (result.ok && !result.duplicate) {
      setInventory((current) => {
        const stored = rememberClip(current, {
          localPath: result.candidate.localPath,
          fileSizeBytes: result.candidate.fileSizeBytes,
          trigger: result.candidate.trigger,
          idempotencyKey: result.candidate.idempotencyKey,
          triggerTimestamp: result.candidate.triggerTimestamp,
          uploadAuthorized: false,
          editGrant: localEditChecked
            ? createLocalEditGrant({
              id: result.candidate.idempotencyKey,
              ownerId: deviceId,
              source: result.candidate.localPath,
              timestamp: new Date(result.candidate.triggerTimestamp).toISOString(),
            })
            : null,
        });
        if (stored !== current) saveInventory([...stored]);
        return [...stored];
      });
    }
  }

  return (
    <section className="capture-board" data-testid="capture-board">
      <header className="page-head">
        <p className="section-label">OBS replay</p>
        <p className="eyebrow">Live</p>
        <h1>StreamReady</h1>
        <p className="lede">
          Replays stay on this PC. Twitch clips are not downloaded. Nothing is
          uploaded or transcribed from here.
        </p>
      </header>
      <section className="panel" data-testid="obs-readiness">
        <h2>Pre-stream check</h2>
        <p data-testid="streamready-ready">
          {report.streamReady.readyForClipping
            ? "StreamReady-aligned clipping checks passed."
            : "StreamReady-aligned clipping checks are not ready."}
        </p>
        <ul>
          {report.items.map((item) => (
            <li key={item.id}>
              {item.ok ? "Ready" : "Not ready"} · {item.label}. {item.detail}
            </li>
          ))}
        </ul>
        <h3>StreamReady findings</h3>
        <ul data-testid="streamready-findings">
          {report.streamReady.findings.map((finding) => (
            <li key={finding.id}>
              {finding.status} · {finding.summary} {finding.detail}
            </li>
          ))}
        </ul>
        <label>
          <input
            type="checkbox"
            checked={tiktokRunning}
            onChange={(event) => setTiktokRunning(event.target.checked)}
          />
          TikTok Live Studio is also running on this PC
        </label>
      </section>
      <section className="panel">
        <h2>OBS WebSocket</h2>
        <label>
          Host
          <input value={host} onChange={(event) => setHost(event.target.value)} />
        </label>
        <label>
          Port
          <input
            type="number"
            value={port}
            onChange={(event) => setPort(Number(event.target.value))}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="off"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            void app.connect({ host, port, password }).then(() => setStatus(app.status()));
          }}
        >
          Connect
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            void app.disconnect().then(() => setStatus(app.status()));
          }}
        >
          Disconnect
        </button>
        <p data-testid="capture-status">{status.lastMessage}</p>
      </section>
      <section className="panel">
        <h2>Save moment</h2>
        <p>{hotkeyNote}</p>
        <p data-testid="empty-chat-support">
          Empty or inactive chat is supported. Manual, hotkey, and calibrated audio still capture without chat activity.
        </p>
        <label>
          Chat/OBS latency compensation (ms)
          <input
            type="number"
            min={0}
            max={15000}
            value={latencyMs}
            onChange={(event) => {
              const next = Number(event.target.value)
              setLatencyMs(next)
              app.setLatencyMs(next)
              setStatus(app.status())
            }}
          />
        </label>
        <label>
          Event keywords
          <input
            value={keywordText}
            onChange={(event) => {
              const next = event.target.value
              setKeywordText(next)
              app.setEventKeywords(next.split(","))
              setStatus(app.status())
            }}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={localEditChecked}
            onChange={(event) => setLocalEditChecked(event.target.checked)}
          />
          I authorize local editing of this save
        </label>
        <button type="button" onClick={() => void save("manual")}>
          Save moment
        </button>
        <p>{status.guidance}</p>
        <label>
          <input
            type="checkbox"
            checked={consent}
            onChange={(event) => setConsent(event.target.checked)}
          />
          I want Tippy to start the OBS replay buffer. This does not change stream or recording settings.
        </label>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            void app.startReplayBuffer(consent).then(() => setStatus(app.status()));
          }}
        >
          Start replay buffer
        </button>
      </section>
      <section className="panel">
        <h2>Audio spike</h2>
        <p>{status.audioCopy}</p>
        <label>
          OBS input name
          <input
            value={inputName}
            placeholder="Mic/Aux"
            onChange={(event) => setInputName(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            void app.calibrateLive(3000).then(() => setStatus(app.status()));
          }}
        >
          Calibrate 3 seconds
        </button>
        <label>
          <input
            type="checkbox"
            checked={status.audioEnabled}
            onChange={(event) => {
              const result = app.setAudio({
                enabled: event.target.checked,
                inputName,
              });
              setStatus(app.status());
              if (!result.ok) setStatus(app.status());
            }}
          />
          Turn on the audio spike
        </label>
      </section>
      <section className="panel">
        <h2>On this PC</h2>
        <p>
          {chatEnabled
            ? "Chat replay is on. Adaptive keyword and emote monitoring accepts local Tippy bot posts on 127.0.0.1:4736. Twitch chat is not read here."
            : "Chat replay is off. Turn on desktopChatReplay in flags.json before the Tippy bot may ask this PC to save."}
        </p>
        <p data-testid="chat-activity">
          Chat is {status.chatInactive ? "inactive or empty" : "busy"}. Latency compensation {status.latencyMs} ms.
        </p>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const signal = simulateChatEvent();
            const result = app.ingestChat(signal, chatEnabled);
            setStatus(app.status());
            if (!result.accepted) setStatus(app.status());
          }}
        >
          Simulate chat event
        </button>
        <h3>Automatic clip queue</h3>
        <ul data-testid="clip-queue">
          {status.clipQueue.map((item) => (
            <li key={item.idempotencyKey}>
              {item.trigger} · queued · {item.localPath}
            </li>
          ))}
        </ul>
        <ul data-testid="capture-inventory">
          {inventory.map((item) => (
            <li key={item.idempotencyKey}>
              {item.trigger} · {item.fileSizeBytes} bytes · {item.localPath}
              <label>
                <input
                  type="checkbox"
                  checked={item.uploadAuthorized}
                  onChange={(event) => {
                    const next = setUploadAuthorization(
                      inventory,
                      item.idempotencyKey,
                      event.target.checked,
                    );
                    setInventory(next);
                    saveInventory(next);
                  }}
                />
                I authorize uploading this replay later
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(item.editGrant && item.editGrant.revokedAt === null)}
                  onChange={(event) => {
                    const next = inventory.map((entry) => {
                      if (entry.idempotencyKey !== item.idempotencyKey) return entry;
                      if (!event.target.checked) {
                        return entry.editGrant
                          ? { ...entry, editGrant: revokeLocalEditGrant(entry.editGrant, new Date().toISOString()) }
                          : entry;
                      }
                      return {
                        ...entry,
                        editGrant: createLocalEditGrant({
                          id: entry.idempotencyKey,
                          ownerId: deviceId,
                          source: entry.localPath,
                          timestamp: new Date(entry.triggerTimestamp).toISOString(),
                        }),
                      };
                    });
                    setInventory(next);
                    saveInventory(next);
                  }}
                />
                I authorize local editing of this replay
              </label>
            </li>
          ))}
        </ul>
        <p>
          {clipsAuthorizedForUpload(inventory).length} selected for a later upload.
          This build does not send them.
        </p>
        <ul>
          {inventory
            .map((item) => planObsReplayGrant(item, deviceId))
            .filter((grant) => grant !== null)
            .map((grant) => (
              <li key={grant.replayPath}>
                {grant.consent} · {grant.replayPath}
              </li>
            ))}
        </ul>
      </section>
      <section className="panel" data-testid="processing-mode">
        <h2>Tippy Guard</h2>
        <label>
          Resource profile
          <select
            value={resourceProfile}
            onChange={(event) => {
              if (isResourceProfile(event.target.value)) setResourceProfile(event.target.value);
            }}
          >
            {RESOURCE_PROFILES.map((profile) => (
              <option key={profile} value={profile}>
                {RESOURCE_PROFILE_LABELS[profile]}
              </option>
            ))}
          </select>
        </label>
        <p className="lede">
          Effective now: {RESOURCE_PROFILE_LABELS[effectiveProfile]}
          {resourceProfile === "automatic" ? " (Automatic)" : ""}. Emergency protection stays on; OBS always takes priority. Full Tippy Guard diagnostics live in Settings.
        </p>
        <button
          type="button"
          className="secondary"
          data-testid="check-system-resources"
          onClick={() => {
            void sampleResources(
              app,
              status.connected,
              resourceState,
              resourceProfile,
              setActivity,
              setResourceNote,
              setSuspendProcessing,
              setCriticalPressure,
            );
          }}
        >
          Check system resources
        </button>
        <p>{resourceNote}</p>
        {criticalPressure ? (
          <p className="notice" data-testid="critical-pressure-hint" role="alert">
            Critical resource pressure detected. Intensive work stays paused until CPU, memory, and GPU headroom recover through the safety cooldown. Resume only after Processing can run.
          </p>
        ) : null}
        {suspendProcessing ? (
          <p className="notice" data-testid="resource-recovery-hint">
            Analysis will not start while suspended. Free CPU/memory, keep a safe profile, then click Check system resources until it says Processing can run, and press Process or Resume again. New intensive jobs stay blocked until then.
          </p>
        ) : null}
      </section>
      <VodPanel
        enabled={vodEnabled}
        defaultScannerCli={vodScannerCli}
        defaultWorkDir={vodWorkDir}
        recordingPath={recordingPath}
        ownerId={deviceId}
        mode={mode}
        activity={activity}
        suspendProcessing={suspendProcessing}
        replayPath={inventory.find((item) => item.editGrant && item.editGrant.revokedAt === null)?.localPath ?? ""}
        replayAuthorized={inventory.some((item) => item.editGrant && item.editGrant.revokedAt === null)}
        replaySavedAt={new Date(inventory.find((item) => item.editGrant && item.editGrant.revokedAt === null)?.triggerTimestamp ?? 0).toISOString()}
        editGrants={inventory.flatMap((item) => (item.editGrant ? [item.editGrant] : []))}
      />
    </section>
  );
}

const EMPTY_HOST: HostReading = {
  cpuPercent: null,
  memoryPercent: null,
  gpuUtilPercent: null,
  vramTotalMb: null,
  vramUsedMb: null,
  encoderUtilPercent: null,
};

async function sampleResources(
  app: TippyApp,
  isConnected: boolean,
  resourceState: { current: ReturnType<typeof initialResourceState> },
  requestedProfile: ResourceProfile,
  setActivity: (value: ObsObservation) => void,
  setResourceNote: (value: string) => void,
  setSuspendProcessing: (value: boolean) => void,
  setCriticalPressure: (value: boolean) => void,
): Promise<void> {
  const host = await readHost();
  const obs = isConnected ? await app.resourceSample().catch(() => null) : null;
  const activity: ObsObservation = obs
    ? {
        processDetected: true,
        streaming: obs.streaming,
        recording: obs.recording,
        droppedFrames: obs.encodingLagFrames,
        laggedFrames: obs.renderLagFrames,
        networkDroppedFrames: obs.networkDroppedFrames,
      }
    : {
        processDetected: false,
        streaming: false,
        recording: false,
        droppedFrames: null,
        laggedFrames: null,
      };
  if (obs) setActivity(activity);
  const sample = resourceSampleFrom(Date.now(), host, obs);
  const effective = resolveEffectiveProfile(requestedProfile, activity);
  const limits = limitsForProfile(effective);
  const criticalReasons = detectCriticalPressure(sample);
  const stepped = stepResourceMonitor(resourceState.current, sample, {
    suspendAt: limits.suspendAt,
    resumeAt: limits.resumeAt,
    criticalReasons,
  });
  resourceState.current = stepped.state;
  setSuspendProcessing(stepped.decision.suspendProcessing);
  setCriticalPressure(stepped.decision.criticalPressure);
  setResourceNote(resourceNoteFor(stepped.decision, effective));
  rememberLocalResourceLog(stepped.logLine);
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("log_resource_decision", { line: JSON.stringify({...stepped.decision, source:"capture-policy", cpuPercent:sample.cpuPercent, workerAction:"unconfirmed"}) });
  } catch {
    // The browser store still has the line when the desktop log command is unavailable.
  }
}

function resourceNoteFor(decision: ResourceDecision, profile: ResourceProfile): string {
  const network = decision.networkCondition === "network_drops"
    ? " Network drops are logged and do not suspend processing."
    : "";
  const profileLabel = RESOURCE_PROFILE_LABELS[profile];
  if (!decision.suspendProcessing) {
    return `Processing can run (${profileLabel}). Policy ${decision.policy}.${network}`;
  }
  const reasons = decision.reasons.length ? decision.reasons.join(", ") : "waiting for a stable sample";
  const critical = decision.criticalPressure ? " Critical pressure holds resume until the cooldown clears." : "";
  return `Processing is suspended (${reasons}) under ${profileLabel}.${critical} Click Check system resources after the machine settles. Policy ${decision.policy}.${network}`;
}

function loadResourceProfile(): ResourceProfile {
  try {
    const stored = localStorage.getItem(RESOURCE_PROFILE_KEY);
    if (stored && isResourceProfile(stored)) return stored;
  } catch {
    // Ignore storage failures and use the startup default.
  }
  return preferredStartupProfile();
}

async function readHost(): Promise<HostReading> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<HostReading>("host_resources");
  } catch {
    return EMPTY_HOST;
  }
}

function rememberLocalResourceLog(line: string): void {
  try {
    const existing = window.localStorage.getItem(RESOURCE_LOG_KEY) ?? "";
    window.localStorage.setItem(RESOURCE_LOG_KEY, rememberResourceLog(existing, line));
  } catch {
    // The decision is still shown on the page when storage is unavailable.
  }
}

function mergeInventory(
  current: readonly StoredClip[],
  candidates: AppStatus["candidates"],
): readonly StoredClip[] {
  let items: readonly StoredClip[] = current;
  for (const candidate of candidates) {
    items = rememberClip(items, {
      localPath: candidate.localPath,
      fileSizeBytes: candidate.fileSizeBytes,
      trigger: candidate.trigger,
      idempotencyKey: candidate.idempotencyKey,
      triggerTimestamp: candidate.triggerTimestamp,
      uploadAuthorized: false,
    });
  }
  return items;
}

function loadInventory(): StoredClip[] {
  try {
    const raw = window.localStorage.getItem(INVENTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredClip[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveInventory(items: StoredClip[]): void {
  try {
    window.localStorage.setItem(INVENTORY_KEY, JSON.stringify(items));
  } catch {
    // The files remain on disk if the browser store is unavailable.
  }
}
