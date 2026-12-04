import { useEffect, useMemo, useState } from "react";
import { listLibrary } from "../api";
import {
  PLANNER_STORAGE_KEY,
  draftsFromLibrary,
  failMockSync,
  mergePlannerDrafts,
  queueMockSync,
  readStoredDrafts,
  recoverMockSync,
  type PlannerDraft,
} from "../lib/plannerDrafts";
import type { LibraryCatalog } from "../types";

export function PlannerView() {
  const [catalog, setCatalog] = useState<LibraryCatalog>();
  const [drafts, setDrafts] = useState<PlannerDraft[]>(() => readStoredDrafts(localStorage.getItem(PLANNER_STORAGE_KEY)));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    listLibrary().then(
      (result) => {
        if (!active) return;
        setCatalog(result);
        const fromLibrary = draftsFromLibrary(result.items);
        setDrafts((previous) => {
          const next = mergePlannerDrafts(previous, fromLibrary);
          localStorage.setItem(PLANNER_STORAGE_KEY, JSON.stringify(next));
          return next;
        });
      },
      (error) => {
        if (active) setMessage(String(error));
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const approvedCount = useMemo(
    () => (catalog?.items ?? []).filter((item) => item.encounterDecision?.decision === "approved").length,
    [catalog],
  );

  function persist(next: PlannerDraft[], note: string) {
    setDrafts(next);
    localStorage.setItem(PLANNER_STORAGE_KEY, JSON.stringify(next));
    setMessage(note);
  }

  return (
    <section className="workspace" data-testid="planner-view">
      <div className="panel">
        <p className="eyebrow">StreamersTip Planner</p>
        <h1>Content planner</h1>
        <p className="lede">
          Approved Tippy clips become local planner ideas. Captions and titles stay with the draft.
          Approval never publishes.
        </p>
        <div className="editor-tools">
          <span className="notice" data-testid="planner-approved-count">{approvedCount} approved clips</span>
          <span className="notice" data-testid="planner-draft-count">{drafts.length} planner drafts</span>
          <button
            type="button"
            className="secondary"
            disabled={busy || drafts.length === 0}
            data-testid="planner-queue-sync"
            onClick={() => {
              setBusy(true);
              persist(queueMockSync(drafts), "Queued mocked planner sync. No upload occurred.");
              setBusy(false);
            }}
          >
            Queue mock sync
          </button>
          <button
            type="button"
            className="ghost"
            disabled={busy || drafts.length === 0}
            data-testid="planner-fail-sync"
            onClick={() => {
              setBusy(true);
              persist(failMockSync(drafts), "Mock sync failed. Local drafts preserved.");
              setBusy(false);
            }}
          >
            Simulate sync failure
          </button>
          <button
            type="button"
            className="ghost"
            disabled={busy || drafts.length === 0}
            data-testid="planner-recover-sync"
            onClick={() => {
              setBusy(true);
              persist(recoverMockSync(drafts), "Mock sync recovered. Publishing still blocked.");
              setBusy(false);
            }}
          >
            Recover mock sync
          </button>
        </div>
        {message ? <p role="status" data-testid="planner-status">{message}</p> : null}
        {drafts.length === 0 ? (
          <p className="notice" data-testid="planner-empty">
            Approve highlights in Review to create planner drafts. Nothing is published automatically.
          </p>
        ) : (
          <ul className="library-grid" data-testid="planner-draft-list">
            {drafts.map((draft) => (
              <li key={draft.draftId} className="library-card" data-testid={`planner-draft-${draft.draftId}`}>
                <strong>{draft.title}</strong>
                <p className="notice">{draft.caption || "No caption yet"}</p>
                <p className="notice">
                  {draft.durationSec.toFixed(1)}s · {draft.orientation} · {draft.category}
                </p>
                <p className="notice">Status: {draft.status} · Publishing: {draft.publishing}</p>
                <p className="notice" data-testid="planner-sync-note">{draft.syncNote}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
