export const DEFAULT_EVENT_KEYWORDS = [
  '!clip',
  'clip that',
  'clip it',
  'clip this',
  'highlight',
  'pog',
  'poggers',
  'hype',
  'lets go',
  "let's go",
  'omg',
  'holy',
] as const

const DEFAULT_EMOTE_PATTERN =
  /\b(KEKW|LUL|OMEGALUL|PogChamp|POG|KEK|EZ|Clap|FIRE|Fire|LULW|Jebaited|Kreygasm)\b/g

export interface ChatActivitySample {
  atMs: number
}

export interface ChatSignalInput {
  phrase: string
  emotes?: readonly string[]
  keywords?: readonly string[]
  recentEvents?: readonly ChatActivitySample[]
  nowMs?: number
  busyWindowMs?: number
  busyEventThreshold?: number
  busyEmoteMinimum?: number
}

export type ChatSignalDecision =
  | { accept: true; reason: 'keyword' | 'emote_burst' | 'adaptive_keyword'; matched: string }
  | { accept: false; reason: 'empty' | 'no_match' | 'busy_chat_weak_signal' }

export function normalizeChatText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

export function findEventKeyword(
  phrase: string,
  keywords: readonly string[] = DEFAULT_EVENT_KEYWORDS,
): string | null {
  const normalized = normalizeChatText(phrase)
  if (!normalized) return null
  for (const keyword of keywords) {
    const needle = normalizeChatText(keyword)
    if (!needle) continue
    if (normalized === needle || normalized.includes(needle)) return keyword
  }
  return null
}

export function detectEmotes(phrase: string, listed: readonly string[] = []): string[] {
  const found = new Set<string>()
  for (const emote of listed) {
    const trimmed = emote.trim()
    if (trimmed) found.add(trimmed)
  }
  const matches = phrase.match(DEFAULT_EMOTE_PATTERN) ?? []
  for (const match of matches) found.add(match)
  return [...found]
}

export function isChatInactive(
  recentEvents: readonly ChatActivitySample[],
  nowMs: number,
  busyWindowMs = 15_000,
  busyEventThreshold = 8,
): boolean {
  const recent = recentEvents.filter((event) => nowMs - event.atMs <= busyWindowMs).length
  return recent < busyEventThreshold
}

/**
 * Adaptive chat monitoring for live clipping.
 * Empty or inactive chat never blocks manual/audio/hotkey paths; those stay outside this helper.
 * When chat is busy, weak keyword-less messages need an emote burst.
 */
export function evaluateChatSignal(input: ChatSignalInput): ChatSignalDecision {
  const phrase = input.phrase ?? ''
  const nowMs = input.nowMs ?? Date.now()
  const recentEvents = input.recentEvents ?? []
  const keywords = input.keywords ?? DEFAULT_EVENT_KEYWORDS
  const emotes = detectEmotes(phrase, input.emotes ?? [])
  const keyword = findEventKeyword(phrase, keywords)
  const inactive = isChatInactive(
    recentEvents,
    nowMs,
    input.busyWindowMs,
    input.busyEventThreshold,
  )
  if (!normalizeChatText(phrase) && emotes.length === 0) {
    return { accept: false, reason: 'empty' }
  }
  if (keyword) {
    return {
      accept: true,
      reason: inactive ? 'adaptive_keyword' : 'keyword',
      matched: keyword,
    }
  }
  const emoteMinimum = input.busyEmoteMinimum ?? 3
  if (!inactive && emotes.length >= emoteMinimum) {
    return { accept: true, reason: 'emote_burst', matched: emotes.join(',') }
  }
  if (!inactive) {
    return { accept: false, reason: 'busy_chat_weak_signal' }
  }
  return { accept: false, reason: 'no_match' }
}
