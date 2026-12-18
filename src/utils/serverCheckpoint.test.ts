import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildDiskFingerprint,
  clearServerDiskCheckpoint,
  loadServerDiskCheckpoint,
  saveServerDiskCheckpoint,
} from './serverCheckpoint';

test('serverCheckpoint persists, loads, and clears chunk state by fingerprint', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vss-cp-test-'));
  try {
    const fp1 = buildDiskFingerprint({
      realPath: '/Users/demo/Desktop/episode.mp4',
      sizeBytes: 5_900_000_000,
      mtimeMs: 1700000000,
      chunkDurationSeconds: 300,
    });
    const fp2 = buildDiskFingerprint({
      realPath: '/Users/demo/Desktop/episode.mp4',
      sizeBytes: 5_900_000_001,
      mtimeMs: 1700000000,
      chunkDurationSeconds: 300,
    });
    assert.notEqual(fp1, fp2);

    saveServerDiskCheckpoint(
      {
        fingerprint: fp1,
        realPath: '/Users/demo/Desktop/episode.mp4',
        sizeBytes: 5_900_000_000,
        mtimeMs: 1700000000,
        chunkDurationSeconds: 300,
        totalChunks: 12,
        completedChunks: { 0: '[00:05] Host: Intro', 1: '[05:01] Guest: Reply' },
        updatedAt: new Date().toISOString(),
      },
      tmpRoot
    );

    const loaded = loadServerDiskCheckpoint(fp1, tmpRoot);
    assert.ok(loaded);
    assert.equal(loaded.totalChunks, 12);
    assert.equal(loaded.completedChunks[1], '[05:01] Guest: Reply');

    clearServerDiskCheckpoint(fp1, tmpRoot);
    assert.equal(loadServerDiskCheckpoint(fp1, tmpRoot), null);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
