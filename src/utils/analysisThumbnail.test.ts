import assert from 'node:assert/strict';
import test from 'node:test';
import {
  THUMBNAIL_DIMENSIONS,
  computeCoverCropRect,
  getClipThumbnailTimestampSeconds,
  parseThumbnailTimestampInput,
  resolveRunnerMediaUrl,
} from './analysisThumbnail.ts';

test('getClipThumbnailTimestampSeconds returns exact clip start timestamp', () => {
  assert.equal(getClipThumbnailTimestampSeconds('01:10-01:40'), 70);
  assert.equal(getClipThumbnailTimestampSeconds('00:00-00:30'), 0);
  assert.equal(getClipThumbnailTimestampSeconds('00:10-00:15'), 10);
  assert.equal(getClipThumbnailTimestampSeconds('00:10.5-00:15'), 10.5);
});

test('getClipThumbnailTimestampSeconds handles HH:MM:SS-HH:MM:SS ranges', () => {
  assert.equal(getClipThumbnailTimestampSeconds('01:02:03-01:02:43'), 3723);
});

test('getClipThumbnailTimestampSeconds handles reversed or malformed ranges safely', () => {
  assert.equal(getClipThumbnailTimestampSeconds(''), 0);
  assert.equal(getClipThumbnailTimestampSeconds('invalid'), 0);
  assert.equal(getClipThumbnailTimestampSeconds('00:20-00:10'), 20);
  assert.equal(getClipThumbnailTimestampSeconds('00:10-00:10'), 10);
});

test('parseThumbnailTimestampInput parses valid timestamps and rejects invalid ones', () => {
  assert.equal(parseThumbnailTimestampInput('01:15'), 75);
  assert.equal(parseThumbnailTimestampInput('01:02:03'), 3723);
  assert.equal(parseThumbnailTimestampInput('18.5'), 18.5);
  assert.equal(parseThumbnailTimestampInput('0'), 0);
  assert.equal(parseThumbnailTimestampInput(''), null);
  assert.equal(parseThumbnailTimestampInput('-5'), null);
  assert.equal(parseThumbnailTimestampInput('abc'), null);
});

test('resolveRunnerMediaUrl prefixes relative /files/ URLs with localApiUrl', () => {
  assert.equal(
    resolveRunnerMediaUrl('/files/proj/captions/thumbnails/clip_1.jpg?v=123', 'http://127.0.0.1:8000/'),
    'http://127.0.0.1:8000/files/proj/captions/thumbnails/clip_1.jpg?v=123'
  );
  assert.equal(
    resolveRunnerMediaUrl('https://cdn.example.com/a.jpg', 'http://127.0.0.1:8000'),
    'https://cdn.example.com/a.jpg'
  );
  assert.equal(
    resolveRunnerMediaUrl('data:image/jpeg;base64,abc', 'http://127.0.0.1:8000'),
    'data:image/jpeg;base64,abc'
  );
  assert.equal(resolveRunnerMediaUrl('', 'http://127.0.0.1:8000'), '');
});

test('THUMBNAIL_DIMENSIONS enforces exact standard even JPEG dimensions', () => {
  assert.deepEqual(THUMBNAIL_DIMENSIONS['16:9'], { width: 1280, height: 720 });
  assert.deepEqual(THUMBNAIL_DIMENSIONS['9:16'], { width: 1080, height: 1920 });
});

test('computeCoverCropRect center-crops wider and taller sources accurately', () => {
  // 16:9 source cropped to 9:16 target
  const verticalCrop = computeCoverCropRect(1920, 1080, 1080, 1920);
  assert.equal(verticalCrop.sy, 0);
  assert.equal(verticalCrop.sh, 1080);
  assert.ok(Math.abs(verticalCrop.sw - 607.5) < 0.01);
  assert.ok(Math.abs(verticalCrop.sx - (1920 - 607.5) / 2) < 0.01);

  // Matching aspect returns full frame
  const sameAspect = computeCoverCropRect(1920, 1080, 1280, 720);
  assert.deepEqual(sameAspect, { sx: 0, sy: 0, sw: 1920, sh: 1080 });
});
