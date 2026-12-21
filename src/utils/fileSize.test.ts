import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTextPreviewSnippet,
  formatBytes,
  getUtf8ByteLength,
} from './fileSize';

test('formatBytes handles bytes, KB, MB, GB, and unknown values', () => {
  assert.equal(formatBytes(null), 'Size unavailable');
  assert.equal(formatBytes(undefined), 'Size unavailable');
  assert.equal(formatBytes(-5), 'Size unavailable');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(842), '842 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(15 * 1024 * 1024), '15.0 MB');
  assert.equal(formatBytes(250 * 1024 * 1024), '250 MB');
  assert.equal(formatBytes(1.5 * 1024 * 1024 * 1024), '1.50 GB');
});

test('getUtf8ByteLength counts multibyte UTF-8 characters accurately', () => {
  assert.equal(getUtf8ByteLength(''), 0);
  assert.equal(getUtf8ByteLength('hello'), 5);
  assert.equal(getUtf8ByteLength('—'), 3);
  assert.equal(getUtf8ByteLength('Viral — 100%'), 14);
});

test('buildTextPreviewSnippet preserves short content and truncates long content', () => {
  const shortRes = buildTextPreviewSnippet('line 1\nline 2');
  assert.equal(shortRes.truncated, false);
  assert.equal(shortRes.lineCount, 2);
  assert.equal(shortRes.snippet, 'line 1\nline 2');

  const manyLines = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join('\n');
  const lineTrunc = buildTextPreviewSnippet(manyLines, 10, 1400);
  assert.equal(lineTrunc.truncated, true);
  assert.equal(lineTrunc.lineCount, 30);
  assert.equal(lineTrunc.snippet.split('\n').length, 10);

  const longText = 'A'.repeat(2000);
  const charTrunc = buildTextPreviewSnippet(longText, 18, 200);
  assert.equal(charTrunc.truncated, true);
  assert.equal(charTrunc.snippet.length, 200);
});
