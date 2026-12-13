import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { decideHighlight, listLibrary } from "../api";
import { ClipRangeVideo } from "../components/ClipRangeVideo";
import {
  formatClipDurationLabel,
  isHeavyLibraryPreviewSource,
  resolveClipPlayback,
} from "../lib/clipPlayback";
import {
  highlightClassification,
  isBoilerplateEditorialExplanation,
  shouldShowWhyWorthClipping,
} from "../lib/highlightClassification";
import { applyCanonicalMediaContract } from "../lib/highlightDedupe";
import type { LibraryCatalog, LibraryItem } from "../types";

type Decision = "approved" | "rejected";
type Queue = "pending" | Decision;

export function ApprovalsView({ onOpenHighlight }: {
  onOpenHighlight: (itemId: string, version: string | null) => Promise<void>;
}) {
  const [catalog, setCatalog] = useState<LibraryCatalog>();
  const [queue, setQueue] = useState<Queue>("pending");
  const [last, setLast] = useState<string>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  useEffect(() => {
    let active = true;
    listLibrary().then(
      result => { if (active) setCatalog(result); },
      error => { if (active) setMessage(String(error)); },
    );
    return () => { active = false; };
  }, []);

  const items = applyCanonicalMediaContract((catalog?.items ?? []).filter(item =>
    item.encounter && !item.trashedAt && !item.missing &&
    (queue === "pending"
      ? !item.encounterDecision && item.encounter.outcome !== "false-positive"
      : item.encounterDecision?.decision === queue)));
  const [selectedId, setSelectedId] = useState("");
  const item = items.find(candidate => candidate.id === selectedId) ?? items[0];

  async function perform(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage("");
    try { await action(); }
    catch (error) { setMessage(String(error)); }
    finally { running.current = false; setBusy(false); }
  }

  function save(itemId: string, decision: Decision | null, version: string | null = null) {
    return perform(async () => {
      setCatalog(await decideHighlight(itemId, decision, version));
      setLast(decision ? itemId : undefined);
      setMessage(decision === "approved" ? "Approved and saved to your library."
        : decision === "rejected" ? "Rejection saved." : "Moved back to the review queue.");
      if (!decision) {
        setQueue("pending");
        setSelectedId(itemId);
      }
    });
  }

  return (
    <section className="panel approval-workspace" data-testid="approvals-view">
      <p className="eyebrow">Review</p>
      <h1>Approvals</h1>
      <p className="lede">Approve Tippy suggestions before they become planner drafts or edits.</p>
      <div className="editor-tools">
        <label>Queue <select value={queue} disabled={busy} onChange={event => setQueue(event.target.value as Queue)}>
          <option value="pending">Ready for review</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select></label>
        {last && <button type="button" className="ghost" disabled={busy} onClick={() => void save(last, null)}>Undo last decision</button>}
      </div>
      {message && <p role="status">{message}</p>}
      {!catalog && !message && <p>Loading highlights…</p>}
      {catalog && !item && <p>{queue === "pending" ? "No highlights ready for review." : "No clips in this queue."}</p>}
      {item && <>
        <div className="editor-tools">
          <button type="button" className="ghost" disabled={busy || items[0] === item}
            onClick={() => setSelectedId(items[items.indexOf(item) - 1].id)}>Previous</button>
          <span>{items.indexOf(item) + 1} of {items.length}</span>
          <button type="button" className="ghost" disabled={busy || items.at(-1) === item}
            onClick={() => setSelectedId(items[items.indexOf(item) + 1].id)}>Next</button>
        </div>
        <ApprovalCard key={item.id} item={item} busy={busy}
          onDecision={(decision, version) => void save(item.id, decision, version)}
          onEdit={version => void perform(() => onOpenHighlight(item.id, version))} />
      </>}
    </section>
  );
}

function ApprovalCard({ item, busy, onDecision, onEdit }: {
  item: LibraryItem;
  busy: boolean;
  onDecision: (decision: Decision | null, version: string | null) => void;
  onEdit: (version: string | null) => void;
}) {
  const encounter = item.encounter!;
  const saved = item.encounterDecision;
  const versions = encounter.editorial?.versions ?? [];
  const [selection, setSelection] = useState(saved?.version ?? versions.find(version => version.id === "social")?.id ?? "");
  const version = versions.find(candidate => candidate.id === selection);
  const playback = resolveClipPlayback(item, {
    versionId: saved ? saved.version : selection || null,
    useApprovedRange: Boolean(saved),
  });
  const range = playback.range;
  const versionId = saved ? saved.version : version?.id ?? null;
  const pointer = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const decide = (decision: Decision) => { if (!busy && !saved) onDecision(decision, versionId); };
  const heavySource = isHeavyLibraryPreviewSource(item);
  const source = heavySource ? "" : convertFileSrc(item.sourcePath);
  return (
    <article className="approval-card">
      <h3>{item.title}</h3>
      {heavySource ? (
        <div className="library-preview" data-testid="approval-heavy-offline">
          {item.thumbnailPath ? (
            <img src={convertFileSrc(item.thumbnailPath)} alt="" />
          ) : null}
          <p className="empty">
            Large recording kept offline until a Guard-admitted playback copy exists.
          </p>
        </div>
      ) : (
      <ClipRangeVideo
        key={range.startSec + ":" + range.endSec}
        className="library-preview"
        sourcePath={item.sourcePath}
        src={source}
        range={range}
        poster={item.thumbnailPath ? convertFileSrc(item.thumbnailPath) : undefined}
        muted={false}
        aria-label="Proposed clip"
      />
      )}
      <div className="editor-tools">
        {!saved && versions.length > 0 && <label>Clip version <select value={version?.id ?? ""} disabled={busy}
          onChange={event => setSelection(event.target.value)}>
          <option value="">Current range</option>
          {versions.map(entry => <option key={entry.id} value={entry.id}>{entry.label} ({(entry.endSec - entry.startSec).toFixed(1)}s)</option>)}
        </select></label>}
        {saved && <span>{version?.label ?? "Saved range"}</span>}
        <span data-testid="approval-clip-duration">{formatClipDurationLabel(playback.durationSec)}</span>
      </div>
      <h4>Why Tippy selected this</h4>
      <p data-testid="approval-classification">
        <strong>{highlightClassification(encounter)}</strong>
      </p>
      <p>{encounter.reason}</p>
      {shouldShowWhyWorthClipping(encounter) ? <p>{encounter.whyWorthClipping}</p> : null}
      {encounter.editorial?.explanation
        && encounter.editorial.explanation !== encounter.reason
        && !isBoilerplateEditorialExplanation(encounter.editorial.explanation) ? (
        <p>{encounter.editorial.explanation}</p>
      ) : null}
      {highlightClassification(encounter) === "Historical Highlight" ? (
        <p>Historical recommendation from an earlier editorial policy.</p>
      ) : null}
      {!saved && <div className="approval-swipe" tabIndex={0} aria-label="Swipe or use arrow keys to decide"
        onKeyDown={event => {
          if (event.repeat || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
          event.preventDefault();
          decide(event.key === "ArrowLeft" ? "rejected" : "approved");
        }}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0 || busy) return;
          pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerCancel={() => { pointer.current = undefined; }}
        onLostPointerCapture={() => { pointer.current = undefined; }}
        onPointerUp={event => {
          const start = pointer.current;
          if (!start || start.id !== event.pointerId) return;
          pointer.current = undefined;
          const x = event.clientX - start.x;
          if (Math.abs(x) < 72 || Math.abs(x) < Math.abs(event.clientY - start.y) * 1.5) return;
          decide(x < 0 ? "rejected" : "approved");
        }}>Swipe or press ← to reject · → to approve</div>}
      <div className="editor-tools">
        {saved ? <button type="button" disabled={busy} onClick={() => onDecision(null, null)}>Return to review</button>
          : <button type="button" className="secondary" disabled={busy} onClick={() => decide("rejected")}>Reject</button>}
        <button type="button" className="ghost" disabled={busy} onClick={() => onEdit(versionId)}>Edit</button>
        {!saved && <button type="button" disabled={busy} onClick={() => decide("approved")}>Approve</button>}
      </div>
    </article>
  );
}

