import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compactTranscriptForAnalysis,
  extractTranscriptForRange,
  normalizeRangeSrt,
  rangesMatch,
  sliceTranscriptForRange,
} from './transcriptContext';

test('compactTranscriptForAnalysis removes blank lines and collapses extra spaces', () => {
  const raw = '  [00:05]   Host:   Hello world  \r\n\r\n  [00:12] Guest:   Testing   one two \n\n';
  assert.equal(
    compactTranscriptForAnalysis(raw),
    '[00:05] Host: Hello world\n[00:12] Guest: Testing one two'
  );
});

test('sliceTranscriptForRange extracts only lines within clip range plus padding', () => {
  const longTranscript = [
    '[00:10] Host: Intro banter that should be excluded.',
    '[03:40] Host: Getting closer to the clip.',
    '[04:00] Host: Context just before clip.',
    '[04:15] Guest: The core insight starts right here.',
    '[04:38] Guest: And finishes cleanly at this line.',
    '[05:00] Host: Wrap-up right after the clip.',
    '[12:45] Host: Unrelated topic much later.',
  ].join('\n');

  const sliced = sliceTranscriptForRange(longTranscript, '04:12-04:45', 20);
  assert.ok(!sliced.includes('[00:10]'));
  assert.ok(!sliced.includes('[12:45]'));
  assert.ok(sliced.includes('[04:00]'));
  assert.ok(sliced.includes('[04:15]'));
  assert.ok(sliced.includes('[04:38]'));
  assert.ok(sliced.includes('[05:00]'));
});

test('sliceTranscriptForRange handles HH:MM:SS timestamps and bounds fallback', () => {
  const transcript = [
    '[01:02:10] Speaker 1: Early line',
    '[01:05:15] Speaker 2: Target line inside hour two',
    '[01:30:00] Speaker 1: Very late line',
  ].join('\n');

  const sliced = sliceTranscriptForRange(transcript, '01:05:10-01:05:40', 15);
  assert.equal(sliced, '[01:05:15] Speaker 2: Target line inside hour two');
});

test('extractTranscriptForRange supports bare and parenthesized timestamps with tight matching', () => {
  const transcript = [
    '01:00 Intro line',
    '(04:10) Host: Right before range',
    '04:14 Guest: Exact line inside range',
    '[04:28] Guest: Second line inside range',
    '04:55 Host: Later line outside tight pad',
  ].join('\n');

  const match = extractTranscriptForRange(transcript, '04:12-04:35', 3);
  assert.equal(match.exactWindowMatched, true);
  assert.equal(match.durationSeconds, 23);
  assert.equal(match.lineCount, 3);
  assert.ok(match.excerpt.includes('(04:10)'));
  assert.ok(match.excerpt.includes('04:14'));
  assert.ok(match.excerpt.includes('[04:28]'));
  assert.ok(!match.excerpt.includes('04:55'));
});

test('rangesMatch compares normalized timestamp bounds accurately', () => {
  assert.equal(rangesMatch('4:12-4:47', '04:12-04:47'), true);
  assert.equal(rangesMatch('04:12-04:47', '04:15-04:47'), false);
  assert.equal(rangesMatch('', '04:12-04:47'), false);
});

test('normalizeRangeSrt shifts accidental absolute timestamps to clip-relative and clamps duration', () => {
  const absoluteSrt = [
    '1',
    '00:04:12,000 --> 00:04:15,500',
    'We stopped chasing growth',
    '',
    '2',
    '00:04:15,500 --> 00:04:52,000',
    'And focused on retention',
  ].join('\n');

  const normalized = normalizeRangeSrt(absoluteSrt, '04:12-04:42');
  assert.match(normalized, /00:00:00,000 --> 00:00:03,500/);
  assert.match(normalized, /00:00:03,500 --> 00:00:30,000/);
});
