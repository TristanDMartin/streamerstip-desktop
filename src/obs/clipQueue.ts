import type { SaveTrigger } from './contract'

export interface QueuedClip {
  localPath: string
  fileSizeBytes: number
  trigger: SaveTrigger
  idempotencyKey: string
  triggerTimestamp: number
  clipStartTimestamp: number
  clipEndTimestamp: number
  queuedAt: number
}

/**
 * Automatic in-session clip queue for live captures.
 * Deduplicates by file idempotency key so chat/audio/manual retries do not enqueue twice.
 */
export function enqueueClip(
  queue: readonly QueuedClip[],
  next: Omit<QueuedClip, 'queuedAt'> & { queuedAt?: number },
): readonly QueuedClip[] {
  if (queue.some((item) => item.idempotencyKey === next.idempotencyKey)) return queue
  const queued: QueuedClip = {
    localPath: next.localPath,
    fileSizeBytes: next.fileSizeBytes,
    trigger: next.trigger,
    idempotencyKey: next.idempotencyKey,
    triggerTimestamp: next.triggerTimestamp,
    clipStartTimestamp: next.clipStartTimestamp,
    clipEndTimestamp: next.clipEndTimestamp,
    queuedAt: next.queuedAt ?? next.triggerTimestamp,
  }
  return [queued, ...queue]
}

export function clipQueuePaths(queue: readonly QueuedClip[]): string[] {
  return queue.map((item) => item.localPath)
}
