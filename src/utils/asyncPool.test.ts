import test from 'node:test';
import assert from 'node:assert/strict';
import { runWithConcurrency } from './asyncPool';

test('runWithConcurrency preserves input order and caps active workers', async () => {
  let active = 0;
  let peakActive = 0;

  const input = [30, 10, 25, 5, 15, 20];
  const out = await runWithConcurrency(input, 3, async (delayMs, idx) => {
    active += 1;
    peakActive = Math.max(peakActive, active);
    await new Promise((r) => setTimeout(r, delayMs));
    active -= 1;
    return `${idx}:${delayMs * 2}`;
  });

  assert.ok(peakActive <= 3, `Expected peak concurrency <= 3, got ${peakActive}`);
  assert.ok(peakActive >= 2, `Expected concurrent execution, got peak ${peakActive}`);
  assert.deepEqual(out, ['0:60', '1:20', '2:50', '3:10', '4:30', '5:40']);
});
