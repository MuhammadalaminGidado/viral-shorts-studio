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
  compactTranscriptForAnalysis,
  extractTranscriptForRange,
  normalizeRangeSrt,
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
const DISK_CHUNK_SECONDS = 300;
const TRANSCRIPTION_CONCURRENCY = 3;

const aiTokenCache = new AiTokenCache();
const ANALYZE_CACHE_VERSION = 'analyze-v3';
const CAPTIONS_CACHE_VERSION = 'captions-v4';
const TRANSCRIBE_CACHE_VERSION = 'transcribe-v2';

function formatOffsetTag(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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
  filename?: string;
  bypassCache?: boolean;
  onRetry?: (note: string) => void;
}): Promise<{ transcript: string; cached: boolean; tokensSaved: number }> {
  const startSec = Math.max(0, Math.floor(params.offsetSeconds || 0));
  const offsetTag = formatOffsetTag(startSec);

  // Static instructions kept identical across segments to maximize implicit prefix caching.
  const staticTranscriptionInstruction = `You are a precise verbatim speech transcriber for long-form video editing.
Transcribe all spoken dialogue cleanly into timestamped lines formatted strictly as:
[MM:SS] Speaker: Spoken dialogue

Rules:
- Always start timestamps from the provided segment start offset. Add elapsed seconds within this segment to that start offset.
- Keep each line concise (1-2 sentences or natural pause) so a clip editor can pinpoint exact 15-55s moments.
- Distinguish speakers cleanly (e.g. Host, Guest, Speaker 1) when multiple voices are present.
- If a segment contains only silence or non-speech music, return an empty string.
- Output plain transcript lines only — no markdown fences, summaries, or commentary.`;

  const promptText = [
    params.filename ? `Source Filename: ${params.filename}` : '',
    `Segment Start Timestamp Offset: ${offsetTag} (${startSec} seconds into the full video).`,
    'Transcribe the spoken dialogue in this media segment with accurate [MM:SS] timestamps.',
  ]
    .filter(Boolean)
    .join('\n');

  const cacheKey = buildAiCacheKey({
    namespace: 'transcribe',
    version: TRANSCRIBE_CACHE_VERSION,
    payload: {
      mimeType: params.mimeType,
      offsetSeconds: startSec,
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

      const transcript = (interaction.output_text ?? '').trim();
      const approxAudioTokens = Math.max(
        50,
        Math.ceil((params.mediaBase64.length * 0.75) / 160)
      );
      const usage = extractInteractionTokens(
        interaction,
        `${staticTranscriptionInstruction}\n${promptText}`,
        transcript
      );
      return {
        value: transcript,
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

  // 1. Viral Clip Discovery ("Clip Caption Analyst")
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

      const systemInstruction = `You are "Clip Caption Analyst", an elite YouTube Shorts retention editor.
Analyze the provided long-form video transcript (and/or URL context) and identify up to 10 high-retention viral moments suited for 9:16 vertical Shorts.

Strict requirements:
- Each moment MUST be between 15 and 55 seconds long.
- Provide exact "MM:SS-MM:SS" range matching timestamps in the transcript (or realistic timestamps if only URL/notes are provided).
- Rank moments from 1 (highest viral potential) to N, with viralScore from 0 to 100.
- transcriptExcerpt: copy the key verbatim spoken lines from inside ONLY that exact "MM:SS-MM:SS" range.
- title: concise YouTube Shorts title (under 60 characters) strictly grounded in what is actually said in transcriptExcerpt for that exact range. NEVER invent claims, exaggerate beyond the dialogue, use a generic full-video title, or reference topics spoken outside that window.
- hookMechanism: concise explanation (1-2 sentences) of the psychological retention trigger (curiosity gap, contrarian claim, high-stakes confession, pattern interrupt, etc.).
- hookCaption: a spoiler-free 3 to 8 word opening hook burned onto the 3.0s still-image intro before dialogue starts, matching the actual subject of that clip. NEVER spoil the punchline or reference other segments.
- tagline: a punchy 1-sentence editorial tagline (10 to 20 words) summarizing why this specific moment matters and grabs viewers, distinct from both title and hookCaption and faithful to transcriptExcerpt.`;

      const promptParts = [
        cleanTitle ? `Project Title: ${cleanTitle}` : '',
        cleanUrl ? `YouTube URL: ${cleanUrl}` : '',
        cleanTranscript ? `Transcript:\n${cleanTranscript}` : 'No raw transcript provided; infer high-retention segment structure from the title and URL.',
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
          const { result: interaction } = await withGeminiModelRetry({
            models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
            run: (model) =>
              ai.interactions.create({
                model,
                input: promptParts,
                system_instruction: systemInstruction,
                generation_config: { thinking_level: 'medium' },
                store: false,
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: {
                    type: 'object',
                    properties: {
                      clips: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            rank: { type: 'integer' },
                            title: { type: 'string' },
                            tagline: { type: 'string' },
                            range: { type: 'string' },
                            duration: { type: 'integer' },
                            viralScore: { type: 'integer' },
                            hookMechanism: { type: 'string' },
                            hookCaption: { type: 'string' },
                            transcriptExcerpt: { type: 'string' },
                          },
                          required: [
                            'rank',
                            'title',
                            'tagline',
                            'range',
                            'duration',
                            'viralScore',
                            'hookMechanism',
                            'hookCaption',
                            'transcriptExcerpt',
                          ],
                        },
                      },
                    },
                    required: ['clips'],
                  },
                },
              }),
          });

          const raw = interaction.output_text?.trim() || '{"clips":[]}';
          const parsed = JSON.parse(raw) as {
            clips?: Array<{
              rank: number;
              title: string;
              tagline?: string;
              range: string;
              duration: number;
              viralScore: number;
              hookMechanism: string;
              hookCaption: string;
              transcriptExcerpt?: string;
            }>;
          };

          const clips = (parsed.clips ?? []).slice(0, 10).map((clip, idx) => ({
            id: `clip-${Date.now()}-${idx + 1}`,
            rank: clip.rank || idx + 1,
            title: clip.title,
            tagline: (clip.tagline ?? '').trim() || clip.hookCaption,
            range: clip.range,
            duration: Math.max(15, Math.min(55, Math.round(clip.duration || 30))),
            viralScore: Math.max(0, Math.min(100, Math.round(clip.viralScore || 80))),
            hookMechanism: clip.hookMechanism,
            hookCaption: clip.hookCaption,
            transcriptExcerpt: clip.transcriptExcerpt ?? '',
          }));

          const usage = extractInteractionTokens(
            interaction,
            `${systemInstruction}\n${promptParts}`,
            raw
          );
          return { value: clips, ...usage };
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
      const rangeMatch = extractTranscriptForRange(
        transcriptContext,
        cleanRange,
        effectivePad,
        3000
      );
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
      const { mediaBase64, mimeType, offsetSeconds, filename, bypassCache } = req.body as {
        mediaBase64?: string;
        mimeType?: string;
        offsetSeconds?: number;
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

      const startSec = Math.max(0, Math.floor(Number(offsetSeconds) || 0));
      const ai = getAiClient();
      const audioAi = getAudioAiClient();
      const result = await transcribeMediaSegment({
        ai,
        audioAi,
        mediaBase64: cleanBase64,
        mimeType: cleanMime,
        offsetSeconds: startSec,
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
            : `Transcribing ${totalChunks} audio chunk${totalChunks === 1 ? '' : 's'} (${Math.min(TRANSCRIPTION_CONCURRENCY, totalChunks)}x parallel)...`,
      });

      await runWithConcurrency(
        missingIndices,
        TRANSCRIPTION_CONCURRENCY,
        async (i) => {
          if (clientClosed) return;

          const startSeconds = i * DISK_CHUNK_SECONDS;
          const chunkPath = path.join(tmpDir, chunkFiles[i]);
          const mediaBase64 = fs.readFileSync(chunkPath).toString('base64');

          const { transcript: segmentText } = await transcribeMediaSegment({
            ai,
            audioAi,
            mediaBase64,
            mimeType: chunkMimeType,
            offsetSeconds: startSeconds,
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
