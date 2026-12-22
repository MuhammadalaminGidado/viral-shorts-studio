import {
  formatSrt,
  parseSrt,
  parseTimecodeToSeconds,
  secondsToSrtTimestamp,
  srtTimestampToSeconds,
} from './timecode';

const LINE_TIMESTAMP_REGEX =
  /^\s*(?:\[(\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d+)?)\]|\((\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d+)?)\)|(\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d+)?)(?=\s*[-–—:]|\s+))/;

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

export function parseRangeBounds(range: string): [number, number] | null {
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

export function rangesMatch(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const ba = parseRangeBounds(a);
  const bb = parseRangeBounds(b);
  if (!ba || !bb) {
    return a.trim() === b.trim();
  }
  return Math.abs(ba[0] - bb[0]) < 0.25 && Math.abs(ba[1] - bb[1]) < 0.25;
}

function extractLineTimestampSeconds(line: string): number | null {
  const match = line.match(LINE_TIMESTAMP_REGEX);
  if (!match) return null;
  const raw = match[1] || match[2] || match[3];
  if (!raw) return null;
  return parseTimecodeToSeconds(raw.replace(',', '.'));
}

export interface RangeTranscriptMatch {
  excerpt: string;
  lineCount: number;
  hasTimestamps: boolean;
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
  exactWindowMatched: boolean;
}

/**
 * Extracts timestamped transcript lines matching `range` (± `padSeconds`).
 * Used by Studio to generate accurate captions strictly from the user's selected range.
 */
export function extractTranscriptForRange(
  transcript: string,
  range: string,
  padSeconds: number = 3,
  fallbackMaxChars: number = 2400
): RangeTranscriptMatch {
  const compact = compactTranscriptForAnalysis(transcript);
  const bounds = parseRangeBounds(range);
  const startSeconds = bounds?.[0] ?? 0;
  const endSeconds = bounds?.[1] ?? 0;
  const durationSeconds = bounds ? Math.max(0, Math.round((endSeconds - startSeconds) * 10) / 10) : 0;

  if (!compact) {
    return {
      excerpt: '',
      lineCount: 0,
      hasTimestamps: false,
      startSeconds,
      endSeconds,
      durationSeconds,
      exactWindowMatched: false,
    };
  }

  if (!bounds) {
    const excerpt = compact.slice(0, fallbackMaxChars);
    return {
      excerpt,
      lineCount: excerpt.split('\n').filter(Boolean).length,
      hasTimestamps: compact.split('\n').some((l) => extractLineTimestampSeconds(l) !== null),
      startSeconds: 0,
      endSeconds: 0,
      durationSeconds: 0,
      exactWindowMatched: false,
    };
  }

  const windowStart = Math.max(0, startSeconds - padSeconds);
  const windowEnd = endSeconds + padSeconds;
  const lines = compact.split('\n');
  const parsedLines = lines.map((line) => ({
    line,
    seconds: extractLineTimestampSeconds(line),
  }));
  const hasTimestamps = parsedLines.some((p) => p.seconds !== null);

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
    return {
      excerpt: matched.join('\n'),
      lineCount: matched.length,
      hasTimestamps,
      startSeconds,
      endSeconds,
      durationSeconds,
      exactWindowMatched: true,
    };
  }

  if (hasTimestamps) {
    // Include the immediately preceding line if dialogue started right before rangeStart,
    // plus any nearby timestamped line inside the closest gap.
    let precedingIdx = -1;
    for (let i = 0; i < parsedLines.length; i += 1) {
      const sec = parsedLines[i].seconds;
      if (sec !== null && sec <= startSeconds) {
        precedingIdx = i;
      }
    }
    if (precedingIdx >= 0) {
      const nextIdx = parsedLines.findIndex(
        (p, idx) => idx > precedingIdx && p.seconds !== null && p.seconds > endSeconds
      );
      const sliceEnd = nextIdx === -1 ? Math.min(lines.length, precedingIdx + 4) : Math.min(lines.length, nextIdx);
      const spanLines = lines.slice(precedingIdx, Math.max(precedingIdx + 1, sliceEnd));
      const excerpt = spanLines.join('\n').slice(0, fallbackMaxChars);
      return {
        excerpt,
        lineCount: spanLines.length,
        hasTimestamps: true,
        startSeconds,
        endSeconds,
        durationSeconds,
        exactWindowMatched: false,
      };
    }

    const midpoint = (startSeconds + endSeconds) / 2;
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
    const sliceStart = Math.max(0, nearestIdx - 2);
    const sliceEnd = Math.min(lines.length, nearestIdx + 6);
    const spanLines = lines.slice(sliceStart, sliceEnd);
    const excerpt = spanLines.join('\n').slice(0, fallbackMaxChars);
    return {
      excerpt,
      lineCount: spanLines.length,
      hasTimestamps: true,
      startSeconds,
      endSeconds,
      durationSeconds,
      exactWindowMatched: false,
    };
  }

  const excerpt = compact.slice(0, fallbackMaxChars);
  return {
    excerpt,
    lineCount: excerpt.split('\n').filter(Boolean).length,
    hasTimestamps: false,
    startSeconds,
    endSeconds,
    durationSeconds,
    exactWindowMatched: false,
  };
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
  return extractTranscriptForRange(transcript, range, padSeconds, fallbackMaxChars).excerpt;
}

/**
 * Normalizes AI-generated SRT cues so they always stay clip-relative
 * (00:00:00,000 .. clipDuration), non-overlapping, and cleanly indexed.
 * If the model accidentally emitted absolute source timestamps (e.g. 00:04:12,000),
 * shifts them back by `-rangeStart`.
 */
export function normalizeRangeSrt(rawSrt: string, range: string): string {
  const cues = parseSrt(rawSrt);
  if (cues.length === 0) {
    return rawSrt.trim();
  }

  const bounds = parseRangeBounds(range);
  if (!bounds) {
    return formatSrt(cues);
  }

  const [rangeStart, rangeEnd] = bounds;
  const clipDuration = Math.max(0.5, rangeEnd - rangeStart);

  const firstStart = srtTimestampToSeconds(cues[0].startTime);
  const lastEnd = srtTimestampToSeconds(cues[cues.length - 1].endTime);
  const looksAbsolute =
    rangeStart >= 10 &&
    firstStart >= rangeStart - 3 &&
    lastEnd > clipDuration + 2;

  const offset = looksAbsolute ? -rangeStart : 0;

  let prevEnd = 0;
  const cleaned = [];
  for (const cue of cues) {
    const text = cue.text.trim();
    if (!text) continue;
    let start = Math.max(0, srtTimestampToSeconds(cue.startTime) + offset);
    let end = Math.max(start + 0.25, srtTimestampToSeconds(cue.endTime) + offset);

    if (start < prevEnd) {
      start = prevEnd;
    }
    if (start >= clipDuration - 0.15) {
      break;
    }
    if (end > clipDuration) {
      end = clipDuration;
    }
    if (end <= start + 0.1) {
      end = Math.min(clipDuration, start + 0.2);
    }
    prevEnd = end;
    cleaned.push({
      index: cleaned.length + 1,
      startTime: secondsToSrtTimestamp(start),
      endTime: secondsToSrtTimestamp(end),
      text,
    });
  }

  if (cleaned.length === 0) {
    return formatSrt(cues);
  }

  return formatSrt(cleaned);
}
