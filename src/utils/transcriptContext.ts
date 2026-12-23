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

export const TRANSCRIPTION_CHUNK_SECONDS = 90;

export function formatAnchorTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Deterministically anchors a transcription segment's timestamps into the full
 * video timeline using code-measured chunk boundaries.
 *
 * The model is prompted to emit 0-based chunk-relative timestamps (`[00:00]` .. chunkDuration),
 * so code adds `chunkStartSeconds`. If the model accidentally emits absolute timestamps
 * already inside `[chunkStartSeconds, chunkEndSeconds]`, we detect and preserve them instead
 * of double-adding the offset. Every timestamp is clamped to the chunk bounds and kept
 * monotonically non-decreasing so drift can never accumulate across chunks.
 */
export function anchorChunkTranscript(
  rawSegment: string,
  chunkStartSeconds: number,
  chunkDurationSeconds: number = TRANSCRIPTION_CHUNK_SECONDS
): string {
  const clean = compactTranscriptForAnalysis(rawSegment);
  if (!clean) return '';

  const startBound = Math.max(0, chunkStartSeconds);
  const durationBound = Math.max(1, chunkDurationSeconds);
  const endBound = startBound + durationBound;
  const lines = clean.split('\n');

  // Detect if the segment as a whole already uses absolute source timestamps
  const detectedTimestamps = lines
    .map((line) => extractLineTimestampSeconds(line))
    .filter((t): t is number => t !== null);

  let alreadyAbsolute = false;
  if (startBound >= durationBound * 0.5 && detectedTimestamps.length > 0) {
    const absHits = detectedTimestamps.filter(
      (t) => t >= startBound - 3 && t <= endBound + 10
    ).length;
    const relHits = detectedTimestamps.filter(
      (t) => t >= 0 && t <= durationBound + 10
    ).length;
    // Only treat as already-absolute when timestamps clearly fit the absolute window
    // and cannot be 0-based relative timestamps (e.g., t > chunkDuration + 10).
    if (absHits >= Math.ceil(detectedTimestamps.length * 0.6) && relHits < absHits) {
      alreadyAbsolute = true;
    }
  }

  let prevAnchored = startBound;
  const output: string[] = [];

  for (const line of lines) {
    const match = line.match(LINE_TIMESTAMP_REGEX);
    if (!match) {
      // Continuation line without its own timestamp: anchor to previous line
      // (or chunk start if it's the very first non-empty line).
      if (output.length === 0) {
        output.push(`[${formatAnchorTimestamp(startBound)}] ${line}`);
      } else {
        output[output.length - 1] = `${output[output.length - 1]} ${line}`;
      }
      continue;
    }

    const rawToken = match[1] || match[2] || match[3];
    const body = line.slice(match[0].length).replace(/^[\s\-–—:]+/, '').trim();
    if (!body) continue;

    const rawSec = parseTimecodeToSeconds(rawToken.replace(',', '.'));
    const anchoredSec = alreadyAbsolute ? rawSec : startBound + rawSec;

    // Clamp to exact measured chunk boundaries and keep monotonic order
    const clamped = Math.min(endBound, Math.max(startBound, anchoredSec));
    const monotonic = Math.max(prevAnchored, clamped);
    prevAnchored = monotonic;

    output.push(`[${formatAnchorTimestamp(monotonic)}] ${body}`);
  }

  return output.join('\n').trim();
}

export interface TranscriptTimeBounds {
  minSeconds: number;
  maxSeconds: number;
  hasTimestamps: boolean;
  lineCount: number;
}

export function getTranscriptTimeBounds(transcript: string): TranscriptTimeBounds | null {
  const compact = compactTranscriptForAnalysis(transcript);
  if (!compact) return null;
  const lines = compact.split('\n');
  let minSeconds = Infinity;
  let maxSeconds = -Infinity;
  let tsCount = 0;

  for (const line of lines) {
    const sec = extractLineTimestampSeconds(line);
    if (sec !== null && Number.isFinite(sec) && sec >= 0) {
      minSeconds = Math.min(minSeconds, sec);
      maxSeconds = Math.max(maxSeconds, sec);
      tsCount += 1;
    }
  }

  if (tsCount === 0) {
    return {
      minSeconds: 0,
      maxSeconds: 0,
      hasTimestamps: false,
      lineCount: lines.length,
    };
  }

  return {
    minSeconds,
    maxSeconds,
    hasTimestamps: true,
    lineCount: lines.length,
  };
}

/**
 * Extracts timestamped transcript lines matching `range` (± `padSeconds`).
 * When `allowFallback` is `false`, never returns unrelated lines from another
 * part of the video or the start of the transcript.
 */
export function extractTranscriptForRange(
  transcript: string,
  range: string,
  padSeconds: number = 3,
  fallbackMaxChars: number = 2400,
  allowFallback: boolean = true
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
    if (!allowFallback) {
      return {
        excerpt: '',
        lineCount: 0,
        hasTimestamps: compact.split('\n').some((l) => extractLineTimestampSeconds(l) !== null),
        startSeconds: 0,
        endSeconds: 0,
        durationSeconds: 0,
        exactWindowMatched: false,
      };
    }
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

  if (!allowFallback) {
    // Only include a directly spanning preceding line when it starts before the clip
    // and the next timestamped line is still after the clip start (i.e. one long
    // sentence spans across the start boundary). Never jump to unrelated timestamps.
    if (hasTimestamps) {
      let precedingIdx = -1;
      for (let i = 0; i < parsedLines.length; i += 1) {
        const sec = parsedLines[i].seconds;
        if (sec !== null && sec <= startSeconds) {
          precedingIdx = i;
        }
      }
      if (precedingIdx >= 0) {
        const precSec = parsedLines[precedingIdx].seconds!;
        const nextTsItem = parsedLines.find(
          (p, idx) => idx > precedingIdx && p.seconds !== null
        );
        const spansWindow =
          startSeconds - precSec <= 25 &&
          (!nextTsItem || nextTsItem.seconds! >= startSeconds);
        if (spansWindow) {
          const excerpt = parsedLines[precedingIdx].line;
          return {
            excerpt,
            lineCount: 1,
            hasTimestamps: true,
            startSeconds,
            endSeconds,
            durationSeconds,
            exactWindowMatched: true,
          };
        }
      }
    }
    return {
      excerpt: '',
      lineCount: 0,
      hasTimestamps,
      startSeconds,
      endSeconds,
      durationSeconds,
      exactWindowMatched: false,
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
 * Strict transcript slicer that NEVER falls back to unrelated dialogue outside `range`.
 */
export function extractStrictTranscriptForRange(
  transcript: string,
  range: string,
  padSeconds: number = 2,
  maxChars: number = 3000
): RangeTranscriptMatch {
  return extractTranscriptForRange(transcript, range, padSeconds, maxChars, false);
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
    firstStart <= rangeEnd + 2 &&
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
