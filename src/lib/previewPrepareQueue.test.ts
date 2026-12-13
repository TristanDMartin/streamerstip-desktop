import { describe, expect, it } from "vitest";
import {
  createPreviewPrepareQueue,
  enqueuePreviewPrepare,
  finishPreviewPrepare,
  isPrepareTargetObsolete,
} from "./previewPrepareQueue";
import { nextPreviewRequestToken } from "./previewWindow";

describe("previewPrepareQueue", () => {
  it("queues latest seek while in flight (latest wins)", () => {
    let queue = createPreviewPrepareQueue();
    const first = nextPreviewRequestToken(0, 0, 300_476);
    queue = enqueuePreviewPrepare(queue, first);
    expect(queue.inFlight).toBe(true);
    const second = nextPreviewRequestToken(first.generation, 180_000, 300_476);
    queue = enqueuePreviewPrepare(queue, second);
    expect(queue.queuedSourceMs).toBe(180_000);
    expect(queue.active?.generation).toBe(second.generation);
    const finished = finishPreviewPrepare(queue, first.generation);
    expect(finished.nextSourceMs).toBe(180_000);
  });

  it("marks obsolete candidates against active token", () => {
    const active = nextPreviewRequestToken(0, 180_000, 300_476);
    expect(isPrepareTargetObsolete(active, 30_000, 300_476)).toBe(true);
    expect(isPrepareTargetObsolete(active, 185_000, 300_476)).toBe(false);
  });
});
