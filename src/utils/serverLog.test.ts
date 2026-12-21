import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatLogTimestamp,
  formatRequestLogLine,
  prefixLogArgs,
} from './serverLog';

test('formatLogTimestamp outputs bracketed UTC ISO-8601 timestamp', () => {
  const fixed = new Date('2026-12-21T08:48:00.123Z');
  assert.equal(formatLogTimestamp(fixed), '[2026-12-21T08:48:00.123Z]');
});

test('prefixLogArgs prepends timestamp once and avoids double-stamping', () => {
  const fixed = new Date('2026-12-21T08:48:00.123Z');
  assert.deepEqual(prefixLogArgs(['Server started'], fixed), [
    '[2026-12-21T08:48:00.123Z]',
    'Server started',
  ]);
  const alreadyStamped = ['[2026-12-21T08:47:59.000Z] Existing line'];
  assert.deepEqual(prefixLogArgs(alreadyStamped, fixed), alreadyStamped);
});

test('formatRequestLogLine formats method, path, status, and duration with timestamp', () => {
  const fixed = new Date('2026-12-21T08:48:00.500Z');
  assert.equal(
    formatRequestLogLine('POST', '/api/ai/analyze', 200, 142.4, fixed),
    '[2026-12-21T08:48:00.500Z] POST /api/ai/analyze 200 142ms'
  );
});
