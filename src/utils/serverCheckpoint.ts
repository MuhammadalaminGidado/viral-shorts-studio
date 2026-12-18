import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ServerDiskCheckpoint {
  fingerprint: string;
  realPath: string;
  sizeBytes: number;
  mtimeMs: number;
  chunkDurationSeconds: number;
  totalChunks: number;
  completedChunks: Record<number, string>;
  updatedAt: string;
}

const CHECKPOINT_ROOT = path.join(os.tmpdir(), 'vss-disk-checkpoints');

export function buildDiskFingerprint(params: {
  realPath: string;
  sizeBytes: number;
  mtimeMs: number;
  chunkDurationSeconds: number;
}): string {
  const raw = `${params.realPath}|${params.sizeBytes}|${Math.round(params.mtimeMs)}|${params.chunkDurationSeconds}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

export function getServerCheckpointPath(
  fingerprint: string,
  baseDir: string = CHECKPOINT_ROOT
): string {
  return path.join(baseDir, `${fingerprint}.json`);
}

export function loadServerDiskCheckpoint(
  fingerprint: string,
  baseDir: string = CHECKPOINT_ROOT
): ServerDiskCheckpoint | null {
  try {
    const filePath = getServerCheckpointPath(fingerprint, baseDir);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as ServerDiskCheckpoint;
    if (!parsed || parsed.fingerprint !== fingerprint) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveServerDiskCheckpoint(
  cp: ServerDiskCheckpoint,
  baseDir: string = CHECKPOINT_ROOT
): void {
  try {
    fs.mkdirSync(baseDir, { recursive: true });
    const filePath = getServerCheckpointPath(cp.fingerprint, baseDir);
    fs.writeFileSync(
      filePath,
      JSON.stringify({ ...cp, updatedAt: new Date().toISOString() }),
      'utf-8'
    );
  } catch {
    // Non-fatal if temp directory cannot be persisted
  }
}

export function clearServerDiskCheckpoint(
  fingerprint: string,
  baseDir: string = CHECKPOINT_ROOT
): void {
  try {
    fs.rmSync(getServerCheckpointPath(fingerprint, baseDir), { force: true });
  } catch {
    // Ignore cleanup errors
  }
}
