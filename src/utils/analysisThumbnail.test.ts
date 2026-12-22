import assert from 'node:assert/strict';
import test from 'node:test';
import { getClipThumbnailTimestampSeconds } from './analysisThumbnail.ts';

test('getClipThumbnailTimestampSeconds skips up to 2s inside standard MM:SS-MM:SS range', () => {
  assert.equal(getClipThumbnailTimestampSeconds('01:10-01:40'), 72);
  assert.equal(getClipThumbnailTimestampSeconds('00:00-00:30'), 2);
});

test('getClipThumbnailTimestampSeconds handles HH:MM:SS-HH:MM:SS ranges', () => {
  assert.equal(getClipThumbnailTimestampSeconds('01:02:03-01:02:43'), 3725);
});

test('getClipThumbnailTimestampSeconds caps offset at 20% for very short clips', () => {
  // 5s clip -> 20% is 1.0s offset
  assert.equal(getClipThumbnailTimestampSeconds('00:10-00:15'), 11);
  // 2s clip -> 20% is 0.4s offset
  assert.equal(getClipThumbnailTimestampSeconds('00:10-00:12'), 10.4);
});

test('getClipThumbnailTimestampSeconds handles reversed or malformed ranges safely', () => {
  assert.equal(getClipThumbnailTimestampSeconds(''), 0);
  assert.equal(getClipThumbnailTimestampSeconds('invalid'), 0);
  assert.equal(getClipThumbnailTimestampSeconds('00:20-00:10'), 20);
  assert.equal(getClipThumbnailTimestampSeconds('00:10-00:10'), 10);
});
