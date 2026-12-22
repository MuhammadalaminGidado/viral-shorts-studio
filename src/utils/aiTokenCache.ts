import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface AiCacheStats {
  entries: number;
  hits: number;
  misses: number;
  estimatedTokensSaved: number;
  maxEntries: number;
  ttlHours: number;
  lastHitAt: string | null;
}

export interface AiCacheEntry<T = unknown> {
  key: string;
  namespace: string;
  value: T;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  createdAtMs: number;
  lastAccessedAtMs: number;
}

interface PersistedCacheFile {
  version: number;
  hits: number;
  misses: number;
  estimatedTokensSaved: number;
  lastHitAt: string | null;
  entries: AiCacheEntry[];
}

export interface AiCacheComputeResult<T> {
  value: T;
  cached: boolean;
  tokensSaved: number;
  cacheKey: string;
  totalTokens: number;
}

const DEFAULT_CACHE_DIR = path.join(os.tmpdir(), 'vss-ai-token-cache');
const DEFAULT_CACHE_FILE = path.join(DEFAULT_CACHE_DIR, 'cache.json');
const DEFAULT_MAX_ENTRIES = 250;
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PERSIST_SCHEMA_VERSION = 1;

/** Rough token estimate (~4 chars per token) when upstream usage metadata is omitted. */
export function estimateTokensFromText(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

/** Recursively sort object keys so semantically identical inputs produce identical cache keys. */
export function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (record[key] !== undefined) {
        sorted[key] = canonicalizeValue(record[key]);
      }
    }
    return sorted;
  }
  return value;
}

export function buildAiCacheKey(params: {
  namespace: string;
  version: string;
  payload: unknown;
}): string {
  const serialized = JSON.stringify(
    canonicalizeValue({
      namespace: params.namespace,
      version: params.version,
      payload: params.payload,
    })
  );
  const hash = crypto.createHash('sha256').update(serialized).digest('hex');
  return `${params.namespace}:${hash}`;
}

export function sha256Short(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function extractInteractionTokens(
  interaction: unknown,
  fallbackInputText: string,
  fallbackOutputText: string
): { inputTokens: number; outputTokens: number; totalTokens: number } {
  const usage =
    interaction && typeof interaction === 'object'
      ? (interaction as { usage?: Record<string, unknown> }).usage
      : undefined;

  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;

  const inputTokens =
    num(usage?.total_input_tokens) ??
    num(usage?.input_tokens) ??
    num(usage?.prompt_token_count) ??
    estimateTokensFromText(fallbackInputText);

  const outputTokens =
    num(usage?.total_output_tokens) ??
    num(usage?.output_tokens) ??
    num(usage?.candidates_token_count) ??
    estimateTokensFromText(fallbackOutputText);

  const totalTokens =
    num(usage?.total_tokens) ??
    num(usage?.total_token_count) ??
    inputTokens + outputTokens;

  return {
    inputTokens,
    outputTokens,
    totalTokens: Math.max(totalTokens, inputTokens + outputTokens),
  };
}

export class AiTokenCache {
  private readonly filePath: string;
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly nowFn: () => number;
  private readonly entries = new Map<string, AiCacheEntry>();
  private readonly inFlight = new Map<string, Promise<AiCacheComputeResult<unknown>>>();
  private hits = 0;
  private misses = 0;
  private estimatedTokensSaved = 0;
  private lastHitAt: string | null = null;
  private loaded = false;

  constructor(options?: {
    filePath?: string;
    maxEntries?: number;
    ttlMs?: number;
    nowFn?: () => number;
  }) {
    this.filePath = options?.filePath ?? DEFAULT_CACHE_FILE;
    this.maxEntries = Math.max(1, options?.maxEntries ?? DEFAULT_MAX_ENTRIES);
    this.ttlMs = Math.max(1_000, options?.ttlMs ?? DEFAULT_TTL_MS);
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedCacheFile>;
      if (parsed.version !== PERSIST_SCHEMA_VERSION || !Array.isArray(parsed.entries)) {
        return;
      }
      this.hits = typeof parsed.hits === 'number' ? parsed.hits : 0;
      this.misses = typeof parsed.misses === 'number' ? parsed.misses : 0;
      this.estimatedTokensSaved =
        typeof parsed.estimatedTokensSaved === 'number' ? parsed.estimatedTokensSaved : 0;
      this.lastHitAt = typeof parsed.lastHitAt === 'string' ? parsed.lastHitAt : null;

      const now = this.nowFn();
      for (const entry of parsed.entries) {
        if (
          entry &&
          typeof entry.key === 'string' &&
          typeof entry.createdAtMs === 'number' &&
          now - entry.createdAtMs < this.ttlMs
        ) {
          this.entries.set(entry.key, entry);
        }
      }
      this.prune();
    } catch {
      // Corrupt or unreadable cache file is ignored cleanly
    }
  }

  private prune(): boolean {
    const now = this.nowFn();
    let changed = false;

    for (const [key, entry] of this.entries.entries()) {
      if (now - entry.createdAtMs >= this.ttlMs) {
        this.entries.delete(key);
        changed = true;
      }
    }

    if (this.entries.size > this.maxEntries) {
      const sortedByLru = [...this.entries.values()].sort(
        (a, b) => a.lastAccessedAtMs - b.lastAccessedAtMs
      );
      const excess = this.entries.size - this.maxEntries;
      for (let i = 0; i < excess; i += 1) {
        this.entries.delete(sortedByLru[i].key);
        changed = true;
      }
    }

    return changed;
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const payload: PersistedCacheFile = {
        version: PERSIST_SCHEMA_VERSION,
        hits: this.hits,
        misses: this.misses,
        estimatedTokensSaved: this.estimatedTokensSaved,
        lastHitAt: this.lastHitAt,
        entries: [...this.entries.values()],
      };
      const tmpPath = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Persistence errors must never break API requests
    }
  }

  get<T>(key: string): AiCacheEntry<T> | null {
    this.ensureLoaded();
    const expiredChanged = this.prune();
    const found = this.entries.get(key) as AiCacheEntry<T> | undefined;
    if (!found) {
      if (expiredChanged) this.persist();
      return null;
    }
    found.lastAccessedAtMs = this.nowFn();
    return found;
  }

  set<T>(
    key: string,
    namespace: string,
    value: T,
    tokens: { inputTokens: number; outputTokens: number; totalTokens: number }
  ): AiCacheEntry<T> {
    this.ensureLoaded();
    const now = this.nowFn();
    const entry: AiCacheEntry<T> = {
      key,
      namespace,
      value,
      inputTokens: Math.max(0, Math.round(tokens.inputTokens)),
      outputTokens: Math.max(0, Math.round(tokens.outputTokens)),
      totalTokens: Math.max(0, Math.round(tokens.totalTokens)),
      createdAtMs: now,
      lastAccessedAtMs: now,
    };
    this.entries.set(key, entry);
    this.prune();
    this.persist();
    return entry;
  }

  async getOrCompute<T>(params: {
    key: string;
    namespace: string;
    bypassCache?: boolean;
    compute: () => Promise<{
      value: T;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
    }>;
  }): Promise<AiCacheComputeResult<T>> {
    this.ensureLoaded();

    if (!params.bypassCache) {
      const hit = this.get<T>(params.key);
      if (hit) {
        this.hits += 1;
        this.estimatedTokensSaved += hit.totalTokens;
        this.lastHitAt = new Date(this.nowFn()).toISOString();
        this.persist();
        return {
          value: hit.value,
          cached: true,
          tokensSaved: hit.totalTokens,
          cacheKey: params.key,
          totalTokens: hit.totalTokens,
        };
      }

      const existingFlight = this.inFlight.get(params.key);
      if (existingFlight) {
        const shared = (await existingFlight) as AiCacheComputeResult<T>;
        this.hits += 1;
        this.estimatedTokensSaved += shared.totalTokens;
        this.lastHitAt = new Date(this.nowFn()).toISOString();
        this.persist();
        return {
          value: shared.value,
          cached: true,
          tokensSaved: shared.totalTokens,
          cacheKey: params.key,
          totalTokens: shared.totalTokens,
        };
      }
    }

    const promise = (async (): Promise<AiCacheComputeResult<T>> => {
      this.misses += 1;
      const computed = await params.compute();
      this.set(params.key, params.namespace, computed.value, {
        inputTokens: computed.inputTokens,
        outputTokens: computed.outputTokens,
        totalTokens: computed.totalTokens,
      });
      return {
        value: computed.value,
        cached: false,
        tokensSaved: 0,
        cacheKey: params.key,
        totalTokens: computed.totalTokens,
      };
    })();

    if (!params.bypassCache) {
      this.inFlight.set(params.key, promise as Promise<AiCacheComputeResult<unknown>>);
    }

    try {
      return await promise;
    } finally {
      if (!params.bypassCache) {
        this.inFlight.delete(params.key);
      }
    }
  }

  getStats(): AiCacheStats {
    this.ensureLoaded();
    if (this.prune()) {
      this.persist();
    }
    return {
      entries: this.entries.size,
      hits: this.hits,
      misses: this.misses,
      estimatedTokensSaved: this.estimatedTokensSaved,
      maxEntries: this.maxEntries,
      ttlHours: Math.round((this.ttlMs / 3_600_000) * 10) / 10,
      lastHitAt: this.lastHitAt,
    };
  }

  clear(): number {
    this.ensureLoaded();
    const cleared = this.entries.size;
    this.entries.clear();
    this.inFlight.clear();
    this.hits = 0;
    this.misses = 0;
    this.estimatedTokensSaved = 0;
    this.lastHitAt = null;
    try {
      fs.rmSync(this.filePath, { force: true });
    } catch {
      // Ignore cleanup errors
    }
    return cleared;
  }
}
