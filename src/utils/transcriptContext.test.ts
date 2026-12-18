import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compactTranscriptForAnalysis,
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
