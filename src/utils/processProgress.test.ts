import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceSimulatedProgress,
  clampProgress,
  computeChunkedTranscriptionProgress,
  resolveStagedLabel,
} from './processProgress';

test('clampProgress bounds numbers between 0 and 100', () => {
  assert.equal(clampProgress(-12), 0);
  assert.equal(clampProgress(42.6), 43);
  assert.equal(clampProgress(145), 100);
  assert.equal(clampProgress(Number.NaN), 0);
});

test('computeChunkedTranscriptionProgress scales monotonically across extraction, chunks, and analysis', () => {
  const extracting = computeChunkedTranscriptionProgress({ phase: 'extracting' });
  const firstChunk = computeChunkedTranscriptionProgress({
    phase: 'transcribing',
    chunkIndex: 0,
    totalChunks: 4,
  });
  const midChunk = computeChunkedTranscriptionProgress({
    phase: 'transcribing',
    chunkIndex: 2,
    totalChunks: 4,
  });
  const lastChunk = computeChunkedTranscriptionProgress({
    phase: 'transcribing',
    chunkIndex: 4,
    totalChunks: 4,
  });
  const analyzing = computeChunkedTranscriptionProgress({ phase: 'analyzing' });
  const done = computeChunkedTranscriptionProgress({ phase: 'done' });

  assert.equal(extracting, 12);
  assert.equal(firstChunk, 20);
  assert.ok(midChunk > firstChunk && midChunk < lastChunk);
  assert.equal(lastChunk, 85);
  assert.equal(analyzing, 88);
  assert.equal(done, 100);
});

test('advanceSimulatedProgress approaches maxCap smoothly without exceeding it', () => {
  let pct = 8;
  for (let i = 0; i < 40; i++) {
    pct = advanceSimulatedProgress(pct, 92);
    assert.ok(pct <= 92);
  }
  assert.equal(pct, 92);
});

test('resolveStagedLabel picks the latest milestone threshold reached', () => {
  const stages = [
    { at: 0, label: 'Queued' },
    { at: 25, label: 'Fetching video' },
    { at: 70, label: 'Muxing streams' },
  ];
  assert.equal(resolveStagedLabel(10, stages), 'Queued');
  assert.equal(resolveStagedLabel(35, stages), 'Fetching video');
  assert.equal(resolveStagedLabel(85, stages), 'Muxing streams');
});
