import 'dotenv/config';
import express from 'express';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import {
  isPathInsideRoots,
  resolveConfinedLocalMediaPath,
} from './src/utils/localMediaPath';
import {
  parseGeminiErrorInfo,
  withGeminiModelRetry,
} from './src/utils/geminiRetry';
import { computeChunkedTranscriptionProgress } from './src/utils/processProgress';
import { runWithConcurrency } from './src/utils/asyncPool';
import {
  TRANSCRIPTION_CHUNK_SECONDS,
  anchorChunkTranscript,
  compactTranscriptForAnalysis,
  extractStrictTranscriptForRange,
  extractTranscriptForRange,
  formatAnchorTimestamp,
  getTranscriptTimeBounds,
  normalizeRangeSrt,
  parseRangeBounds,
} from './src/utils/transcriptContext';
import {
  buildDiskFingerprint,
  clearServerDiskCheckpoint,
  loadServerDiskCheckpoint,
  saveServerDiskCheckpoint,
  type ServerDiskCheckpoint,
} from './src/utils/serverCheckpoint';
import {
  buildTranscriptFromChunks,
  computeRemainingChunkIndices,
} from './src/utils/transcriptionCheckpoint';
import {
  formatRequestLogLine,
  prefixLogArgs,
} from './src/utils/serverLog';
import {
  AiTokenCache,
  buildAiCacheKey,
  extractInteractionTokens,
  sha256Short,
} from './src/utils/aiTokenCache';

const rawConsoleLog = console.log.bind(console);
const rawConsoleWarn = console.warn.bind(console);
const rawConsoleError = console.error.bind(console);

console.log = (...args: unknown[]) => {
  rawConsoleLog(...prefixLogArgs(args));
};
console.warn = (...args: unknown[]) => {
  rawConsoleWarn(...prefixLogArgs(args));
};
console.error = (...args: unknown[]) => {
  rawConsoleError(...prefixLogArgs(args));
};

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DISK_CHUNK_SECONDS = TRANSCRIPTION_CHUNK_SECONDS;
const TRANSCRIPTION_CONCURRENCY = 3;

const aiTokenCache = new AiTokenCache();
const ANALYZE_CACHE_VERSION = 'analyze-v4';
const CAPTIONS_CACHE_VERSION = 'captions-v5';
const TRANSCRIBE_CACHE_VERSION = 'transcribe-v3';

function formatOffsetTag(seconds: number): string {
  return formatAnchorTimestamp(seconds);
}

async function probeAudioDurationSeconds(filePath: string, fallbackSeconds: number): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { timeout: 15_000 }
    );
    const parsed = Number.parseFloat(stdout.trim());
    if (Number.isFinite(parsed) && parsed > 0.05) {
      return parsed;
    }
  } catch {
    // Fall back to configured segment length if ffprobe is unavailable
  }
  return Math.max(1, fallbackSeconds);
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedAudioAiClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function ensureApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return apiKey;
}

function getAiClient(): GoogleGenAI {
  const apiKey = ensureApiKey();
  if (!cachedAiClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedAudioAiClient = null;
  }
  return cachedAiClient;
}

function getAudioAiClient(): GoogleGenAI {
  const apiKey = ensureApiKey();
  if (!cachedAudioAiClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedAudioAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedAiClient = null;
  }
  return cachedAudioAiClient;
}

async function transcribeMediaSegment(params: {
  ai: GoogleGenAI;
  audioAi: GoogleGenAI;
  mediaBase64: string;
  mimeType: string;
  offsetSeconds: number;
  durationSeconds?: number;
  filename?: string;
  bypassCache?: boolean;
  onRetry?: (note: string) => void;
}): Promise<{ transcript: string; cached: boolean; tokensSaved: number }> {
  const startSec = Math.max(0, Number(params.offsetSeconds) || 0);
  const chunkDurSec = Math.max(
    1,
    Number.isFinite(params.durationSeconds) && (params.durationSeconds ?? 0) > 0
      ? Number(params.durationSeconds)
      : DISK_CHUNK_SECONDS
  );
  const offsetTag = formatOffsetTag(startSec);
  const durTag = formatOffsetTag(Math.ceil(chunkDurSec));

  // Prompt strictly for 0-based chunk-relative timestamps; code adds the exact probed offset.
  const staticTranscriptionInstruction = `You are a precise verbatim speech transcriber for long-form video editing.
Transcribe all spoken dialogue cleanly into timestamped lines formatted strictly as:
[MM:SS] Speaker: Spoken dialogue

Rules:
- ALWAYS emit 0-based timestamps RELATIVE TO THE START OF THIS AUDIO CLIP ([00:00] at the start of this audio file up to the clip's duration). NEVER add any external offset.
- Mark timestamp changes every 5-15 seconds at natural sentence or pause boundaries so a clip editor can cut exact 15-55s moments.
- Distinguish speakers cleanly (e.g. Host, Guest, Speaker 1) when multiple voices are present.
- If this clip contains only silence or non-speech music, return an empty string.
- Output plain transcript lines only — no markdown fences, summaries, or commentary.`;

  const promptText = [
    params.filename ? `Source Filename: ${params.filename}` : '',
    `Clip Duration: ${Math.round(chunkDurSec)} seconds (timestamps MUST run from [00:00] to [${durTag}]).`,
    'Transcribe the spoken dialogue verbatim with accurate 0-based [MM:SS] timestamps.',
  ]
    .filter(Boolean)
    .join('\n');

  const cacheKey = buildAiCacheKey({
    namespace: 'transcribe',
    version: TRANSCRIBE_CACHE_VERSION,
    payload: {
      mimeType: params.mimeType,
      offsetSeconds: Math.round(startSec * 100) / 100,
      durationSeconds: Math.round(chunkDurSec * 100) / 100,
      mediaSha256: sha256Short(params.mediaBase64),
    },
  });

  const result = await aiTokenCache.getOrCompute<string>({
    key: cacheKey,
    namespace: 'transcribe',
    bypassCache: params.bypassCache,
    compute: async () => {
      const mediaType = params.mimeType.startsWith('video/') ? 'video' : 'audio';
      const models =
        mediaType === 'audio'
          ? ['gemini-3.5-transcribe', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen']
          : ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];

      const { result: interaction } = await withGeminiModelRetry({
        models,
        onRetry: (info) => {
          const msg =
            info.failedModel !== info.nextModel
              ? `High demand on ${info.failedModel} — switching chunk transcription to ${info.nextModel}...`
              : `High demand on ${info.failedModel} — retrying chunk automatically (attempt ${info.attempt + 1})...`;
          params.onRetry?.(msg);
        },
        run: async (model) => {
          if (model === 'gemini-3.5-transcribe') {
            return params.audioAi.interactions.create({
              model: 'gemini-3.5-transcribe',
              input: [
                {
                  type: 'text',
                  text: staticTranscriptionInstruction,
                },
                {
                  type: 'audio',
                  mime_type: params.mimeType,
                  data: params.mediaBase64,
                },
                {
                  type: 'text',
                  text: promptText,
                },
              ],
              store: false,
            });
          }

          return params.ai.interactions.create({
            model,
            input: [
              {
                type: mediaType,
                mime_type: params.mimeType,
                data: params.mediaBase64,
              },
              {
                type: 'text',
                text: promptText,
              },
            ],
            system_instruction: staticTranscriptionInstruction,
            store: false,
          });
        },
      });

      const rawTranscript = (interaction.output_text ?? '').trim();
      // Deterministically anchor 0-based timestamps to the exact probed segment window
      const anchoredTranscript = anchorChunkTranscript(
        rawTranscript,
        startSec,
        chunkDurSec
      );
      const approxAudioTokens = Math.max(
        50,
        Math.ceil((params.mediaBase64.length * 0.75) / 160)
      );
      const usage = extractInteractionTokens(
        interaction,
        `${staticTranscriptionInstruction}\n${promptText}`,
        rawTranscript
      );
      return {
        value: anchoredTranscript,
        inputTokens: Math.max(usage.inputTokens, approxAudioTokens),
        outputTokens: usage.outputTokens,
        totalTokens: Math.max(usage.totalTokens, approxAudioTokens + usage.outputTokens),
      };
    },
  });

  if (result.cached) {
    console.log(
      `[AI cache HIT] transcribe offset=${offsetTag} saved ~${result.tokensSaved} tokens`
    );
  }

  return {
    transcript: result.value,
    cached: result.cached,
    tokensSaved: result.tokensSaved,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.use((req, res, next) => {
    const startMs = Date.now();
    res.on('finish', () => {
      if (req.originalUrl.startsWith('/api/') || res.statusCode >= 400) {
        const line = formatRequestLogLine(
          req.method,
          req.originalUrl,
          res.statusCode,
          Date.now() - startMs
        );
        if (res.statusCode >= 500) {
          console.error(line);
        } else {
          console.log(line);
        }
      }
    });
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'viral-shorts-studio' });
  });

  app.get('/api/ai/cache/stats', (_req, res) => {
    res.json(aiTokenCache.getStats());
  });

  app.delete('/api/ai/cache', (_req, res) => {
    const cleared = aiTokenCache.clear();
    console.log(`[AI cache] Cleared ${cleared} cached entries`);
    res.json({ ok: true, cleared });
  });

  // 1. Two-Step Viral Clip Discovery ("Window Finder" -> Strict Code Slice -> "Isolated Packaging")
  app.post('/api/ai/analyze', async (req, res) => {
    try {
      const { transcript, youtubeUrl, projectTitle, bypassCache } = req.body as {
        transcript?: string;
        youtubeUrl?: string;
        projectTitle?: string;
        bypassCache?: boolean;
      };

      const cleanTranscript = compactTranscriptForAnalysis(transcript ?? '');
      const cleanUrl = (youtubeUrl ?? '').trim();
      const cleanTitle = (projectTitle ?? '').trim();

      if (!cleanTranscript && !cleanUrl) {
        res.status(400).json({
          error: 'Provide a video transcript or YouTube URL to analyze viral moments.',
        });
        return;
      }

      const ai = getAiClient();
      const transcriptBounds = cleanTranscript ? getTranscriptTimeBounds(cleanTranscript) : null;
      const hasTimestampedTranscript = Boolean(transcriptBounds?.hasTimestamps);

      const step1SystemInstruction = `You are "Clip Caption Analyst", Step 1: High-Retention Timestamp Window Finder.
Your ONLY job is to select up to 10 self-contained viral moments (15 to 55 seconds each) from the transcript.

Strict requirements:
- Each moment MUST be between 15 and 55 seconds long.
- Copy the EXACT "MM:SS-MM:SS" (or "HH:MM:SS-HH:MM:SS") timestamp boundaries directly from the transcript lines shown.
- NEVER invent timestamps outside the transcript's start/end bounds.
- Rank moments from 1 (highest viral potential) to N, with viralScore from 0 to 100.
- Do NOT write titles yet (a separate isolated step will title each clip strictly from its sliced verbatim dialogue).
- hookMechanism: concise explanation (1 sentence) of why this window hooks viewers.`;

      const promptParts = [
        cleanTitle ? `Project Title (context only): ${cleanTitle}` : '',
        cleanUrl ? `YouTube URL: ${cleanUrl}` : '',
        hasTimestampedTranscript && transcriptBounds
          ? `Transcript Timeline Bounds: [${formatOffsetTag(transcriptBounds.minSeconds)}] to [${formatOffsetTag(transcriptBounds.maxSeconds)}]`
          : '',
        cleanTranscript
          ? `Transcript:\n${cleanTranscript}`
          : 'No raw transcript provided; infer high-retention segment structure from the title and URL.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const cacheKey = buildAiCacheKey({
        namespace: 'analyze',
        version: ANALYZE_CACHE_VERSION,
        payload: {
          transcript: cleanTranscript,
          youtubeUrl: cleanUrl,
          projectTitle: cleanTitle,
        },
      });

      const cacheResult = await aiTokenCache.getOrCompute({
        key: cacheKey,
        namespace: 'analyze',
        bypassCache: Boolean(bypassCache),
        compute: async () => {
          let totalInputTokens = 0;
          let totalOutputTokens = 0;
          let totalAllTokens = 0;

          // Step 1: Discover candidate timestamp windows
          const { result: step1Interaction } = await withGeminiModelRetry({
            models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
            run: (model) =>
              ai.interactions.create({
                model,
                input: promptParts,
                system_instruction: step1SystemInstruction,
                generation_config: { thinking_level: 'medium' },
                store: false,
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: {
                    type: 'object',
                    properties: {
                      windows: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            rank: { type: 'integer' },
                            range: { type: 'string' },
                            viralScore: { type: 'integer' },
                            hookMechanism: { type: 'string' },
                            fallbackTitle: { type: 'string' },
                            fallbackTagline: { type: 'string' },
                            fallbackHookCaption: { type: 'string' },
                          },
                          required: ['rank', 'range', 'viralScore', 'hookMechanism'],
                        },
                      },
                    },
                    required: ['windows'],
                  },
                },
              }),
          });

          const step1Raw = step1Interaction.output_text?.trim() || '{"windows":[]}';
          const step1Usage = extractInteractionTokens(
            step1Interaction,
            `${step1SystemInstruction}\n${promptParts}`,
            step1Raw
          );
          totalInputTokens += step1Usage.inputTokens;
          totalOutputTokens += step1Usage.outputTokens;
          totalAllTokens += step1Usage.totalTokens;

          const parsedStep1 = JSON.parse(step1Raw) as {
            windows?: Array<{
              rank: number;
              range: string;
              viralScore: number;
              hookMechanism: string;
              fallbackTitle?: string;
              fallbackTagline?: string;
              fallbackHookCaption?: string;
            }>;
          };

          // Deterministic validation & strict verbatim slicing in code
          const validatedWindows: Array<{
            rank: number;
            range: string;
            duration: number;
            viralScore: number;
            hookMechanism: string;
            transcriptExcerpt: string;
            fallbackTitle?: string;
            fallbackTagline?: string;
            fallbackHookCaption?: string;
          }> = [];

          const seenRanges = new Set<string>();
          for (const win of parsedStep1.windows ?? []) {
            const bounds = parseRangeBounds(win.range ?? '');
            if (!bounds) continue;
            let [startSec, endSec] = bounds;

            if (hasTimestampedTranscript && transcriptBounds) {
              // Reject windows completely outside transcript timeline
              if (startSec > transcriptBounds.maxSeconds + 3 || endSec < transcriptBounds.minSeconds - 3) {
                continue;
              }
              startSec = Math.max(0, startSec);
              endSec = Math.max(startSec + 10, endSec);
            }

            const duration = Math.max(15, Math.min(55, Math.round(endSec - startSec)));
            const normalizedRange = `${formatOffsetTag(startSec)}-${formatOffsetTag(endSec)}`;
            if (seenRanges.has(normalizedRange)) continue;
            seenRanges.add(normalizedRange);

            let excerpt = '';
            if (hasTimestampedTranscript) {
              const strictMatch = extractStrictTranscriptForRange(
                cleanTranscript,
                normalizedRange,
                2,
                2400
              );
              if (!strictMatch.exactWindowMatched || !strictMatch.excerpt.trim()) {
                // Skip hallucinated/empty windows instead of stuffing unrelated lines
                continue;
              }
              excerpt = strictMatch.excerpt.trim();
            } else if (cleanTranscript) {
              excerpt = extractTranscriptForRange(cleanTranscript, normalizedRange, 2, 1600).excerpt.trim();
            }

            validatedWindows.push({
              rank: win.rank || validatedWindows.length + 1,
              range: normalizedRange,
              duration,
              viralScore: Math.max(0, Math.min(100, Math.round(win.viralScore || 80))),
              hookMechanism: (win.hookMechanism ?? '').trim(),
              transcriptExcerpt: excerpt,
              fallbackTitle: win.fallbackTitle,
              fallbackTagline: win.fallbackTagline,
              fallbackHookCaption: win.fallbackHookCaption,
            });
            if (validatedWindows.length >= 10) break;
          }

          // Step 2: Isolated titling pass — each call ONLY sees that clip's exact sliced dialogue
          const step2SystemInstruction = `You are a precision YouTube Shorts packager.
You are given ONLY the verbatim dialogue spoken inside ONE specific timestamp window.
Generate:
- title: high-CTR YouTube Shorts title strictly under 60 characters, describing ONLY what is actually said in the dialogue below. NEVER use a full-video title, invent claims, or mention topics not spoken here.
- hookCaption: spoiler-free 3 to 8 word opening hook burned onto the intro still matching this exact clip's subject. NEVER spoil the punchline.
- tagline: punchy 1-sentence editorial summary (10 to 20 words) distinct from both title and hookCaption and strictly faithful to the dialogue below.
- hookMechanism: concise 1-sentence explanation of the retention trigger in this exact dialogue.`;

          const packagedClips = new Array<{
            id: string;
            rank: number;
            title: string;
            tagline: string;
            range: string;
            duration: number;
            viralScore: number;
            hookMechanism: string;
            hookCaption: string;
            transcriptExcerpt: string;
          }>(validatedWindows.length);

          await runWithConcurrency(
            validatedWindows.map((win, idx) => ({ win, idx })),
            4,
            async ({ win, idx }) => {
              if (!win.transcriptExcerpt) {
                packagedClips[idx] = {
                  id: `clip-${Date.now()}-${idx + 1}`,
                  rank: idx + 1,
                  title: (win.fallbackTitle || cleanTitle || `Moment ${win.range}`).slice(0, 59),
                  tagline: win.fallbackTagline || win.hookMechanism,
                  range: win.range,
                  duration: win.duration,
                  viralScore: win.viralScore,
                  hookMechanism: win.hookMechanism,
                  hookCaption: win.fallbackHookCaption || 'Watch this moment',
                  transcriptExcerpt: '',
                };
                return;
              }

              const step2Input = `Clip Timestamp Window: ${win.range} (${win.duration}s)\nVerbatim Dialogue Inside This Window ONLY:\n${win.transcriptExcerpt}`;
              const { result: step2Interaction } = await withGeminiModelRetry({
                models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
                run: (model) =>
                  ai.interactions.create({
                    model,
                    input: step2Input,
                    system_instruction: step2SystemInstruction,
                    generation_config: { thinking_level: 'low' },
                    store: false,
                    response_format: {
                      type: 'text',
                      mime_type: 'application/json',
                      schema: {
                        type: 'object',
                        properties: {
                          title: { type: 'string' },
                          tagline: { type: 'string' },
                          hookCaption: { type: 'string' },
                          hookMechanism: { type: 'string' },
                        },
                        required: ['title', 'tagline', 'hookCaption', 'hookMechanism'],
                      },
                    },
                  }),
              });

              const step2Raw = step2Interaction.output_text?.trim() || '{}';
              const step2Usage = extractInteractionTokens(
                step2Interaction,
                `${step2SystemInstruction}\n${step2Input}`,
                step2Raw
              );
              totalInputTokens += step2Usage.inputTokens;
              totalOutputTokens += step2Usage.outputTokens;
              totalAllTokens += step2Usage.totalTokens;

              const p2 = JSON.parse(step2Raw) as {
                title?: string;
                tagline?: string;
                hookCaption?: string;
                hookMechanism?: string;
              };

              const safeTitle = (p2.title ?? win.fallbackTitle ?? `Clip ${win.range}`).trim().slice(0, 59);
              const safeHook = (p2.hookCaption ?? win.fallbackHookCaption ?? safeTitle).trim();
              const safeTagline = (p2.tagline ?? win.fallbackTagline ?? safeHook).trim();

              packagedClips[idx] = {
                id: `clip-${Date.now()}-${idx + 1}`,
                rank: idx + 1,
                title: safeTitle,
                tagline: safeTagline,
                range: win.range,
                duration: win.duration,
                viralScore: win.viralScore,
                hookMechanism: (p2.hookMechanism ?? win.hookMechanism).trim(),
                hookCaption: safeHook,
                transcriptExcerpt: win.transcriptExcerpt,
              };
            }
          );

          return {
            value: packagedClips.filter(Boolean),
            inputTokens: totalInputTokens,
            outputTokens: totalOutputTokens,
            totalTokens: totalAllTokens,
          };
        },
      });

      if (cacheResult.cached) {
        console.log(
          `[AI cache HIT] analyze saved ~${cacheResult.tokensSaved} tokens`
        );
      }

      res.json({
        clips: cacheResult.value,
        cached: cacheResult.cached,
        tokensSaved: cacheResult.tokensSaved,
      });
    } catch (error) {
      const parsedErr = parseGeminiErrorInfo(error);
      const status =
        parsedErr.status >= 400 && parsedErr.status < 600 ? parsedErr.status : 500;
      console.error('[POST /api/ai/analyze]', parsedErr.status, parsedErr.message);
      res.status(status).json({ error: parsedErr.message });
    }
  });

  // 2. Synced SRT & YouTube Shorts Metadata Generation
  app.post('/api/ai/captions', async (req, res) => {
    try {
      const {
        clipRange,
        clipTitle,
        hookCaption,
        transcriptContext,
        bypassCache,
        strictRange,
        padSeconds,
      } = req.body as {
        clipRange?: string;
        clipTitle?: string;
        hookCaption?: string;
        transcriptContext?: string;
        bypassCache?: boolean;
        strictRange?: boolean;
        padSeconds?: number;
      };

      if (!clipRange || !transcriptContext?.trim()) {
        res.status(400).json({
          error: 'Clip range and transcript context are required to generate synced SRT captions.',
        });
        return;
      }

      const ai = getAiClient();
      const cleanRange = clipRange.trim();
      const effectivePad =
        typeof padSeconds === 'number' && Number.isFinite(padSeconds)
          ? Math.max(0, Math.min(20, padSeconds))
          : strictRange
            ? 2
            : 3;
      const rangeMatch = strictRange
        ? extractStrictTranscriptForRange(transcriptContext, cleanRange, effectivePad, 3000)
        : extractTranscriptForRange(transcriptContext, cleanRange, effectivePad, 3000);
      if (strictRange && rangeMatch.hasTimestamps && !rangeMatch.excerpt.trim()) {
        res.status(422).json({
          error: `No spoken dialogue was found inside ${cleanRange}. Adjust the timestamp range or re-transcribe the video first.`,
        });
        return;
      }
      const compactContext = rangeMatch.excerpt;
      const durationLabel =
        rangeMatch.durationSeconds > 0
          ? `${rangeMatch.durationSeconds} seconds (00:00:00,000 to ${formatOffsetTag(Math.floor(rangeMatch.durationSeconds))},000)`
          : 'matching the selected clip range';

      const systemInstruction = `You are a verbatim YouTube Shorts captioning and packaging specialist.
Generate:
1. srtContent: Valid .srt subtitle text with crisp short cues (2-7 words per cue) for fast mobile reading.
   STRICT ACCURACY RULES:
   - Use ONLY spoken dialogue that belongs inside the selected Clip Range (${cleanRange}). Do NOT include lines from before the start or after the end timestamp, and NEVER invent or paraphrase words.
   - Align timestamps by subtracting the clip start time from the transcript's [MM:SS] markers so dialogue starts at 00:00:00,000 (NOT at the source video's absolute timestamp and NOT at 00:00:03,000, because build_short.py automatically shifts captions +3.0s after the still-image intro).
   - Keep cue timings strictly within ${durationLabel}, sequential, and non-overlapping.
2. title: High-CTR YouTube Shorts title strictly under 60 characters.
   STRICT GROUNDING RULE: Derive the title, description, and hashtags EXCLUSIVELY from the verbatim transcript spoken inside the selected Clip Range (${cleanRange}). Do NOT reuse a full-video title, do NOT invent facts/numbers/claims not said in the transcript, and ignore any topic hint if it does not match the actual spoken words.
3. description: Concise 1-2 sentence YouTube Shorts description summarizing the actual takeaway spoken in this range without spoilers.
4. hashtags: Array of 5 to 8 relevant hashtags grounded in the actual clip dialogue, ALWAYS including "#Shorts".`;

      const cleanTitle = (clipTitle ?? '').trim();
      const cleanHook = (hookCaption ?? '').trim();

      const inputPrompt = [
        `Selected Clip Range: ${cleanRange}`,
        rangeMatch.durationSeconds > 0
          ? `Exact Clip Duration: ${rangeMatch.durationSeconds}s (clip-relative SRT must span 00:00:00,000 up to ~${formatOffsetTag(Math.floor(rangeMatch.durationSeconds))},000)`
          : '',
        `Verbatim Transcript for Range (PRIMARY SOURCE OF TRUTH):\n${compactContext}`,
        cleanTitle ? `Optional Prior Label (ignore if it disagrees with the transcript above): ${cleanTitle}` : '',
        cleanHook ? `Optional Opening Hook (ignore if it disagrees with the transcript above): ${cleanHook}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const cacheKey = buildAiCacheKey({
        namespace: 'captions',
        version: CAPTIONS_CACHE_VERSION,
        payload: {
          clipRange: cleanRange,
          clipTitle: cleanTitle,
          hookCaption: cleanHook,
          transcriptContext: compactContext,
          effectivePad,
        },
      });

      const cacheResult = await aiTokenCache.getOrCompute({
        key: cacheKey,
        namespace: 'captions',
        bypassCache: Boolean(bypassCache),
        compute: async () => {
          const { result: interaction } = await withGeminiModelRetry({
            models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
            run: (model) =>
              ai.interactions.create({
                model,
                input: inputPrompt,
                system_instruction: systemInstruction,
                generation_config: { thinking_level: 'low' },
                store: false,
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: {
                    type: 'object',
                    properties: {
                      srtContent: { type: 'string' },
                      title: { type: 'string' },
                      description: { type: 'string' },
                      hashtags: {
                        type: 'array',
                        items: { type: 'string' },
                      },
                    },
                    required: ['srtContent', 'title', 'description', 'hashtags'],
                  },
                },
              }),
          });

          const raw = interaction.output_text?.trim() || '{}';
          const parsed = JSON.parse(raw) as {
            srtContent?: string;
            title?: string;
            description?: string;
            hashtags?: string[];
          };

          const hashtags = Array.isArray(parsed.hashtags) ? parsed.hashtags : ['#Shorts'];
          if (!hashtags.some((h) => h.toLowerCase() === '#shorts')) {
            hashtags.unshift('#Shorts');
          }

          const normalizedSrt = normalizeRangeSrt(parsed.srtContent ?? '', cleanRange);

          const bundle = {
            srtContent: normalizedSrt,
            title: (parsed.title ?? clipTitle ?? 'Untitled Short').slice(0, 59),
            description: parsed.description ?? '',
            hashtags: hashtags.slice(0, 8),
          };
          const usage = extractInteractionTokens(
            interaction,
            `${systemInstruction}\n${inputPrompt}`,
            raw
          );
          return { value: bundle, ...usage };
        },
      });

      if (cacheResult.cached) {
        console.log(
          `[AI cache HIT] captions range=${cleanRange} saved ~${cacheResult.tokensSaved} tokens`
        );
      }

      res.json({
        ...cacheResult.value,
        cached: cacheResult.cached,
        tokensSaved: cacheResult.tokensSaved,
      });
    } catch (error) {
      const parsedErr = parseGeminiErrorInfo(error);
      const status =
        parsedErr.status >= 400 && parsedErr.status < 600 ? parsedErr.status : 500;
      console.error('[POST /api/ai/captions]', parsedErr.status, parsedErr.message);
      res.status(status).json({ error: parsedErr.message });
    }
  });

  // 3. Local Video / Audio Transcription
  app.post('/api/ai/transcribe', async (req, res) => {
    try {
      const { mediaBase64, mimeType, offsetSeconds, durationSeconds, filename, bypassCache } = req.body as {
        mediaBase64?: string;
        mimeType?: string;
        offsetSeconds?: number;
        durationSeconds?: number;
        filename?: string;
        bypassCache?: boolean;
      };

      const cleanBase64 = (mediaBase64 ?? '').trim();
      const cleanMime = (mimeType ?? '').trim().toLowerCase();

      if (!cleanBase64) {
        res.status(400).json({
          error: 'Missing media payload for transcription.',
        });
        return;
      }

      if (!cleanMime.startsWith('audio/') && !cleanMime.startsWith('video/')) {
        res.status(400).json({
          error: 'Unsupported media MIME type. Expected an audio/* or video/* payload.',
        });
        return;
      }

      const startSec = Math.max(0, Number(offsetSeconds) || 0);
      const durSec =
        typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0
          ? durationSeconds
          : undefined;
      const ai = getAiClient();
      const audioAi = getAudioAiClient();
      const result = await transcribeMediaSegment({
        ai,
        audioAi,
        mediaBase64: cleanBase64,
        mimeType: cleanMime,
        offsetSeconds: startSec,
        durationSeconds: durSec,
        filename,
        bypassCache: Boolean(bypassCache),
      });

      res.json(result);
    } catch (error) {
      const parsedErr = parseGeminiErrorInfo(error);
      const status =
        parsedErr.status >= 400 && parsedErr.status < 600 ? parsedErr.status : 500;
      console.error('[POST /api/ai/transcribe]', parsedErr.status, parsedErr.message);
      res.status(status).json({ error: parsedErr.message });
    }
  });

  // 4. Local Disk Path -> ffmpeg Chunked Audio Extraction + SSE Transcription
  app.post('/api/ai/transcribe-disk', async (req, res) => {
    const { diskPath, fresh } = req.body as { diskPath?: string; fresh?: boolean };

    const pathCheck = resolveConfinedLocalMediaPath(diskPath ?? '', {
      homeDir: os.homedir(),
      cwd: process.cwd(),
      envRoots: process.env.LOCAL_MEDIA_ROOTS,
    });

    if (!pathCheck.ok) {
      res.status(400).json({ error: pathCheck.error });
      return;
    }

    let realPath: string;
    let fileSizeBytes = 0;
    let fileMtimeMs = 0;
    try {
      const stat = fs.statSync(pathCheck.resolvedPath);
      if (!stat.isFile()) {
        res.status(400).json({
          error: `"${pathCheck.resolvedPath}" is a directory, not a media file.`,
        });
        return;
      }
      fileSizeBytes = stat.size;
      fileMtimeMs = stat.mtimeMs;
      realPath = fs.realpathSync(pathCheck.resolvedPath);
      if (!isPathInsideRoots(realPath, pathCheck.allowedRoots)) {
        res.status(403).json({
          error: 'Resolved file path escapes allowed local media directories.',
        });
        return;
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        res.status(404).json({
          error: `File not found on this server at "${pathCheck.resolvedPath}". If you are using the cloud browser preview, the server cannot read your local drive — run the app locally or export an MP3/WAV/M4A audio file to upload in preview.`,
        });
        return;
      }
      res.status(400).json({
        error: `Could not access "${pathCheck.resolvedPath}".`,
      });
      return;
    }

    let ai: GoogleGenAI;
    let audioAi: GoogleGenAI;
    try {
      ai = getAiClient();
      audioAi = getAudioAiClient();
    } catch (err) {
      const parsedErr = parseGeminiErrorInfo(err);
      res.status(500).json({ error: parsedErr.message });
      return;
    }

    try {
      await execFileAsync('ffmpeg', ['-version']);
    } catch {
      res.status(500).json({
        error:
          'ffmpeg was not found on this server. Install ffmpeg (for example: brew install ffmpeg) and restart the server.',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vss-audio-'));
    const filename = path.basename(realPath);
    const fingerprint = buildDiskFingerprint({
      realPath,
      sizeBytes: fileSizeBytes,
      mtimeMs: fileMtimeMs,
      chunkDurationSeconds: DISK_CHUNK_SECONDS,
    });

    if (fresh) {
      clearServerDiskCheckpoint(fingerprint);
    }

    try {
      const existingCheckpoint = fresh ? null : loadServerDiskCheckpoint(fingerprint);
      if (
        existingCheckpoint &&
        existingCheckpoint.totalChunks > 0 &&
        computeRemainingChunkIndices(
          existingCheckpoint.totalChunks,
          existingCheckpoint.completedChunks
        ).length === 0
      ) {
        const cachedTranscript = buildTranscriptFromChunks(
          existingCheckpoint.completedChunks,
          existingCheckpoint.totalChunks
        );
        if (cachedTranscript) {
          sendEvent('progress', {
            stage: 'transcribing',
            progress: computeChunkedTranscriptionProgress({ phase: 'analyzing' }),
            message: `Restored complete transcript (${existingCheckpoint.totalChunks} chunks) from checkpoint.`,
          });
          sendEvent('complete', {
            transcript: cachedTranscript,
            totalChunks: existingCheckpoint.totalChunks,
            progress: computeChunkedTranscriptionProgress({ phase: 'analyzing' }),
          });
          clearServerDiskCheckpoint(fingerprint);
          return;
        }
      }

      sendEvent('progress', {
        stage: 'extracting',
        progress: computeChunkedTranscriptionProgress({ phase: 'extracting' }),
        message: `Extracting compact 16 kHz audio chunks from "${filename}" with ffmpeg...`,
      });

      let chunkMimeType: 'audio/mp3' | 'audio/wav' = 'audio/mp3';
      const mp3Pattern = path.join(tmpDir, 'chunk_%04d.mp3');
      const wavPattern = path.join(tmpDir, 'chunk_%04d.wav');
      try {
        try {
          await execFileAsync(
            'ffmpeg',
            [
              '-y',
              '-i',
              realPath,
              '-vn',
              '-ac',
              '1',
              '-ar',
              '16000',
              '-f',
              'segment',
              '-segment_time',
              String(DISK_CHUNK_SECONDS),
              '-reset_timestamps',
              '1',
              '-c:a',
              'libmp3lame',
              '-b:a',
              '24k',
              mp3Pattern,
            ],
            { maxBuffer: 10 * 1024 * 1024 }
          );
        } catch (mp3Err) {
          const mp3Stderr = (mp3Err as { stderr?: string })?.stderr ?? '';
          if (mp3Stderr.includes('does not contain any stream')) {
            throw mp3Err;
          }
          // Fallback to uncompressed PCM WAV if libmp3lame is unavailable on host
          for (const stale of fs.readdirSync(tmpDir)) {
            fs.rmSync(path.join(tmpDir, stale), { force: true });
          }
          chunkMimeType = 'audio/wav';
          await execFileAsync(
            'ffmpeg',
            [
              '-y',
              '-i',
              realPath,
              '-vn',
              '-ac',
              '1',
              '-ar',
              '16000',
              '-f',
              'segment',
              '-segment_time',
              String(DISK_CHUNK_SECONDS),
              '-reset_timestamps',
              '1',
              '-c:a',
              'pcm_s16le',
              wavPattern,
            ],
            { maxBuffer: 10 * 1024 * 1024 }
          );
        }
      } catch (ffmpegErr) {
        const stderr = (ffmpegErr as { stderr?: string })?.stderr ?? '';
        if (stderr.includes('does not contain any stream')) {
          throw new Error(`No audio track found inside "${filename}".`);
        }
        throw new Error(
          `ffmpeg failed to extract audio from "${filename}". Verify the file is a valid media container.`
        );
      }

      if (clientClosed) return;

      const ext = chunkMimeType === 'audio/mp3' ? '.mp3' : '.wav';
      const chunkFiles = fs
        .readdirSync(tmpDir)
        .filter((f) => f.startsWith('chunk_') && f.endsWith(ext))
        .sort();

      if (chunkFiles.length === 0) {
        throw new Error(`ffmpeg produced no audio segments for "${filename}".`);
      }

      const totalChunks = chunkFiles.length;
      // Measure true decoded duration of every chunk with ffprobe so cumulative
      // startSeconds never drift due to MP3 frame or keyframe rounding.
      const chunkDurations: number[] = [];
      const chunkStarts: number[] = [];
      let runningStart = 0;
      for (const cf of chunkFiles) {
        const dur = await probeAudioDurationSeconds(
          path.join(tmpDir, cf),
          DISK_CHUNK_SECONDS
        );
        chunkStarts.push(Math.round(runningStart * 100) / 100);
        chunkDurations.push(Math.round(dur * 100) / 100);
        runningStart += dur;
      }

      const serverCp: ServerDiskCheckpoint =
        existingCheckpoint && existingCheckpoint.totalChunks === totalChunks
          ? {
              ...existingCheckpoint,
              completedChunks: { ...existingCheckpoint.completedChunks },
            }
          : {
              fingerprint,
              realPath,
              sizeBytes: fileSizeBytes,
              mtimeMs: fileMtimeMs,
              chunkDurationSeconds: DISK_CHUNK_SECONDS,
              totalChunks,
              completedChunks: {},
              updatedAt: new Date().toISOString(),
            };

      const transcriptParts = new Array<string>(totalChunks).fill('');
      for (const [k, text] of Object.entries(serverCp.completedChunks)) {
        const idx = Number.parseInt(k, 10);
        if (!Number.isNaN(idx) && idx >= 0 && idx < totalChunks) {
          transcriptParts[idx] = text;
        }
      }

      const missingIndices = computeRemainingChunkIndices(
        totalChunks,
        serverCp.completedChunks
      );
      let completedCount = totalChunks - missingIndices.length;

      if (completedCount > 0) {
        sendEvent('chunk', {
          chunkIndex: completedCount,
          totalChunks,
          startSeconds: 0,
          progress: computeChunkedTranscriptionProgress({
            phase: 'transcribing',
            chunkIndex: completedCount,
            totalChunks,
          }),
          text: '',
          transcriptSoFar: transcriptParts.filter(Boolean).join('\n'),
        });
      }

      sendEvent('progress', {
        stage: 'transcribing',
        chunkIndex: Math.min(totalChunks, completedCount + 1),
        totalChunks,
        startSeconds: 0,
        progress: computeChunkedTranscriptionProgress({
          phase: 'transcribing',
          chunkIndex: completedCount,
          totalChunks,
        }),
        message:
          completedCount > 0
            ? `Resuming from checkpoint (${completedCount}/${totalChunks} done, ${missingIndices.length} remaining)...`
            : `Transcribing ${totalChunks} anchored ${DISK_CHUNK_SECONDS}s audio chunk${totalChunks === 1 ? '' : 's'} (${Math.min(TRANSCRIPTION_CONCURRENCY, totalChunks)}x parallel)...`,
      });

      await runWithConcurrency(
        missingIndices,
        TRANSCRIPTION_CONCURRENCY,
        async (i) => {
          if (clientClosed) return;

          const startSeconds = chunkStarts[i] ?? i * DISK_CHUNK_SECONDS;
          const durationSeconds = chunkDurations[i] ?? DISK_CHUNK_SECONDS;
          const chunkPath = path.join(tmpDir, chunkFiles[i]);
          const mediaBase64 = fs.readFileSync(chunkPath).toString('base64');

          const { transcript: segmentText } = await transcribeMediaSegment({
            ai,
            audioAi,
            mediaBase64,
            mimeType: chunkMimeType,
            offsetSeconds: startSeconds,
            durationSeconds,
            filename,
            bypassCache: Boolean(fresh),
            onRetry: (note) => {
              if (clientClosed) return;
              sendEvent('progress', {
                stage: 'transcribing',
                chunkIndex: Math.min(totalChunks, completedCount + 1),
                totalChunks,
                startSeconds,
                progress: computeChunkedTranscriptionProgress({
                  phase: 'transcribing',
                  chunkIndex: completedCount,
                  totalChunks,
                }),
                message: `Chunk ${i + 1}/${totalChunks}: ${note}`,
              });
            },
          });

          if (clientClosed) return;

          serverCp.completedChunks[i] = segmentText;
          saveServerDiskCheckpoint(serverCp);

          completedCount += 1;
          if (segmentText) {
            transcriptParts[i] = segmentText;
          }

          const progress = computeChunkedTranscriptionProgress({
            phase: 'transcribing',
            chunkIndex: completedCount,
            totalChunks,
          });
          const transcriptSoFar = transcriptParts.filter(Boolean).join('\n');

          if (segmentText) {
            sendEvent('chunk', {
              chunkIndex: completedCount,
              rawChunkIndex: i,
              totalChunks,
              startSeconds,
              progress,
              text: segmentText,
              transcriptSoFar,
            });
          } else {
            sendEvent('progress', {
              stage: 'transcribing',
              chunkIndex: completedCount,
              rawChunkIndex: i,
              totalChunks,
              startSeconds,
              progress,
              message: `Completed chunk ${completedCount}/${totalChunks}...`,
            });
          }
        }
      );

      if (clientClosed) return;

      const fullTranscript = transcriptParts.filter(Boolean).join('\n').trim();
      if (!fullTranscript) {
        sendEvent('error', {
          error: `No spoken dialogue was detected in "${filename}".`,
        });
      } else {
        sendEvent('complete', {
          transcript: fullTranscript,
          totalChunks,
          progress: computeChunkedTranscriptionProgress({ phase: 'analyzing' }),
        });
        clearServerDiskCheckpoint(fingerprint);
      }
    } catch (error) {
      const parsedErr = parseGeminiErrorInfo(error);
      console.error(
        '[POST /api/ai/transcribe-disk]',
        parsedErr.status,
        parsedErr.message
      );
      sendEvent('error', { error: parsedErr.message });
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Viral Shorts Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
