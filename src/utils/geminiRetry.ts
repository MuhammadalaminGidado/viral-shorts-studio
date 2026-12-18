export interface ParsedGeminiError {
  status: number;
  message: string;
  isTransient: boolean;
}

const TRANSIENT_STATUSES = new Set([429, 500, 502, 503, 504]);
const TRANSIENT_MESSAGE_PATTERN =
  /high demand|unavailable|overloaded|try again later|rate limit|quota exceeded|resource_exhausted|econnreset|etimedout|fetch failed|socket hang up/i;

export function parseGeminiErrorInfo(error: unknown): ParsedGeminiError {
  const rawObj =
    typeof error === 'object' && error !== null
      ? (error as {
          status?: unknown;
          statusCode?: unknown;
          code?: unknown;
          message?: unknown;
        })
      : {};

  let status =
    typeof rawObj.status === 'number'
      ? rawObj.status
      : typeof rawObj.statusCode === 'number'
        ? rawObj.statusCode
        : typeof rawObj.code === 'number'
          ? rawObj.code
          : 500;

  let rawMessage =
    error instanceof Error
      ? error.message
      : typeof rawObj.message === 'string'
        ? rawObj.message
        : String(error || 'Gemini API request failed.');

  // Extract leading HTTP status if SDK prefixed "503 {...}"
  const leadingStatusMatch = rawMessage.match(/^\s*(4\d{2}|5\d{2})\b[\s:-]*/);
  if (leadingStatusMatch) {
    status = Number.parseInt(leadingStatusMatch[1], 10);
  }

  // Unwrap embedded JSON error payload if present (e.g. {"error":{"code":503,"message":"..."}})
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
        message?: string;
      };
      if (typeof parsed.error?.code === 'number') {
        status = parsed.error.code;
      }
      if (typeof parsed.error?.message === 'string' && parsed.error.message.trim()) {
        rawMessage = parsed.error.message.trim();
      } else if (typeof parsed.message === 'string' && parsed.message.trim()) {
        rawMessage = parsed.message.trim();
      }
    } catch {
      // Keep original message when payload is not valid JSON
    }
  }

  const isTransient =
    TRANSIENT_STATUSES.has(status) || TRANSIENT_MESSAGE_PATTERN.test(rawMessage);

  return {
    status,
    message: rawMessage.trim() || 'Gemini API request failed.',
    isTransient,
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withGeminiModelRetry<T>(params: {
  models: string[];
  run: (model: string, ctx: { attempt: number; modelIndex: number }) => Promise<T>;
  delaysMs?: number[];
  onRetry?: (info: {
    failedModel: string;
    nextModel: string;
    delayMs: number;
    attempt: number;
    reason: string;
  }) => void;
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<{ result: T; modelUsed: string }> {
  const {
    models,
    run,
    delaysMs = [1200, 2800],
    onRetry,
    sleepFn = defaultSleep,
  } = params;

  if (models.length === 0) {
    throw new Error('At least one Gemini model must be specified.');
  }

  let lastError: unknown;

  for (let modelIndex = 0; modelIndex < models.length; modelIndex++) {
    const model = models[modelIndex];
    const maxAttemptsForModel = modelIndex === 0 ? delaysMs.length + 1 : 2;

    for (let attempt = 1; attempt <= maxAttemptsForModel; attempt++) {
      try {
        const result = await run(model, { attempt, modelIndex });
        return { result, modelUsed: model };
      } catch (error) {
        lastError = error;
        const parsed = parseGeminiErrorInfo(error);

        // Do not retry deterministic client errors like invalid key or malformed input
        if (!parsed.isTransient) {
          throw error;
        }

        const hasMoreRetriesOnSameModel = attempt < maxAttemptsForModel;
        const hasFallbackModel = modelIndex + 1 < models.length;

        if (hasMoreRetriesOnSameModel) {
          const baseDelay = delaysMs[Math.min(attempt - 1, delaysMs.length - 1)] ?? 1500;
          onRetry?.({
            failedModel: model,
            nextModel: model,
            delayMs: baseDelay,
            attempt,
            reason: parsed.message,
          });
          await sleepFn(baseDelay);
        } else if (hasFallbackModel) {
          const nextModel = models[modelIndex + 1];
          const switchDelay = 600;
          onRetry?.({
            failedModel: model,
            nextModel,
            delayMs: switchDelay,
            attempt,
            reason: parsed.message,
          });
          await sleepFn(switchDelay);
        }
      }
    }
  }

  throw lastError;
}
