import type { TranscriptSegment } from "../types";

export const ASS_ACTIVE_OPEN = "{\\c&H0000FFFF&}";
export const ASS_ACTIVE_CLOSE = "{\\c}";
export const MAX_WORDS_PER_CUE = 4;
export const MAX_CUE_SEC = 2;
export const MAX_LINES = 2;
export const MAX_CHARS_PER_LINE = 18;

export type CaptionStyle = "dynamic" | "classic";

export interface PreviewWord {
  word: string;
  startSec: number;
  endSec: number;
}

export interface CaptionFrame {
  style: CaptionStyle;
  timeSec: number;
  phrase: string;
  activeIndex: number;
  activeWord: string | null;
  text: string;
}

export interface CaptionPreviewToken {
  text: string;
  active: boolean;
}

export function clipWordTimes(words: PreviewWord[], clipDurationSec: number): PreviewWord[] {
  const seen = new Set<string>();
  const clipped: PreviewWord[] = [];
  for (const word of words) {
    const startSec = Math.max(0, word.startSec);
    const endSec = Math.min(clipDurationSec, word.endSec);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) continue;
    if (startSec >= clipDurationSec || endSec <= 0) continue;
    const key = `${word.word}\t${startSec.toFixed(3)}\t${endSec.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clipped.push({ ...word, startSec, endSec });
  }
  return clipped;
}

export function clipRelativeWordsFromTranscript(input: {
  segments: TranscriptSegment[];
  sourceInMs: number;
  sourceOutMs: number;
}): PreviewWord[] {
  const durationSec = Math.max(0, (input.sourceOutMs - input.sourceInMs) / 1000);
  const words: PreviewWord[] = [];
  for (const segment of input.segments) {
    for (const word of segment.words ?? []) {
      const label = word.text.trim();
      if (!label || word.endMs <= word.startMs) continue;
      words.push({
        word: label,
        startSec: (word.startMs - input.sourceInMs) / 1000,
        endSec: (word.endMs - input.sourceInMs) / 1000,
      });
    }
  }
  return clipWordTimes(words, durationSec);
}

function wrapCueToMaxLines(text: string, maxLines = MAX_LINES, maxCharsPerLine = MAX_CHARS_PER_LINE): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  const lines: string[] = [""];
  for (const word of words) {
    const line = lines[lines.length - 1];
    const next = line ? `${line} ${word}` : word;
    if (line && next.length > maxCharsPerLine && lines.length < maxLines) {
      lines.push(word);
      continue;
    }
    lines[lines.length - 1] = next;
  }
  return lines.join("\n");
}

function wordsToCues(words: PreviewWord[]): Array<{ startSec: number; endSec: number; text: string }> {
  const cues: Array<{ startSec: number; endSec: number; text: string }> = [];
  let current: PreviewWord[] = [];
  const flush = () => {
    if (current.length === 0) return;
    cues.push({
      startSec: current[0].startSec,
      endSec: current[current.length - 1].endSec,
      text: current.map((word) => word.word).join(" "),
    });
    current = [];
  };
  for (const word of words) {
    const start = current[0]?.startSec ?? word.startSec;
    if (current.length >= MAX_WORDS_PER_CUE || word.endSec - start > MAX_CUE_SEC) flush();
    current.push(word);
  }
  flush();
  return cues;
}

export function highlightPhraseWord(words: string[], activeIndex: number): string {
  const wrapped = wrapCueToMaxLines(words.join(" "));
  let index = 0;
  return wrapped
    .split("\n")
    .map((line) =>
      line
        .split(" ")
        .map((token) => {
          const current = index;
          index += 1;
          return current === activeIndex ? `${ASS_ACTIVE_OPEN}${token}${ASS_ACTIVE_CLOSE}` : token;
        })
        .join(" "),
    )
    .join("\n");
}

function membersOfPhrase(
  words: PreviewWord[],
  phrase: { startSec: number; endSec: number },
): PreviewWord[] {
  return words.filter((word) => word.endSec > phrase.startSec && word.startSec < phrase.endSec);
}

export function activeWordIndexAt(words: PreviewWord[], timeSec: number): number {
  if (words.length === 0) return -1;
  for (let i = 0; i < words.length; i += 1) {
    if (timeSec >= words[i].startSec && timeSec < words[i].endSec) return i;
  }
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const next = words[i + 1];
    if (timeSec >= words[i].endSec && (!next || timeSec < next.startSec)) return i;
  }
  if (timeSec < words[0].startSec) return 0;
  return words.length - 1;
}

export function captionFrameAt(words: PreviewWord[], timeSec: number): CaptionFrame {
  const phrases = wordsToCues(words);
  const phrase = phrases.find((cue) => timeSec >= cue.startSec && timeSec < cue.endSec);
  if (!phrase) {
    return { style: "dynamic", timeSec, phrase: "", activeIndex: -1, activeWord: null, text: "" };
  }
  const members = membersOfPhrase(words, phrase);
  const localIndex = activeWordIndexAt(members, timeSec);
  const labels = members.map((word) => word.word);
  return {
    style: "dynamic",
    timeSec,
    phrase: wrapCueToMaxLines(phrase.text),
    activeIndex: localIndex,
    activeWord: localIndex >= 0 ? labels[localIndex] ?? null : null,
    text: highlightPhraseWord(labels, localIndex),
  };
}

export function captionPreviewTokens(frame: CaptionFrame): CaptionPreviewToken[] {
  if (!frame.phrase) return [];
  let index = 0;
  const tokens: CaptionPreviewToken[] = [];
  for (const line of frame.phrase.split("\n")) {
    if (tokens.length > 0) tokens.push({ text: "\n", active: false });
    const parts = line.split(" ");
    parts.forEach((part, partIndex) => {
      if (partIndex > 0) tokens.push({ text: " ", active: false });
      tokens.push({ text: part, active: index === frame.activeIndex });
      index += 1;
    });
  }
  return tokens;
}

export function classicFallbackReason(hasWordTimes: boolean): string | null {
  return hasWordTimes ? null : "Classic phrase fallback: reliable word times missing.";
}
