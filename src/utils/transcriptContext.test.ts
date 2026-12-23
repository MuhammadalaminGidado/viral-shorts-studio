import test from 'node:test';
import assert from 'node:assert/strict';
import {
  anchorChunkTranscript,
  compactTranscriptForAnalysis,
  extractStrictTranscriptForRange,
  extractTranscriptForRange,
  formatAnchorTimestamp,
  getTranscriptTimeBounds,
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

test('formatAnchorTimestamp switches cleanly to HH:MM:SS past 1 hour', () => {
  assert.equal(formatAnchorTimestamp(90), '01:30');
  assert.equal(formatAnchorTimestamp(3665), '01:01:05');
});

test('anchorChunkTranscript shifts 0-based relative timestamps by probed chunk start', () => {
  const raw = [
    '[00:00] Host: Welcome back.',
    '[00:24] Guest: Here is the exact insight.',
    '[01:28] Host: Right before the end of chunk.',
  ].join('\n');

  const anchored = anchorChunkTranscript(raw, 540, 90);
  assert.equal(
    anchored,
    [
      '[09:00] Host: Welcome back.',
      '[09:24] Guest: Here is the exact insight.',
      '[10:28] Host: Right before the end of chunk.',
    ].join('\n')
  );
});

test('anchorChunkTranscript rescues accidentally absolute timestamps without double-adding', () => {
  const raw = [
    '[09:02] Host: Already absolute timestamp.',
    '[09:40] Guest: Second absolute line.',
    '[10:15] Host: Third absolute line.',
  ].join('\n');

  const anchored = anchorChunkTranscript(raw, 540, 90);
  assert.equal(
    anchored,
    [
      '[09:02] Host: Already absolute timestamp.',
      '[09:40] Guest: Second absolute line.',
      '[10:15] Host: Third absolute line.',
    ].join('\n')
  );
});

test('anchorChunkTranscript clamps out-of-range timestamps and enforces monotonic order', () => {
  const raw = [
    '[00:50] Host: First line.',
    '[00:35] Guest: Slightly out-of-order line.',
    '[04:10] Host: Hallucinated timestamp past chunk end.',
  ].join('\n');

  const anchored = anchorChunkTranscript(raw, 180, 90);
  assert.equal(
    anchored,
    [
      '[03:50] Host: First line.',
      '[03:50] Guest: Slightly out-of-order line.',
      '[04:30] Host: Hallucinated timestamp past chunk end.',
    ].join('\n')
  );
});

test('getTranscriptTimeBounds returns min/max timestamps accurately', () => {
  const transcript = [
    '[00:08] Host: Start',
    '[04:12] Guest: Middle',
    '[01:02:15] Host: End',
  ].join('\n');
  const bounds = getTranscriptTimeBounds(transcript);
  assert.deepEqual(bounds, {
    minSeconds: 8,
    maxSeconds: 3735,
    hasTimestamps: true,
    lineCount: 3,
  });
});

test('extractStrictTranscriptForRange returns empty excerpt instead of unrelated lines', () => {
  const transcript = [
    '[00:10] Host: Intro talk.',
    '[02:00] Guest: Topic A.',
    '[08:00] Host: Topic B much later.',
  ].join('\n');

  const emptyGap = extractStrictTranscriptForRange(transcript, '04:00-04:30', 2);
  assert.equal(emptyGap.exactWindowMatched, false);
  assert.equal(emptyGap.excerpt, '');
  assert.equal(emptyGap.lineCount, 0);

  const exactHit = extractStrictTranscriptForRange(transcript, '01:58-02:20', 2);
  assert.equal(exactHit.exactWindowMatched, true);
  assert.equal(exactHit.excerpt, '[02:00] Guest: Topic A.');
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
