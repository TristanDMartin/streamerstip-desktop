import assert from 'node:assert/strict'
import { test } from 'vitest'
import { clipQueuePaths, enqueueClip } from './clipQueue'

test('automatic clip queue deduplicates by idempotency key', () => {
  const first = enqueueClip([], {
    localPath: 'E:/replays/a.mkv',
    fileSizeBytes: 12,
    trigger: 'chat',
    idempotencyKey: 'obs_replay:pc:a:12:1',
    triggerTimestamp: 100,
    clipStartTimestamp: 70,
    clipEndTimestamp: 100,
  })
  const second = enqueueClip(first, {
    localPath: 'E:/replays/a.mkv',
    fileSizeBytes: 12,
    trigger: 'chat',
    idempotencyKey: 'obs_replay:pc:a:12:1',
    triggerTimestamp: 100,
    clipStartTimestamp: 70,
    clipEndTimestamp: 100,
  })
  const third = enqueueClip(second, {
    localPath: 'E:/replays/b.mkv',
    fileSizeBytes: 20,
    trigger: 'audio',
    idempotencyKey: 'obs_replay:pc:b:20:2',
    triggerTimestamp: 200,
    clipStartTimestamp: 170,
    clipEndTimestamp: 200,
  })
  assert.equal(first.length, 1)
  assert.equal(second.length, 1)
  assert.equal(third.length, 2)
  assert.deepEqual(clipQueuePaths(third), ['E:/replays/b.mkv', 'E:/replays/a.mkv'])
})
