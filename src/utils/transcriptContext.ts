import { parseTimecodeToSeconds } from './timecode';

const LINE_TIMESTAMP_REGEX = /^\s*\[(\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d+)?)\]/;

/**
 * Normalizes line breaks and excess whitespace in long transcripts before
 * sending them to Gemini so unnecessary blank lines don't consume input tokens.
 */
export function compactTranscriptForAnalysis(transcript: string): string {
  return transcript
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function parseRangeBounds(range: string): [number, number] | null {
  const parts = range
    .replace(/[–—]/g, '-')
    .split('-')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length !== 2) return null;
  const start = parseTimecodeToSeconds(parts[0]);
  const end = parseTimecodeToSeconds(parts[1]);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return null;
  return [start, end];
}

/**
 * Extracts only the transcript lines around `range` (± `padSeconds`) so
 * `/api/ai/captions` never burns input tokens on an entire multi-hour transcript
 * when generating captions for a single 15-55s Short.
 */
export function sliceTranscriptForRange(
  transcript: string,
  range: string,
  padSeconds: number = 20,
  fallbackMaxChars: number = 2400
): string {
  const compact = compactTranscriptForAnalysis(transcript);
  if (!compact) return '';

  const bounds = parseRangeBounds(range);
  if (!bounds) {
    return compact.slice(0, fallbackMaxChars);
  }

  const [rangeStart, rangeEnd] = bounds;
  const windowStart = Math.max(0, rangeStart - padSeconds);
  const windowEnd = rangeEnd + padSeconds;

  const lines = compact.split('\n');
  const parsedLines = lines.map((line) => {
    const match = line.match(LINE_TIMESTAMP_REGEX);
    if (!match) return { line, seconds: null as number | null };
    return { line, seconds: parseTimecodeToSeconds(match[1]) };
  });

  let lastTimestamp: number | null = null;
  const matched: string[] = [];
  for (const item of parsedLines) {
    if (item.seconds !== null) {
      lastTimestamp = item.seconds;
    }
    const effectiveSec = item.seconds ?? lastTimestamp;
    if (
      effectiveSec !== null &&
      effectiveSec >= windowStart &&
      effectiveSec <= windowEnd
    ) {
      matched.push(item.line);
    }
  }

  if (matched.length > 0) {
    return matched.join('\n');
  }

  // Fallback: if transcript has timestamps but none fell inside the padded window,
  // pick the lines nearest to the midpoint of the range (up to fallbackMaxChars).
  const hasAnyTimestamp = parsedLines.some((p) => p.seconds !== null);
  if (hasAnyTimestamp) {
    const midpoint = (rangeStart + rangeEnd) / 2;
    let nearestIdx = 0;
    let bestDist = Infinity;
    parsedLines.forEach((p, idx) => {
      if (p.seconds !== null) {
        const dist = Math.abs(p.seconds - midpoint);
        if (dist < bestDist) {
          bestDist = dist;
          nearestIdx = idx;
        }
      }
    });
    const sliceStart = Math.max(0, nearestIdx - 4);
    const sliceEnd = Math.min(lines.length, nearestIdx + 8);
    return lines.slice(sliceStart, sliceEnd).join('\n').slice(0, fallbackMaxChars);
  }

  return compact.slice(0, fallbackMaxChars);
}
