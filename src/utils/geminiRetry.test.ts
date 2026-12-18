import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGeminiErrorInfo, withGeminiModelRetry } from './geminiRetry';

test('parseGeminiErrorInfo unwraps embedded JSON 503 high-demand errors', () => {
  const err = new Error(
    '503 {"error":{"code":503,"message":"gemini-4-hydrogen is currently experiencing high demand, spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}'
  );
  const parsed = parseGeminiErrorInfo(err);
  assert.equal(parsed.status, 503);
  assert.equal(parsed.isTransient, true);
  assert.match(parsed.message, /currently experiencing high demand/i);
});

test('parseGeminiErrorInfo marks 400 invalid argument as non-transient', () => {
  const err = Object.assign(new Error('Invalid JSON schema'), { status: 400 });
  const parsed = parseGeminiErrorInfo(err);
  assert.equal(parsed.status, 400);
  assert.equal(parsed.isTransient, false);
});

test('withGeminiModelRetry retries transient 503 and falls back to secondary model', async () => {
  const calls: string[] = [];
  const retryNotes: string[] = [];

  const { result, modelUsed } = await withGeminiModelRetry({
    models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
    delaysMs: [10],
    sleepFn: async () => Promise.resolve(),
    onRetry: (info) => {
      retryNotes.push(`${info.failedModel}->${info.nextModel}`);
    },
    run: async (model) => {
      calls.push(model);
      if (model === 'gemini-4-hydrogen') {
        throw Object.assign(new Error('503 high demand'), { status: 503 });
      }
      return 'ok-from-fallback';
    },
  });

  assert.equal(result, 'ok-from-fallback');
  assert.equal(modelUsed, 'gemini-3.5-flash-lite');
  assert.deepEqual(calls, ['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.deepEqual(retryNotes, [
    'gemini-4-hydrogen->gemini-4-hydrogen',
    'gemini-4-hydrogen->gemini-3.5-flash-lite',
  ]);
});

test('withGeminiModelRetry fails immediately on non-transient 403 error', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      withGeminiModelRetry({
        models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
        sleepFn: async () => Promise.resolve(),
        run: async () => {
          calls += 1;
          throw Object.assign(new Error('PERMISSION_DENIED'), { status: 403 });
        },
      }),
    /PERMISSION_DENIED/
  );
  assert.equal(calls, 1);
});
