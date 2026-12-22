import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AiTokenCache,
  buildAiCacheKey,
  estimateTokensFromText,
  extractInteractionTokens,
} from './aiTokenCache.ts';

function withTempCacheFile(fn: (filePath: string) => void | Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vss-token-cache-test-'));
  const filePath = path.join(dir, 'cache.json');
  return Promise.resolve(fn(filePath)).finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('buildAiCacheKey produces identical hash regardless of object key order', () => {
  const a = buildAiCacheKey({
    namespace: 'analyze',
    version: 'v1',
    payload: { transcript: 'hello', projectTitle: 'Ep 1' },
  });
  const b = buildAiCacheKey({
    namespace: 'analyze',
    version: 'v1',
    payload: { projectTitle: 'Ep 1', transcript: 'hello' },
  });
  const c = buildAiCacheKey({
    namespace: 'analyze',
    version: 'v2',
    payload: { projectTitle: 'Ep 1', transcript: 'hello' },
  });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('extractInteractionTokens prefers upstream usage and falls back to estimates', () => {
  const fromUsage = extractInteractionTokens(
    { usage: { total_input_tokens: 120, total_output_tokens: 80, total_tokens: 200 } },
    'short',
    'text'
  );
  assert.deepEqual(fromUsage, { inputTokens: 120, outputTokens: 80, totalTokens: 200 });

  const fromFallback = extractInteractionTokens({}, '12345678', '1234');
  assert.equal(fromFallback.inputTokens, estimateTokensFromText('12345678'));
  assert.equal(fromFallback.outputTokens, estimateTokensFromText('1234'));
  assert.equal(fromFallback.totalTokens, 3);
});

test('AiTokenCache caches results, persists across instances, and supports bypassCache', async () => {
  await withTempCacheFile(async (filePath) => {
    let calls = 0;
    const cache1 = new AiTokenCache({ filePath, maxEntries: 10, ttlMs: 60_000 });
    const key = buildAiCacheKey({
      namespace: 'captions',
      version: 'v1',
      payload: { clipRange: '00:10-00:30' },
    });

    const first = await cache1.getOrCompute({
      key,
      namespace: 'captions',
      compute: async () => {
        calls += 1;
        return { value: { title: 'First' }, inputTokens: 100, outputTokens: 50, totalTokens: 150 };
      },
    });
    assert.equal(first.cached, false);
    assert.equal(first.tokensSaved, 0);
    assert.equal(calls, 1);

    // Second instance reading persisted file should hit cache without recomputing
    const cache2 = new AiTokenCache({ filePath, maxEntries: 10, ttlMs: 60_000 });
    const second = await cache2.getOrCompute({
      key,
      namespace: 'captions',
      compute: async () => {
        calls += 1;
        return { value: { title: 'Should not run' }, inputTokens: 100, outputTokens: 50, totalTokens: 150 };
      },
    });
    assert.equal(second.cached, true);
    assert.equal(second.tokensSaved, 150);
    assert.deepEqual(second.value, { title: 'First' });
    assert.equal(calls, 1);

    // bypassCache refreshes and replaces cached entry
    const refreshed = await cache2.getOrCompute({
      key,
      namespace: 'captions',
      bypassCache: true,
      compute: async () => {
        calls += 1;
        return { value: { title: 'Fresh' }, inputTokens: 110, outputTokens: 60, totalTokens: 170 };
      },
    });
    assert.equal(refreshed.cached, false);
    assert.deepEqual(refreshed.value, { title: 'Fresh' });
    assert.equal(calls, 2);

    const stats = cache2.getStats();
    assert.equal(stats.entries, 1);
    assert.equal(stats.hits, 1);
    assert.equal(stats.misses, 2);
    assert.equal(stats.estimatedTokensSaved, 150);
  });
});

test('AiTokenCache deduplicates concurrent identical requests', async () => {
  await withTempCacheFile(async (filePath) => {
    let calls = 0;
    const cache = new AiTokenCache({ filePath });
    const key = buildAiCacheKey({ namespace: 'analyze', version: 'v1', payload: { x: 1 } });

    const [r1, r2] = await Promise.all([
      cache.getOrCompute({
        key,
        namespace: 'analyze',
        compute: async () => {
          calls += 1;
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { value: 'ok', inputTokens: 60, outputTokens: 40, totalTokens: 100 };
        },
      }),
      cache.getOrCompute({
        key,
        namespace: 'analyze',
        compute: async () => {
          calls += 1;
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { value: 'ok', inputTokens: 60, outputTokens: 40, totalTokens: 100 };
        },
      }),
    ]);

    assert.equal(calls, 1);
    assert.equal(r1.value, 'ok');
    assert.equal(r2.value, 'ok');
    assert.equal(r1.cached || r2.cached, true);
  });
});

test('AiTokenCache enforces TTL expiry and LRU eviction', async () => {
  await withTempCacheFile(async (filePath) => {
    let now = 1_000;
    const cache = new AiTokenCache({ filePath, maxEntries: 2, ttlMs: 5_000, nowFn: () => now });

    cache.set('k1', 'ns', 'v1', { inputTokens: 10, outputTokens: 10, totalTokens: 20 });
    now = 2_000;
    cache.set('k2', 'ns', 'v2', { inputTokens: 10, outputTokens: 10, totalTokens: 20 });
    now = 3_000;
    // Touch k1 so k2 becomes least-recently-used
    assert.equal(cache.get('k1')?.value, 'v1');
    cache.set('k3', 'ns', 'v3', { inputTokens: 10, outputTokens: 10, totalTokens: 20 });

    assert.equal(cache.get('k2'), null);
    assert.equal(cache.get('k1')?.value, 'v1');
    assert.equal(cache.get('k3')?.value, 'v3');

    // Advance past TTL -> all entries expire
    now = 10_000;
    assert.equal(cache.getStats().entries, 0);
  });
});
