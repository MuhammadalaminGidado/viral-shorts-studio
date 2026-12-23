import type {
  AnalyzeClipsRequest,
  AssetCategory,
  AssetItem,
  AssetScope,
  ClipCaptionBundle,
  CreateProjectRequest,
  DownloadPreviewInfo,
  DownloadRequest,
  GenerateCaptionsRequest,
  LocalSourceUploadRequest,
  ProjectData,
  ProjectSummary,
  RenderConfig,
  RenderJob,
  SourceVideo,
  ThumbnailDimensions,
  ThumbnailSource,
  ViralClip,
} from '../types/studio';
import {
  THUMBNAIL_DIMENSIONS,
  extractBrowserVideoFrame,
  getClipThumbnailTimestampSeconds,
  normalizeImageUrlToJpeg,
  resolveRunnerMediaUrl,
  type ThumbnailAspect,
} from '../utils/analysisThumbnail';
import { extractMediaForTranscription } from '../utils/audioExtractor';
import {
  computeChunkedTranscriptionProgress,
  type ProgressUpdate,
} from '../utils/processProgress';
import { runWithConcurrency } from '../utils/asyncPool';
import {
  buildTranscriptFromChunks,
  computeRemainingChunkIndices,
  createInitialCheckpoint,
  loadTranscriptionCheckpoint,
  saveTranscriptionCheckpoint,
} from '../utils/transcriptionCheckpoint';
import { localFileRegistry } from './localFileRegistry';
import { mockLocalStore } from './mockLocalStore';

export const DEFAULT_LOCAL_API_URL =
  import.meta.env.VITE_LOCAL_API_URL || 'http://127.0.0.1:8000';

export interface RunnerConfig {
  mockMode: boolean;
  localApiUrl: string;
}

export class ApiRequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const errBody = (await response.json()) as { error?: string; detail?: string };
      message = errBody.error || errBody.detail || message;
    } catch {
      // Ignore parse error
    }
    throw new ApiRequestError(message, response.status);
  }
  return (await response.json()) as T;
}

function uploadFormDataWithProgress<T>(
  url: string,
  formData: FormData,
  onProgress?: (update: ProgressUpdate) => void,
  label: string = 'Uploading file to local runner...'
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(92, Math.max(5, Math.round((event.loaded / event.total) * 92)));
        onProgress?.({
          progress: pct,
          stage: `${label} (${pct}%)`,
        });
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          onProgress?.({ progress: 96, stage: 'Processing media & generating thumbnail...' });
          resolve(JSON.parse(xhr.responseText) as T);
        } catch {
          reject(new ApiRequestError('Invalid JSON response from server', xhr.status));
        }
        return;
      }

      let message = `Request failed (${xhr.status})`;
      try {
        const errBody = JSON.parse(xhr.responseText) as { error?: string; detail?: string };
        message = errBody.error || errBody.detail || message;
      } catch {
        // Ignore parse error
      }
      reject(new ApiRequestError(message, xhr.status));
    };

    xhr.onerror = () => {
      reject(new ApiRequestError('Network error while uploading file.', 0));
    };

    xhr.send(formData);
  });
}

function normalizeSourceVideoUrls(source: SourceVideo, localApiUrl: string): SourceVideo {
  return {
    ...source,
    thumbnailUrl: resolveRunnerMediaUrl(source.thumbnailUrl, localApiUrl),
    localPreviewUrl: source.localPreviewUrl
      ? resolveRunnerMediaUrl(source.localPreviewUrl, localApiUrl)
      : source.localPreviewUrl,
  };
}

function normalizeAssetUrls(asset: AssetItem, localApiUrl: string): AssetItem {
  return {
    ...asset,
    previewUrl: resolveRunnerMediaUrl(asset.previewUrl, localApiUrl),
  };
}

function normalizeProjectSummaryUrls(
  summary: ProjectSummary,
  localApiUrl: string
): ProjectSummary {
  return {
    ...summary,
    thumbnailUrl: resolveRunnerMediaUrl(summary.thumbnailUrl, localApiUrl),
  };
}

function normalizeProjectDataUrls(project: ProjectData, localApiUrl: string): ProjectData {
  return {
    ...project,
    thumbnailUrl: resolveRunnerMediaUrl(project.thumbnailUrl, localApiUrl),
    sources: project.sources.map((s) => normalizeSourceVideoUrls(s, localApiUrl)),
    analyzedClips: project.analyzedClips.map((c) => ({
      ...c,
      thumbnailUrl: c.thumbnailUrl
        ? resolveRunnerMediaUrl(c.thumbnailUrl, localApiUrl)
        : c.thumbnailUrl,
    })),
    assets: project.assets.map((a) => normalizeAssetUrls(a, localApiUrl)),
    outputs: project.outputs.map((o) => ({
      ...o,
      thumbnailUrl: resolveRunnerMediaUrl(o.thumbnailUrl, localApiUrl),
      videoUrl: o.videoUrl ? resolveRunnerMediaUrl(o.videoUrl, localApiUrl) : o.videoUrl,
    })),
    savedRenderConfig: {
      ...project.savedRenderConfig,
      thumbnailUrl: project.savedRenderConfig.thumbnailUrl
        ? resolveRunnerMediaUrl(project.savedRenderConfig.thumbnailUrl, localApiUrl)
        : project.savedRenderConfig.thumbnailUrl,
    },
  };
}

export const studioApi = {
  async listProjects(cfg: RunnerConfig): Promise<ProjectSummary[]> {
    if (cfg.mockMode) {
      return mockLocalStore.listProjects();
    }
    const list = await fetchJson<ProjectSummary[]>(`${cfg.localApiUrl}/api/projects`);
    return list.map((p) => normalizeProjectSummaryUrls(p, cfg.localApiUrl));
  },

  async getProject(id: string, cfg: RunnerConfig): Promise<ProjectData> {
    if (cfg.mockMode) {
      const found = mockLocalStore.getProject(id);
      if (!found) throw new Error(`Project "${id}" not found.`);
      return found;
    }
    const data = await fetchJson<ProjectData>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(id)}`
    );
    return normalizeProjectDataUrls(data, cfg.localApiUrl);
  },

  async createProject(req: CreateProjectRequest, cfg: RunnerConfig): Promise<ProjectData> {
    if (cfg.mockMode) {
      return mockLocalStore.createProject(req);
    }
    return fetchJson<ProjectData>(`${cfg.localApiUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
  },

  async previewDownload(
    projectId: string,
    req: DownloadRequest,
    cfg: RunnerConfig
  ): Promise<DownloadPreviewInfo> {
    if (cfg.mockMode) {
      await new Promise((r) => setTimeout(r, 180));
      return mockLocalStore.previewDownload(projectId, req);
    }
    return fetchJson<DownloadPreviewInfo>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/download/preview`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      }
    );
  },

  async downloadVideo(
    projectId: string,
    req: DownloadRequest,
    cfg: RunnerConfig
  ): Promise<SourceVideo> {
    if (cfg.mockMode) {
      await new Promise((r) => setTimeout(r, 450));
      return mockLocalStore.downloadVideo(projectId, req);
    }
    const video = await fetchJson<SourceVideo>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/download`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      }
    );
    return normalizeSourceVideoUrls(video, cfg.localApiUrl);
  },

  async uploadLocalSource(
    projectId: string,
    req: LocalSourceUploadRequest,
    cfg: RunnerConfig,
    onProgress?: (update: ProgressUpdate) => void
  ): Promise<SourceVideo> {
    if (cfg.mockMode) {
      onProgress?.({ progress: 35, stage: 'Staging source metadata...' });
      await new Promise((r) => setTimeout(r, 300));
      onProgress?.({ progress: 85, stage: 'Writing project source entry...' });
      const video = mockLocalStore.uploadLocalSource(projectId, req);
      if (req.file) {
        localFileRegistry.set(video.id, req.file);
      }
      onProgress?.({ progress: 100, stage: 'Source video ready' });
      return video;
    }

    const cleanDiskPath = req.localDiskPath?.trim();
    if (cleanDiskPath) {
      onProgress?.({
        progress: 40,
        stage: 'Linking disk file & probing resolution with ffprobe...',
      });
      const video = await fetchJson<SourceVideo>(
        `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/source/link`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            diskPath: cleanDiskPath,
            filename: req.filename || undefined,
          }),
        }
      );
      if (req.file) {
        localFileRegistry.set(video.id, req.file);
      }
      onProgress?.({ progress: 100, stage: 'Disk source linked' });
      return normalizeSourceVideoUrls(video, cfg.localApiUrl);
    }

    if (!req.file) {
      throw new Error('Select a local video file or provide a Local Disk Path.');
    }

    const formData = new FormData();
    formData.append('file', req.file);
    formData.append('filename', req.filename);
    formData.append('resolution', req.resolution);
    formData.append('quality', req.quality);
    formData.append('durationSeconds', String(req.durationSeconds));

    onProgress?.({ progress: 8, stage: `Uploading ${req.filename} to source/...` });
    const video = await uploadFormDataWithProgress<SourceVideo>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/source/upload`,
      formData,
      onProgress,
      `Uploading ${req.filename}`
    );
    localFileRegistry.set(video.id, req.file);
    onProgress?.({ progress: 100, stage: 'Source upload complete' });
    return normalizeSourceVideoUrls(video, cfg.localApiUrl);
  },

  async updateSourceDiskPath(
    projectId: string,
    sourceVideoId: string,
    localDiskPath: string,
    cfg: RunnerConfig
  ): Promise<void> {
    if (cfg.mockMode) {
      mockLocalStore.updateSourceDiskPath(projectId, sourceVideoId, localDiskPath);
      return;
    }
    await fetchJson<void>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceVideoId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localDiskPath }),
      }
    );
  },

  async listAssets(
    projectId: string,
    cfg: RunnerConfig
  ): Promise<{ projectAssets: AssetItem[]; sharedAssets: AssetItem[] }> {
    if (cfg.mockMode) {
      return mockLocalStore.listAssets(projectId);
    }
    const res = await fetchJson<{ projectAssets: AssetItem[]; sharedAssets: AssetItem[] }>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/assets`
    );
    return {
      projectAssets: res.projectAssets.map((a) => normalizeAssetUrls(a, cfg.localApiUrl)),
      sharedAssets: res.sharedAssets.map((a) => normalizeAssetUrls(a, cfg.localApiUrl)),
    };
  },

  async uploadAsset(
    projectId: string,
    payload: {
      file: File;
      name: string;
      category: AssetCategory;
      scope: AssetScope;
      previewDataUrl: string;
    },
    cfg: RunnerConfig,
    onProgress?: (update: ProgressUpdate) => void
  ): Promise<AssetItem> {
    if (cfg.mockMode) {
      onProgress?.({ progress: 40, stage: `Preparing ${payload.file.name}...` });
      await new Promise((r) => setTimeout(r, 250));
      onProgress?.({ progress: 85, stage: 'Saving asset metadata & thumbnail...' });
      const item = mockLocalStore.uploadAsset(projectId, {
        name: payload.name,
        originalFilename: payload.file.name,
        category: payload.category,
        scope: payload.scope,
        previewUrl: payload.previewDataUrl,
        mimeType: payload.file.type || 'application/octet-stream',
        sizeBytes: payload.file.size,
      });
      onProgress?.({ progress: 100, stage: 'Asset uploaded' });
      return item;
    }

    const formData = new FormData();
    formData.append('file', payload.file);
    formData.append('name', payload.name);
    formData.append('category', payload.category);
    formData.append('scope', payload.scope);

    onProgress?.({ progress: 8, stage: `Uploading ${payload.file.name}...` });
    const item = await uploadFormDataWithProgress<AssetItem>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/assets`,
      formData,
      onProgress,
      `Uploading ${payload.file.name}`
    );
    onProgress?.({ progress: 100, stage: 'Asset uploaded' });
    return normalizeAssetUrls(item, cfg.localApiUrl);
  },

  async deleteAsset(projectId: string, assetId: string, cfg: RunnerConfig): Promise<void> {
    if (cfg.mockMode) {
      mockLocalStore.deleteAsset(projectId, assetId);
      return;
    }
    await fetchJson<void>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}`,
      { method: 'DELETE' }
    );
  },

  async saveCaptions(
    projectId: string,
    bundle: ClipCaptionBundle,
    cfg: RunnerConfig
  ): Promise<ClipCaptionBundle> {
    if (cfg.mockMode) {
      return mockLocalStore.saveCaptions(projectId, bundle);
    }
    return fetchJson<ClipCaptionBundle>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/captions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bundle),
      }
    );
  },

  async saveTranscript(
    projectId: string,
    transcript: string,
    cfg: RunnerConfig
  ): Promise<{ transcriptPath?: string }> {
    if (cfg.mockMode) {
      mockLocalStore.updateProjectData(projectId, (p) => ({
        ...p,
        transcript,
        transcriptPath: transcript.trim() ? 'captions/transcript.txt' : p.transcriptPath,
      }));
      return {
        transcriptPath: transcript.trim() ? 'captions/transcript.txt' : undefined,
      };
    }
    try {
      const res = await fetchJson<{ ok: boolean; transcriptPath?: string }>(
        `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/transcript`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transcript }),
        }
      );
      return { transcriptPath: res.transcriptPath };
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 404 && err.message === 'Not Found') {
        return {};
      }
      throw err;
    }
  },

  async saveProjectAnalysis(
    projectId: string,
    transcript: string,
    clips: ViralClip[],
    cfg: RunnerConfig
  ): Promise<void> {
    if (cfg.mockMode) {
      mockLocalStore.updateProjectData(projectId, (p) => ({
        ...p,
        transcript,
        analyzedClips: clips,
        transcriptPath: transcript.trim() ? 'captions/transcript.txt' : p.transcriptPath,
        viralMomentsJsonPath: 'captions/viral_moments.json',
        viralMomentsMdPath: 'captions/viral_moments.md',
      }));
      return;
    }
    try {
      await fetchJson<{ ok: boolean }>(
        `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/analysis`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transcript, analyzedClips: clips }),
        }
      );
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 404 && err.message === 'Not Found') {
        return;
      }
      throw err;
    }
  },

  async generateClipThumbnail(
    projectId: string,
    req: {
      clipId: string;
      range: string;
      sourceVideoId?: string;
      diskPath?: string;
      fallbackThumbnailUrl?: string;
      timestampSeconds?: number;
      aspect?: ThumbnailAspect;
      thumbnailSource?: ThumbnailSource;
      customImageDataUrl?: string;
    },
    cfg: RunnerConfig
  ): Promise<{
    clipId: string;
    thumbnailUrl: string;
    thumbnailPath?: string;
    thumbnailTimestamp: number;
    thumbnailSource: ThumbnailSource;
    thumbnailDimensions: ThumbnailDimensions;
  }> {
    const aspect: ThumbnailAspect = req.aspect ?? '16:9';
    const thumbnailSource: ThumbnailSource = req.customImageDataUrl
      ? 'upload'
      : req.thumbnailSource ?? (req.timestampSeconds != null ? 'custom-timestamp' : 'start');
    const timestampSeconds =
      req.timestampSeconds != null && Number.isFinite(req.timestampSeconds) && req.timestampSeconds >= 0
        ? Math.round(req.timestampSeconds * 100) / 100
        : getClipThumbnailTimestampSeconds(req.range);

    if (!cfg.mockMode) {
      const res = await fetchJson<{
        clipId: string;
        thumbnailUrl: string;
        thumbnailPath?: string;
        thumbnailTimestamp: number;
        thumbnailSource?: ThumbnailSource;
        thumbnailDimensions?: ThumbnailDimensions;
      }>(
        `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/analysis/thumbnail`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clipId: req.clipId,
            range: req.range,
            sourceVideoId: req.sourceVideoId || undefined,
            diskPath: req.diskPath?.trim() || undefined,
            timestampSeconds,
            aspect,
            thumbnailSource,
            customImageDataUrl: req.customImageDataUrl || undefined,
          }),
        }
      );
      return {
        clipId: res.clipId,
        thumbnailUrl: resolveRunnerMediaUrl(res.thumbnailUrl, cfg.localApiUrl),
        thumbnailPath: res.thumbnailPath,
        thumbnailTimestamp: res.thumbnailTimestamp,
        thumbnailSource: res.thumbnailSource ?? thumbnailSource,
        thumbnailDimensions: res.thumbnailDimensions ?? THUMBNAIL_DIMENSIONS[aspect],
      };
    }

    let thumbnailUrl = '';
    let effectiveTimestamp = timestampSeconds;
    let thumbnailDimensions: ThumbnailDimensions = THUMBNAIL_DIMENSIONS[aspect];

    if (req.customImageDataUrl) {
      thumbnailUrl = req.customImageDataUrl;
    } else {
      const candidateFile =
        (req.sourceVideoId ? localFileRegistry.get(req.sourceVideoId) : undefined) ??
        localFileRegistry.get(`adhoc-${projectId}`);

      if (
        candidateFile &&
        (candidateFile.type.startsWith('video/') ||
          /\.(mp4|mov|mkv|webm|m4v)$/i.test(candidateFile.name))
      ) {
        const extracted = await extractBrowserVideoFrame(
          candidateFile,
          timestampSeconds,
          aspect
        );
        thumbnailUrl = extracted.dataUrl;
        thumbnailDimensions = extracted.dimensions;
        effectiveTimestamp = extracted.timestampSeconds;
      } else {
        await new Promise((resolve) => setTimeout(resolve, 260));
        const project = mockLocalStore.getProject(projectId);
        const matchedSource =
          project?.sources.find((s) => s.id === req.sourceVideoId) ?? project?.sources[0];
        const fallbackUrl =
          req.fallbackThumbnailUrl ||
          matchedSource?.thumbnailUrl ||
          project?.thumbnailUrl ||
          '';
        if (fallbackUrl) {
          const normalized = await normalizeImageUrlToJpeg(fallbackUrl, aspect);
          thumbnailUrl = normalized.dataUrl;
          thumbnailDimensions = normalized.dimensions;
        }
      }
    }

    if (!thumbnailUrl) {
      throw new Error(
        'No source video frame is available yet. Import a source video or attach a local video file first.'
      );
    }

    mockLocalStore.updateProjectData(projectId, (p) => ({
      ...p,
      analyzedClips: p.analyzedClips.map((c) =>
        c.id === req.clipId
          ? {
              ...c,
              thumbnailUrl,
              thumbnailTimestamp: effectiveTimestamp,
              thumbnailSource,
              thumbnailDimensions,
            }
          : c
      ),
    }));

    return {
      clipId: req.clipId,
      thumbnailUrl,
      thumbnailTimestamp: effectiveTimestamp,
      thumbnailSource,
      thumbnailDimensions,
    };
  },

  async saveRenderConfig(
    projectId: string,
    config: RenderConfig,
    cfg: RunnerConfig
  ): Promise<void> {
    if (cfg.mockMode) {
      mockLocalStore.updateProjectData(projectId, (p) => ({
        ...p,
        savedRenderConfig: config,
      }));
      return;
    }
    try {
      await fetchJson<{ ok: boolean }>(
        `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/render-config`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(config),
        }
      );
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 404 && err.message === 'Not Found') {
        return;
      }
      throw err;
    }
  },

  async startRender(
    projectId: string,
    config: RenderConfig,
    cfg: RunnerConfig
  ): Promise<RenderJob> {
    if (cfg.mockMode) {
      return mockLocalStore.startRender(projectId, config);
    }
    return fetchJson<RenderJob>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/render`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      }
    );
  },

  async getJob(jobId: string, cfg: RunnerConfig): Promise<RenderJob> {
    if (cfg.mockMode) {
      const job = mockLocalStore.getJob(jobId);
      if (!job) throw new Error(`Render job "${jobId}" not found.`);
      return job;
    }
    return fetchJson<RenderJob>(`${cfg.localApiUrl}/api/jobs/${encodeURIComponent(jobId)}`);
  },

  // Server-side Gemini AI endpoints (always served by Express /api/ai/*)
  async clearAiCache(): Promise<{ ok: boolean; cleared: number }> {
    return fetchJson<{ ok: boolean; cleared: number }>('/api/ai/cache', {
      method: 'DELETE',
    });
  },

  async analyzeViralClips(req: AnalyzeClipsRequest): Promise<{
    clips: ViralClip[];
    cached?: boolean;
    tokensSaved?: number;
  }> {
    return fetchJson<{
      clips: ViralClip[];
      cached?: boolean;
      tokensSaved?: number;
    }>('/api/ai/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
  },

  async transcribeMediaChunk(req: {
    mediaBase64: string;
    mimeType: string;
    offsetSeconds: number;
    durationSeconds?: number;
    filename?: string;
    bypassCache?: boolean;
  }): Promise<{ transcript: string; cached?: boolean; tokensSaved?: number }> {
    const transientStatuses = new Set([429, 502, 503, 504]);
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        return await fetchJson<{
          transcript: string;
          cached?: boolean;
          tokensSaved?: number;
        }>('/api/ai/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req),
        });
      } catch (err) {
        if (
          attempt === 1 &&
          err instanceof ApiRequestError &&
          transientStatuses.has(err.status)
        ) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          continue;
        }
        throw err;
      }
    }
    throw new Error('Transcription request failed after retry.');
  },

  async transcribeLocalVideoFile(
    file: File,
    onProgress?: (update: ProgressUpdate) => void,
    onTranscriptUpdate?: (partialTranscript: string) => void,
    options?: {
      checkpointKey?: string;
      projectId?: string;
      sourceVideoId?: string;
    }
  ): Promise<string> {
    const existingCp = options?.checkpointKey
      ? loadTranscriptionCheckpoint(options.checkpointKey)
      : null;

    if (existingCp?.transcriptComplete && existingCp.fullTranscript.trim()) {
      onTranscriptUpdate?.(existingCp.fullTranscript.trim());
      return existingCp.fullTranscript.trim();
    }

    onProgress?.({
      progress: computeChunkedTranscriptionProgress({ phase: 'extracting' }),
      stage: '1. Extracting compact 16 kHz audio track...',
    });
    const extraction = await extractMediaForTranscription(file);

    const total = extraction.chunks.length;
    const cp =
      existingCp && existingCp.totalChunks === total
        ? {
            ...existingCp,
            completedChunks: { ...existingCp.completedChunks },
          }
        : createInitialCheckpoint({
            key: options?.checkpointKey ?? `browser:${file.name}`,
            projectId: options?.projectId ?? 'default',
            sourceLabel: file.name,
            sourceVideoId: options?.sourceVideoId,
            chunkDurationSeconds: 90,
          });
    cp.totalChunks = total;

    const parts = new Array<string>(total).fill('');
    for (const [k, text] of Object.entries(cp.completedChunks)) {
      const idx = Number.parseInt(k, 10);
      if (!Number.isNaN(idx) && idx >= 0 && idx < total) {
        parts[idx] = text;
      }
    }

    const missingIndices = computeRemainingChunkIndices(total, cp.completedChunks);
    const missingChunks = missingIndices.map((idx) => extraction.chunks[idx]);
    let completedCount = total - missingChunks.length;

    if (completedCount > 0) {
      const partial = parts.filter(Boolean).join('\n');
      if (partial) onTranscriptUpdate?.(partial);
    }

    onProgress?.({
      progress: computeChunkedTranscriptionProgress({
        phase: 'transcribing',
        chunkIndex: completedCount,
        totalChunks: total,
      }),
      stage:
        completedCount > 0
          ? `2. Resuming from checkpoint (${completedCount}/${total} done, ${missingChunks.length} left)...`
          : total > 1
            ? `2. Transcribing ${total} audio chunks (${Math.min(3, total)}x parallel)...`
            : '2. Transcribing audio with Gemini...',
    });

    try {
      await runWithConcurrency(missingChunks, 3, async (chunk) => {
        const i = chunk.index;
        const { transcript } = await this.transcribeMediaChunk({
          mediaBase64: chunk.base64,
          mimeType: chunk.mimeType,
          offsetSeconds: chunk.startSeconds,
          durationSeconds: chunk.durationSeconds,
          filename: file.name,
        });
        const cleanSeg = transcript.trim();
        cp.completedChunks[i] = cleanSeg;
        if (options?.checkpointKey) {
          saveTranscriptionCheckpoint(cp);
        }

        completedCount += 1;
        if (cleanSeg) {
          parts[i] = cleanSeg;
          onTranscriptUpdate?.(parts.filter(Boolean).join('\n'));
        }
        onProgress?.({
          progress: computeChunkedTranscriptionProgress({
            phase: 'transcribing',
            chunkIndex: completedCount,
            totalChunks: total,
          }),
          stage:
            total > 1
              ? `2. Completed audio chunk ${completedCount}/${total}`
              : '2. Audio transcription complete',
        });
      });
    } catch (err) {
      if (options?.checkpointKey) {
        cp.failedStage = 'transcribing';
        cp.lastError = err instanceof Error ? err.message : 'Chunk transcription failed.';
        saveTranscriptionCheckpoint(cp);
      }
      throw err;
    }

    const combined = parts.filter(Boolean).join('\n').trim();
    if (!combined) {
      throw new Error(
        `No spoken dialogue was detected in "${file.name}". Verify the audio track or paste a transcript manually.`
      );
    }
    if (options?.checkpointKey) {
      cp.transcriptComplete = true;
      cp.fullTranscript = combined;
      cp.failedStage = undefined;
      cp.lastError = undefined;
      saveTranscriptionCheckpoint(cp);
    }
    return combined;
  },

  async transcribeLocalDiskPath(
    diskPath: string,
    onProgress?: (update: ProgressUpdate) => void,
    onTranscriptUpdate?: (partialTranscript: string) => void,
    options?: {
      checkpointKey?: string;
      projectId?: string;
      sourceVideoId?: string;
      fresh?: boolean;
    }
  ): Promise<string> {
    const existingCp =
      !options?.fresh && options?.checkpointKey
        ? loadTranscriptionCheckpoint(options.checkpointKey)
        : null;

    if (existingCp?.transcriptComplete && existingCp.fullTranscript.trim()) {
      onTranscriptUpdate?.(existingCp.fullTranscript.trim());
      return existingCp.fullTranscript.trim();
    }

    const cp =
      existingCp ??
      createInitialCheckpoint({
        key: options?.checkpointKey ?? `disk:${diskPath}`,
        projectId: options?.projectId ?? 'default',
        sourceLabel: diskPath.split(/[\\/]/).pop() || diskPath,
        diskPath,
        sourceVideoId: options?.sourceVideoId,
        chunkDurationSeconds: 90,
      });

    onProgress?.({
      progress: computeChunkedTranscriptionProgress({ phase: 'extracting' }),
      stage: '1. Connecting to local ffmpeg audio extractor...',
    });

    const response = await fetch('/api/ai/transcribe-disk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diskPath, fresh: Boolean(options?.fresh) }),
    });

    if (!response.ok) {
      let message = `Disk transcription failed (${response.status})`;
      try {
        const errBody = (await response.json()) as { error?: string };
        message = errBody.error || message;
      } catch {
        // Ignore parse error
      }
      if (options?.checkpointKey) {
        cp.failedStage = 'extracting';
        cp.lastError = message;
        saveTranscriptionCheckpoint(cp);
      }
      throw new Error(message);
    }

    if (!response.body) {
      throw new Error('Server did not return a transcription progress stream.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalTranscript = '';

    const processEventBlock = (block: string) => {
      const lines = block.split('\n');
      let eventType = 'message';
      const dataLines: string[] = [];

      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }

      if (dataLines.length === 0) return;
      const payload = JSON.parse(dataLines.join('\n')) as {
        message?: string;
        progress?: number;
        chunkIndex?: number;
        rawChunkIndex?: number;
        totalChunks?: number;
        text?: string;
        transcriptSoFar?: string;
        transcript?: string;
        error?: string;
      };

      if (typeof payload.totalChunks === 'number' && payload.totalChunks > 0) {
        cp.totalChunks = payload.totalChunks;
      }

      if (
        typeof payload.rawChunkIndex === 'number' &&
        (eventType === 'chunk' || eventType === 'progress')
      ) {
        cp.completedChunks[payload.rawChunkIndex] = (payload.text ?? '').trim();
        if (options?.checkpointKey) {
          saveTranscriptionCheckpoint(cp);
        }
      }

      if (eventType === 'progress' && payload.message) {
        const pct =
          typeof payload.progress === 'number'
            ? payload.progress
            : computeChunkedTranscriptionProgress({
                phase: payload.totalChunks ? 'transcribing' : 'extracting',
                chunkIndex: Math.max(0, (payload.chunkIndex ?? 1) - 1),
                totalChunks: payload.totalChunks,
              });
        onProgress?.({ progress: pct, stage: payload.message });
      } else if (eventType === 'chunk' && payload.transcriptSoFar !== undefined) {
        if (payload.transcriptSoFar) {
          onTranscriptUpdate?.(payload.transcriptSoFar);
        }
        if (typeof payload.progress === 'number') {
          onProgress?.({
            progress: payload.progress,
            stage: `Transcribed chunk ${payload.chunkIndex ?? ''}/${payload.totalChunks ?? ''}`.trim(),
          });
        }
      } else if (eventType === 'complete' && payload.transcript) {
        finalTranscript = payload.transcript;
        if (options?.checkpointKey) {
          cp.transcriptComplete = true;
          cp.fullTranscript = payload.transcript;
          cp.failedStage = undefined;
          cp.lastError = undefined;
          saveTranscriptionCheckpoint(cp);
        }
        onTranscriptUpdate?.(payload.transcript);
        if (typeof payload.progress === 'number') {
          onProgress?.({
            progress: payload.progress,
            stage: 'Audio transcription finished',
          });
        }
      } else if (eventType === 'error') {
        const errMsg = payload.error || 'Disk audio transcription failed.';
        if (options?.checkpointKey) {
          cp.failedStage = 'transcribing';
          cp.lastError = errMsg;
          saveTranscriptionCheckpoint(cp);
        }
        throw new Error(errMsg);
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const block = buffer.slice(0, boundary).trim();
          buffer = buffer.slice(boundary + 2);
          if (block) {
            processEventBlock(block);
          }
          boundary = buffer.indexOf('\n\n');
        }
      }

      if (buffer.trim()) {
        processEventBlock(buffer.trim());
      }
    } catch (err) {
      if (options?.checkpointKey && !cp.lastError) {
        cp.failedStage = 'transcribing';
        cp.lastError = err instanceof Error ? err.message : 'Stream interrupted.';
        saveTranscriptionCheckpoint(cp);
      }
      throw err;
    }

    if (!finalTranscript.trim()) {
      throw new Error('Transcription completed without returning dialogue lines.');
    }

    return finalTranscript.trim();
  },

  async transcribeViaLocalRunner(params: {
    projectId: string;
    sourceVideoId?: string;
    diskPath?: string;
    cfg: RunnerConfig;
    checkpointKey?: string;
    fresh?: boolean;
    onProgress?: (update: ProgressUpdate) => void;
    onTranscriptUpdate?: (partialTranscript: string) => void;
  }): Promise<string> {
    const {
      projectId,
      sourceVideoId,
      diskPath,
      cfg,
      checkpointKey,
      onProgress,
      onTranscriptUpdate,
    } = params;

    const existingCp = checkpointKey
      ? loadTranscriptionCheckpoint(checkpointKey)
      : null;

    if (existingCp?.transcriptComplete && existingCp.fullTranscript.trim()) {
      onTranscriptUpdate?.(existingCp.fullTranscript.trim());
      return existingCp.fullTranscript.trim();
    }

    onProgress?.({
      progress: computeChunkedTranscriptionProgress({ phase: 'extracting' }),
      stage: '1. Extracting compact audio chunks via local Python ffmpeg runner...',
    });

    const session = await fetchJson<{
      sessionId: string;
      filename: string;
      totalChunks: number;
      chunkDurationSeconds: number;
    }>(
      `${cfg.localApiUrl}/api/projects/${encodeURIComponent(projectId)}/audio-chunks`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceVideoId: sourceVideoId || undefined,
          diskPath: diskPath?.trim() || undefined,
        }),
      }
    );

    const totalChunks = session.totalChunks;
    const cp =
      existingCp && existingCp.totalChunks === totalChunks
        ? {
            ...existingCp,
            completedChunks: { ...existingCp.completedChunks },
          }
        : createInitialCheckpoint({
            key: checkpointKey ?? `runner:${projectId}:${session.filename}`,
            projectId,
            sourceLabel: session.filename,
            diskPath,
            sourceVideoId,
            chunkDurationSeconds: session.chunkDurationSeconds || 90,
          });
    cp.totalChunks = totalChunks;
    cp.chunkDurationSeconds = session.chunkDurationSeconds || 90;

    const parts = new Array<string>(totalChunks).fill('');
    for (const [k, text] of Object.entries(cp.completedChunks)) {
      const idx = Number.parseInt(k, 10);
      if (!Number.isNaN(idx) && idx >= 0 && idx < totalChunks) {
        parts[idx] = text;
      }
    }

    const missingIndices = computeRemainingChunkIndices(
      totalChunks,
      cp.completedChunks
    );
    let completedCount = totalChunks - missingIndices.length;

    if (completedCount > 0) {
      const restored = buildTranscriptFromChunks(cp.completedChunks, totalChunks);
      if (restored) onTranscriptUpdate?.(restored);
    }

    onProgress?.({
      progress: computeChunkedTranscriptionProgress({
        phase: 'transcribing',
        chunkIndex: completedCount,
        totalChunks,
      }),
      stage:
        completedCount > 0
          ? `2. Resuming from checkpoint (${completedCount}/${totalChunks} done, ${missingIndices.length} left)...`
          : totalChunks > 1
            ? `2. Transcribing ${totalChunks} audio chunks (${Math.min(3, totalChunks)}x parallel)...`
            : '2. Transcribing extracted audio with Gemini...',
    });

    try {
      await runWithConcurrency(missingIndices, 3, async (i) => {
        const chunk = await fetchJson<{
          index: number;
          startSeconds: number;
          durationSeconds?: number;
          mimeType: string;
          filename: string;
          base64: string;
        }>(`${cfg.localApiUrl}/api/audio-chunks/${encodeURIComponent(session.sessionId)}/${i}`);

        const { transcript } = await this.transcribeMediaChunk({
          mediaBase64: chunk.base64,
          mimeType: chunk.mimeType,
          offsetSeconds: chunk.startSeconds,
          durationSeconds: chunk.durationSeconds,
          filename: chunk.filename,
          bypassCache: Boolean(params.fresh),
        });

        const cleanSeg = transcript.trim();
        cp.completedChunks[i] = cleanSeg;
        if (checkpointKey) {
          saveTranscriptionCheckpoint(cp);
        }

        completedCount += 1;
        if (cleanSeg) {
          parts[i] = cleanSeg;
          onTranscriptUpdate?.(parts.filter(Boolean).join('\n'));
        }

        onProgress?.({
          progress: computeChunkedTranscriptionProgress({
            phase: 'transcribing',
            chunkIndex: completedCount,
            totalChunks,
          }),
          stage:
            totalChunks > 1
              ? `2. Completed chunk ${completedCount}/${totalChunks}`
              : '2. Audio transcription complete',
        });
      });
    } catch (err) {
      if (checkpointKey) {
        cp.failedStage = 'transcribing';
        cp.lastError = err instanceof Error ? err.message : 'Chunk transcription failed.';
        saveTranscriptionCheckpoint(cp);
      }
      throw err;
    } finally {
      void fetch(
        `${cfg.localApiUrl}/api/audio-chunks/${encodeURIComponent(session.sessionId)}`,
        { method: 'DELETE' }
      ).catch(() => {
        // Ignore cleanup failures on unload
      });
    }

    const combined = parts.filter(Boolean).join('\n').trim();
    if (!combined) {
      throw new Error(
        `No spoken dialogue was detected in "${session.filename}". Verify the audio track or paste a transcript manually.`
      );
    }
    if (checkpointKey) {
      cp.transcriptComplete = true;
      cp.fullTranscript = combined;
      cp.failedStage = undefined;
      cp.lastError = undefined;
      saveTranscriptionCheckpoint(cp);
    }
    return combined;
  },

  async generateCaptions(req: GenerateCaptionsRequest): Promise<{
    srtContent: string;
    title: string;
    description: string;
    hashtags: string[];
    cached?: boolean;
    tokensSaved?: number;
  }> {
    return fetchJson<{
      srtContent: string;
      title: string;
      description: string;
      hashtags: string[];
      cached?: boolean;
      tokensSaved?: number;
    }>('/api/ai/captions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
  },
};
