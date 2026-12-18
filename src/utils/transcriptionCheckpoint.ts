export type CheckpointStage =
  | 'extracting'
  | 'transcribing'
  | 'analyzing'
  | 'saving';

export interface TranscriptionCheckpoint {
  key: string;
  projectId: string;
  sourceLabel: string;
  diskPath?: string;
  sourceVideoId?: string;
  totalChunks: number;
  chunkDurationSeconds: number;
  completedChunks: Record<number, string>;
  transcriptComplete: boolean;
  fullTranscript: string;
  failedStage?: CheckpointStage;
  lastError?: string;
  updatedAt: string;
}

const STORAGE_PREFIX = 'vss_tx_checkpoint_v1:';
const INDEX_STORAGE_KEY = 'vss_tx_checkpoint_index_v1';

export function buildCheckpointKey(params: {
  projectId: string;
  sourceVideoId?: string;
  diskPath?: string;
  file?: { name: string; size: number; lastModified: number };
}): string {
  const pid = (params.projectId || 'default').trim() || 'default';
  if (params.file) {
    return `${pid}:file:${params.file.name}:${params.file.size}:${params.file.lastModified}`;
  }
  const cleanDisk = (params.diskPath ?? '').trim();
  if (cleanDisk) {
    return `${pid}:disk:${cleanDisk}`;
  }
  const cleanSource = (params.sourceVideoId ?? '').trim();
  if (cleanSource) {
    return `${pid}:source:${cleanSource}`;
  }
  return `${pid}:adhoc`;
}

export function buildTranscriptFromChunks(
  completedChunks: Record<number, string>,
  totalChunks?: number
): string {
  const indices = Object.keys(completedChunks)
    .map((k) => Number.parseInt(k, 10))
    .filter((n) => !Number.isNaN(n) && n >= 0 && (totalChunks === undefined || n < totalChunks))
    .sort((a, b) => a - b);

  return indices
    .map((idx) => (completedChunks[idx] ?? '').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

export function computeRemainingChunkIndices(
  totalChunks: number,
  completedChunks: Record<number, string>
): number[] {
  const remaining: number[] = [];
  for (let i = 0; i < totalChunks; i++) {
    if (!Object.prototype.hasOwnProperty.call(completedChunks, i)) {
      remaining.push(i);
    }
  }
  return remaining;
}

export function createInitialCheckpoint(params: {
  key: string;
  projectId: string;
  sourceLabel: string;
  diskPath?: string;
  sourceVideoId?: string;
  chunkDurationSeconds?: number;
}): TranscriptionCheckpoint {
  return {
    key: params.key,
    projectId: params.projectId,
    sourceLabel: params.sourceLabel,
    diskPath: params.diskPath,
    sourceVideoId: params.sourceVideoId,
    totalChunks: 0,
    chunkDurationSeconds: params.chunkDurationSeconds ?? 300,
    completedChunks: {},
    transcriptComplete: false,
    fullTranscript: '',
    updatedAt: new Date().toISOString(),
  };
}

export function formatCheckpointSummary(cp: TranscriptionCheckpoint): {
  completedCount: number;
  totalChunks: number;
  percent: number;
  headline: string;
  detail: string;
} {
  const completedCount = Object.keys(cp.completedChunks).filter((k) => {
    const idx = Number.parseInt(k, 10);
    return !Number.isNaN(idx) && (cp.totalChunks === 0 || idx < cp.totalChunks);
  }).length;
  const totalChunks = cp.totalChunks;

  if (cp.transcriptComplete && cp.fullTranscript.trim()) {
    return {
      completedCount: totalChunks || completedCount,
      totalChunks,
      percent: 90,
      headline: `Transcript saved (${cp.sourceLabel}) — ready to resume viral analysis`,
      detail: cp.lastError
        ? `Previous analysis stopped: ${cp.lastError}`
        : 'All audio chunks were already transcribed; resuming skips transcription completely.',
    };
  }

  const pct =
    totalChunks > 0 ? Math.min(89, Math.round((completedCount / totalChunks) * 100)) : 5;
  return {
    completedCount,
    totalChunks,
    percent: pct,
    headline:
      totalChunks > 0
        ? `Paused checkpoint: ${completedCount}/${totalChunks} chunks transcribed (${pct}%)`
        : `Paused checkpoint for ${cp.sourceLabel}`,
    detail: cp.lastError
      ? `Stopped at ${cp.failedStage ?? 'transcribing'}: ${cp.lastError}`
      : 'Resuming will continue from the next unfinished chunk.',
  };
}

function readIndex(): Record<string, string[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(INDEX_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function writeIndex(index: Record<string, string[]>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(index));
  } catch {
    // Ignore quota failures
  }
}

export function loadTranscriptionCheckpoint(
  key: string
): TranscriptionCheckpoint | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TranscriptionCheckpoint;
    if (!parsed || typeof parsed !== 'object' || parsed.key !== key) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveTranscriptionCheckpoint(cp: TranscriptionCheckpoint): void {
  if (typeof window === 'undefined') return;
  try {
    const next: TranscriptionCheckpoint = {
      ...cp,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(`${STORAGE_PREFIX}${cp.key}`, JSON.stringify(next));
    const idx = readIndex();
    const list = idx[cp.projectId] ?? [];
    if (!list.includes(cp.key)) {
      idx[cp.projectId] = [cp.key, ...list].slice(0, 15);
      writeIndex(idx);
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function clearTranscriptionCheckpoint(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = loadTranscriptionCheckpoint(key);
    window.localStorage.removeItem(`${STORAGE_PREFIX}${key}`);
    if (existing) {
      const idx = readIndex();
      if (idx[existing.projectId]) {
        idx[existing.projectId] = idx[existing.projectId].filter((k) => k !== key);
        writeIndex(idx);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export function findLatestProjectCheckpoint(
  projectId: string
): TranscriptionCheckpoint | null {
  if (typeof window === 'undefined' || !projectId) return null;
  const idx = readIndex();
  const candidateKeys = new Set<string>(idx[projectId] ?? []);
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const storageKey = window.localStorage.key(i);
      if (storageKey && storageKey.startsWith(STORAGE_PREFIX)) {
        candidateKeys.add(storageKey.slice(STORAGE_PREFIX.length));
      }
    }
  } catch {
    // Ignore storage enumeration failures
  }

  let latest: TranscriptionCheckpoint | null = null;
  for (const key of candidateKeys) {
    const cp = loadTranscriptionCheckpoint(key);
    if (!cp || cp.projectId !== projectId) continue;
    if (!latest || cp.updatedAt > latest.updatedAt) {
      latest = cp;
    }
  }
  return latest;
}
