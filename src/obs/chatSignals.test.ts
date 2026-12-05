import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  detectEmotes,
  evaluateChatSignal,
  findEventKeyword,
  isChatInactive,
} from './chatSignals'

test('event keywords match common clip phrases', () => {
  assert.equal(findEventKeyword('please !clip that'), '!clip')
  assert.equal(findEventKeyword('CLIP THAT now'), 'clip that')
  assert.equal(findEventKeyword('nice play'), null)
})

test('emote detection finds listed and patterned emotes', () => {
  assert.deepEqual(detectEmotes('that was KEKW POG', ['Fire']), ['Fire', 'KEKW', 'POG'])
})

test('empty chat messages are ignored without blocking other triggers', () => {
  const decision = evaluateChatSignal({ phrase: '   ', nowMs: 1000 })
  assert.equal(decision.accept, false)
  if (!decision.accept) assert.equal(decision.reason, 'empty')
})

test('inactive chat still accepts a keyword', () => {
  const decision = evaluateChatSignal({
    phrase: '!clip',
    recentEvents: [{ atMs: 100 }],
    nowMs: 20_000,
  })
  assert.equal(decision.accept, true)
  if (decision.accept) assert.equal(decision.reason, 'adaptive_keyword')
})

test('busy chat needs an emote burst when there is no keyword', () => {
  const recent = Array.from({ length: 10 }, (_, index) => ({ atMs: 1000 + index }))
  const weak = evaluateChatSignal({ phrase: 'lol nice', recentEvents: recent, nowMs: 1010 })
  assert.equal(weak.accept, false)
  if (!weak.accept) assert.equal(weak.reason, 'busy_chat_weak_signal')
  const burst = evaluateChatSignal({
    phrase: 'KEKW LUL OMEGALUL',
    recentEvents: recent,
    nowMs: 1010,
  })
  assert.equal(burst.accept, true)
  if (burst.accept) assert.equal(burst.reason, 'emote_burst')
})

test('chat inactivity uses the busy window', () => {
  assert.equal(isChatInactive([{ atMs: 1 }], 20_000), true)
  const busy = Array.from({ length: 8 }, (_, index) => ({ atMs: 1000 + index }))
  assert.equal(isChatInactive(busy, 1010), false)
})
