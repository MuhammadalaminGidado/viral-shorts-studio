import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCheckpointKey,
  buildTranscriptFromChunks,
  computeRemainingChunkIndices,
  createInitialCheckpoint,
  formatCheckpointSummary,
} from './transcriptionCheckpoint';

test('buildCheckpointKey creates stable distinct keys per source type', () => {
  const fileKey = buildCheckpointKey({
    projectId: 'proj-1',
    file: { name: 'ep12.mp4', size: 1024, lastModified: 999 },
  });
  const diskKey = buildCheckpointKey({
    projectId: 'proj-1',
    diskPath: ' ~/Desktop/ep12.mp4 ',
  });
  assert.equal(fileKey, 'proj-1:file:ep12.mp4:1024:999');
  assert.equal(diskKey, 'proj-1:disk:~/Desktop/ep12.mp4');
});

test('computeRemainingChunkIndices skips completed chunks including silent empty chunks', () => {
  const completed: Record<number, string> = {
    0: '[00:02] Host: Hello',
    1: '',
    3: '[15:10] Guest: Later part',
  };
  assert.deepEqual(computeRemainingChunkIndices(5, completed), [2, 4]);
  assert.equal(
    buildTranscriptFromChunks(completed, 5),
    '[00:02] Host: Hello\n[15:10] Guest: Later part'
  );
});

test('formatCheckpointSummary distinguishes mid-transcription vs post-transcript analysis failure', () => {
  const cp = createInitialCheckpoint({
    key: 'k1',
    projectId: 'proj-1',
    sourceLabel: 'podcast.mp4',
  });
  cp.totalChunks = 10;
  cp.completedChunks = { 0: 'a', 1: 'b', 2: 'c', 3: 'd' };
  cp.failedStage = 'transcribing';
  cp.lastError = '503 High demand';

  const mid = formatCheckpointSummary(cp);
  assert.equal(mid.completedCount, 4);
  assert.equal(mid.percent, 40);
  assert.ok(mid.headline.includes('4/10 chunks'));

  cp.transcriptComplete = true;
  cp.fullTranscript = '[00:00] Host: Full dialogue';
  cp.failedStage = 'analyzing';
  const post = formatCheckpointSummary(cp);
  assert.ok(post.headline.includes('resume viral analysis'));
});
