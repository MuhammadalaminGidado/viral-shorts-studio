import { GENERATED_IMAGES, SEED_PROJECTS, SEED_SHARED_ASSETS } from '../data/seedProjects';
import type {
  AssetCategory,
  AssetItem,
  AssetScope,
  ClipCaptionBundle,
  CreateProjectRequest,
  DownloadPreviewInfo,
  DownloadRequest,
  LocalSourceUploadRequest,
  OutputClip,
  ProjectData,
  ProjectSummary,
  RenderConfig,
  RenderJob,
  SourceVideo,
} from '../types/studio';
import {
  buildRenderBaseFilename,
  formatSecondsToTimecode,
  nextVersionedFilename,
  parseRangeToDuration,
  resolveCaptionAndIntroFlags,
  sanitizeVideoFilename,
  slugifyProjectName,
} from '../utils/timecode';
import { deriveMockDownloadFilename, detectSourcePlatform } from '../utils/sourcePlatform';

const STORAGE_KEY_PROJECTS = 'vss_projects_v1';
const STORAGE_KEY_SHARED_ASSETS = 'vss_shared_assets_v1';

interface MockState {
  projects: ProjectData[];
  sharedAssets: AssetItem[];
  jobs: Record<string, RenderJob>;
}

const memoryJobs: Record<string, RenderJob> = {};

function readStorageProjects(): ProjectData[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROJECTS);
    if (raw) {
      const parsed = JSON.parse(raw) as ProjectData[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Fallback to seed data
  }
  localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(SEED_PROJECTS));
  return structuredClone(SEED_PROJECTS);
}

function writeStorageProjects(projects: ProjectData[]): void {
  try {
    localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(projects));
  } catch {
    // Ignore storage quota errors in restricted sandboxes
  }
}

function readSharedAssets(): AssetItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SHARED_ASSETS);
    if (raw) {
      const parsed = JSON.parse(raw) as AssetItem[];
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {
    // Fallback to seed shared assets
  }
  localStorage.setItem(STORAGE_KEY_SHARED_ASSETS, JSON.stringify(SEED_SHARED_ASSETS));
  return structuredClone(SEED_SHARED_ASSETS);
}

function writeSharedAssets(assets: AssetItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEY_SHARED_ASSETS, JSON.stringify(assets));
  } catch {
    // Ignore storage quota errors
  }
}

function toSummary(p: ProjectData): ProjectSummary {
  const latestSource = p.sources[0];
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    youtubeUrl: p.youtubeUrl,
    folderPath: p.folderPath,
    thumbnailUrl: p.thumbnailUrl,
    sourceResolution: latestSource
      ? `${latestSource.resolution} (${latestSource.quality})`
      : p.sourceResolution || 'Pending source',
    clipCount: p.analyzedClips.length,
    outputCount: p.outputs.length,
    assetCount: p.assets.length,
    updatedAt: p.updatedAt,
  };
}

function resolutionLabelForQuality(quality: DownloadRequest['quality']): string {
  switch (quality) {
    case '4k':
      return '3840x2160';
    case '2k':
      return '2560x1440';
    case '1080p':
      return '1920x1080';
    default:
      return '1280x720';
  }
}

export const mockLocalStore = {
  listProjects(): ProjectSummary[] {
    const projects = readStorageProjects();
    return projects.map(toSummary);
  },

  getProject(id: string): ProjectData | null {
    const projects = readStorageProjects();
    const project = projects.find((p) => p.id === id);
    if (!project) return null;
    return project;
  },

  createProject(req: CreateProjectRequest): ProjectData {
    const projects = readStorageProjects();
    const baseSlug = slugifyProjectName(req.slug || req.title);
    let uniqueSlug = baseSlug;
    let counter = 2;
    while (projects.some((p) => p.slug === uniqueSlug)) {
      uniqueSlug = `${baseSlug}-${counter}`;
      counter += 1;
    }

    const now = new Date().toISOString();
    const newProject: ProjectData = {
      id: uniqueSlug,
      slug: uniqueSlug,
      title: req.title.trim() || uniqueSlug,
      youtubeUrl: req.youtubeUrl.trim(),
      folderPath: `~/Desktop/shorts_projects/${uniqueSlug}`,
      thumbnailUrl: GENERATED_IMAGES.podcastThumb,
      sourceResolution: 'No source yet',
      clipCount: 0,
      outputCount: 0,
      assetCount: 0,
      updatedAt: now,
      transcript: '',
      sources: [],
      analyzedClips: [],
      captionsByClip: {},
      assets: [],
      outputs: [],
      savedRenderConfig: {
        sourceVideoId: '',
        sourcePath: '',
        range: '00:15-00:48',
        quality: '1080p',
        hookText: 'Watch what happens next',
        introMode: 'timestamp',
        hookAt: '00:18',
        bgMode: 'blur',
        bgColor: '#09090b',
        font: 'Helvetica Neue',
        fontSize: 64,
        captionMarginTop: 120,
        fontWeight: 'bold',
        fontItalic: false,
        textCase: 'normal',
        textColor: '#FFFFFF',
        outlineColor: '#000000',
        outlineWidth: 3,
        captionBgStyle: 'box',
        captionBgColor: '#000000',
        captionBgOpacity: 0.65,
        letterSpacing: 0,
        captionAlignment: 8,
        captionMarginX: 48,
        hookPosition: 'top',
        showHookCaption: true,
        permanentHookCaption: false,
        showCaptionOnIntro: true,
        showCaptionOnClip: false,
        introDelayEnabled: true,
        introDelaySeconds: 3,
        introSoundEnabled: true,
        introRiserVolume: 100,
        introHitVolume: 100,
        showSubtitles: true,
        subtitleOffsetSeconds: 0,
        videoScale: 100,
        videoOffsetX: 0,
        videoOffsetY: 0,
        bgBlurStrength: 24,
        bgBrightness: -18,
        bgSaturation: 115,
        srtContent: '',
        logoAssetId: readSharedAssets()[0]?.id,
        logoPath: readSharedAssets()[0]?.relativePath,
        logoPos: 'bottom-center',
        logoPositionMode: 'preset',
        logoX: 50,
        logoY: 82,
        logoWidth: 260,
        logoOpacity: 0.95,
        overlays: [],
        bgmDb: -21,
        youtubeTitle: req.title.trim().slice(0, 58) || 'New Short',
        youtubeDescription: 'Edited in Viral Shorts Studio.',
        hashtags: ['#Shorts'],
      },
    };

    writeStorageProjects([newProject, ...projects]);
    return newProject;
  },

  updateProjectData(id: string, updater: (project: ProjectData) => ProjectData): ProjectData {
    const projects = readStorageProjects();
    const idx = projects.findIndex((p) => p.id === id);
    if (idx === -1) {
      throw new Error(`Project "${id}" not found.`);
    }
    const updated = updater(projects[idx]);
    updated.updatedAt = new Date().toISOString();
    updated.clipCount = updated.analyzedClips.length;
    updated.outputCount = updated.outputs.length;
    updated.assetCount = updated.assets.length;
    if (updated.sources[0]) {
      updated.sourceResolution = `${updated.sources[0].resolution} (${updated.sources[0].quality})`;
    }
    const next = [...projects];
    next[idx] = updated;
    writeStorageProjects(next);
    return updated;
  },

  previewDownload(projectId: string, req: DownloadRequest): DownloadPreviewInfo {
    const info = detectSourcePlatform(req.url);
    const filename = deriveMockDownloadFilename(
      projectId,
      req.url,
      req.quality,
      req.range,
      req.output
    );
    const ext = (filename.split('.').pop() || 'mp4').toUpperCase();
    const baseMb =
      req.quality === '4k'
        ? 2840
        : req.quality === '2k'
          ? 1420
          : req.quality === '1080p'
            ? 680
            : 340;
    const sizeBytes = Math.round(baseMb * 1024 * 1024);
    const noteParts = ['Preview estimate (connect Local Python Runner for exact remote size).'];
    if (req.range) {
      noteParts.unshift(`Clip range: ${req.range}.`);
    }
    if (req.cookiesBrowser) {
      noteParts.push(`Using ${req.cookiesBrowser} browser cookies.`);
    }

    return {
      url: req.url,
      filename,
      sizeBytes,
      sizeEstimated: true,
      fileType: `${ext} · ${info.platform}`,
      platform: info.platform,
      origin: info.origin,
      note: noteParts.join(' '),
    };
  },

  downloadVideo(projectId: string, req: DownloadRequest): SourceVideo {
    const info = detectSourcePlatform(req.url);
    const filename = deriveMockDownloadFilename(
      projectId,
      req.url,
      req.quality,
      req.range,
      req.output
    );
    const durationSec = req.range ? Math.max(15, parseRangeToDuration(req.range)) : 2480;

    const video: SourceVideo = {
      id: `src-${Date.now()}`,
      filename,
      relativePath: `source/${filename}`,
      resolution: resolutionLabelForQuality(req.quality),
      quality: req.quality,
      durationSeconds: durationSec,
      durationFormatted: formatSecondsToTimecode(durationSec),
      sizeMb: req.quality === '4k' ? 2840 : req.quality === '2k' ? 1420 : req.quality === '1080p' ? 680 : 340,
      thumbnailUrl: GENERATED_IMAGES.podcastThumb,
      youtubeUrl: req.url,
      sourceUrl: req.url,
      sourcePlatform: info.platform,
      downloadedAt: new Date().toISOString(),
      origin: info.origin,
    };

    this.updateProjectData(projectId, (p) => ({
      ...p,
      youtubeUrl: req.url || p.youtubeUrl,
      sources: [video, ...p.sources],
      savedRenderConfig: p.savedRenderConfig.sourceVideoId
        ? p.savedRenderConfig
        : {
            ...p.savedRenderConfig,
            sourceVideoId: video.id,
            sourcePath: video.relativePath,
          },
    }));

    return video;
  },

  uploadLocalSource(projectId: string, req: LocalSourceUploadRequest): SourceVideo {
    const pathBasename = (req.localDiskPath ?? '')
      .trim()
      .split(/[/\\]/)
      .pop();
    const safeFilename = sanitizeVideoFilename(
      req.filename || req.file?.name || pathBasename || 'local_source.mp4'
    );
    const durationSec = Math.max(1, Math.round(req.durationSeconds || 30));

    const video: SourceVideo = {
      id: `src-${Date.now()}`,
      filename: safeFilename,
      relativePath: `source/${safeFilename}`,
      resolution: req.resolution || '1920x1080',
      quality: req.quality,
      durationSeconds: durationSec,
      durationFormatted: formatSecondsToTimecode(durationSec),
      sizeMb: Math.max(0.1, Math.round((req.sizeMb || 0.1) * 10) / 10),
      thumbnailUrl: req.thumbnailDataUrl || GENERATED_IMAGES.podcastThumb,
      origin: 'local',
      localDiskPath: req.localDiskPath?.trim() || undefined,
      downloadedAt: new Date().toISOString(),
    };

    this.updateProjectData(projectId, (p) => ({
      ...p,
      thumbnailUrl: p.sources.length === 0 && req.thumbnailDataUrl ? req.thumbnailDataUrl : p.thumbnailUrl,
      sources: [video, ...p.sources],
      savedRenderConfig: p.savedRenderConfig.sourceVideoId
        ? p.savedRenderConfig
        : {
            ...p.savedRenderConfig,
            sourceVideoId: video.id,
            sourcePath: video.relativePath,
          },
    }));

    return video;
  },

  updateSourceDiskPath(projectId: string, sourceVideoId: string, localDiskPath: string): void {
    const cleaned = localDiskPath.trim() || undefined;
    this.updateProjectData(projectId, (p) => ({
      ...p,
      sources: p.sources.map((s) =>
        s.id === sourceVideoId ? { ...s, localDiskPath: cleaned } : s
      ),
    }));
  },

  listAssets(projectId: string): { projectAssets: AssetItem[]; sharedAssets: AssetItem[] } {
    const project = this.getProject(projectId);
    return {
      projectAssets: project?.assets ?? [],
      sharedAssets: readSharedAssets(),
    };
  },

  uploadAsset(
    projectId: string,
    payload: {
      name: string;
      originalFilename: string;
      category: AssetCategory;
      scope: AssetScope;
      previewUrl: string;
      mimeType: string;
      sizeBytes: number;
    }
  ): AssetItem {
    const safeFile = payload.originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const folder = payload.scope === 'shared' ? '_shared_assets' : 'assets';
    const item: AssetItem = {
      id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: payload.name.trim() || payload.originalFilename,
      originalFilename: payload.originalFilename,
      category: payload.category,
      scope: payload.scope,
      relativePath: `${folder}/${safeFile}`,
      previewUrl: payload.previewUrl,
      mimeType: payload.mimeType,
      sizeBytes: payload.sizeBytes,
      createdAt: new Date().toISOString(),
    };

    if (payload.scope === 'shared') {
      const existing = readSharedAssets();
      writeSharedAssets([item, ...existing]);
    } else {
      this.updateProjectData(projectId, (p) => ({
        ...p,
        assets: [item, ...p.assets],
      }));
    }

    return item;
  },

  deleteAsset(projectId: string, assetId: string): void {
    const shared = readSharedAssets();
    if (shared.some((a) => a.id === assetId)) {
      writeSharedAssets(shared.filter((a) => a.id !== assetId));
      return;
    }
    this.updateProjectData(projectId, (p) => ({
      ...p,
      assets: p.assets.filter((a) => a.id !== assetId),
    }));
  },

  saveCaptions(projectId: string, bundle: ClipCaptionBundle): ClipCaptionBundle {
    const saved: ClipCaptionBundle = {
      ...bundle,
      savedPath: `captions/${bundle.clipId}.srt`,
      updatedAt: new Date().toISOString(),
    };
    this.updateProjectData(projectId, (p) => ({
      ...p,
      captionsByClip: {
        ...p.captionsByClip,
        [bundle.clipId]: saved,
      },
      savedRenderConfig: {
        ...p.savedRenderConfig,
        srtContent: bundle.srtContent,
        youtubeTitle: bundle.title,
        youtubeDescription: bundle.description,
        hashtags: bundle.hashtags,
      },
    }));
    return saved;
  },

  startRender(projectId: string, config: RenderConfig): RenderJob {
    const jobId = `job-${Date.now()}`;
    const now = new Date().toISOString();
    const duration = Math.max(15, parseRangeToDuration(config.range)) + 3;

    const project = this.getProject(projectId);
    const existingNames = new Set<string>([
      ...(project?.outputs.map((o) => o.filename) ?? []),
      ...Object.values(memoryJobs)
        .filter(
          (j) =>
            j.projectId === projectId &&
            (j.status === 'queued' || j.status === 'running') &&
            typeof j.outputClipId === 'string'
        )
        .map((j) => j.outputClipId as string),
    ]);
    const baseFilename = buildRenderBaseFilename(config);
    const filename = nextVersionedFilename(baseFilename, existingNames);

    const matchedSource = project?.sources.find((s) => s.id === config.sourceVideoId);
    const matchedHookAsset = project?.assets.find((a) => a.id === config.hookImageAssetId);
    const outputThumbUrl =
      config.thumbnailUrl ||
      (config.introMode === 'image' && matchedHookAsset?.previewUrl) ||
      matchedSource?.thumbnailUrl ||
      project?.thumbnailUrl ||
      GENERATED_IMAGES.shortFounders;

    const captionFlags = resolveCaptionAndIntroFlags(config);
    const job: RenderJob = {
      id: jobId,
      projectId,
      status: 'running',
      progress: 12,
      stage: captionFlags.introDelayEnabled
        ? `Preparing ${filename} · 3.0s still intro`
        : `Preparing ${filename} · immediate start (0:00)`,
      outputClipId: filename,
      logs: [
        `[${new Date().toLocaleTimeString()}] Job ${jobId} queued for project "${projectId}"`,
        `[${new Date().toLocaleTimeString()}] Output target: output/${filename} (preserving all previous renders)`,
        `[${new Date().toLocaleTimeString()}] Extracting source segment ${config.range} from ${config.sourcePath}`,
        captionFlags.introDelayEnabled
          ? `[${new Date().toLocaleTimeString()}] Building 3.0s still intro (hookAt=${config.introMode === 'image' ? config.hookImagePath : config.hookAt}, no AI VO)`
          : `[${new Date().toLocaleTimeString()}] Start delay disabled — starting clip immediately at 0:00`,
      ],
      createdAt: now,
      updatedAt: now,
    };

    memoryJobs[jobId] = job;

    this.updateProjectData(projectId, (p) => ({
      ...p,
      savedRenderConfig: config,
    }));

    // Simulate multi-stage ffmpeg / build_short.py execution
    setTimeout(() => {
      const current = memoryJobs[jobId];
      if (!current) return;
      current.progress = 48;
      current.stage = `Compositing video (${config.videoScale ?? 100}% scale) over ${config.bgMode} 9:16 background (${config.quality})`;
      current.logs.push(
        config.showSubtitles === false
          ? `[${new Date().toLocaleTimeString()}] Subtitles turned off — skipping dialogue subtitle burn-in`
          : captionFlags.introDelayEnabled
            ? `[${new Date().toLocaleTimeString()}] Shifting SRT cues +3.0s and burning subtitles (${config.font} ${config.fontSize}px, marginTop=${config.captionMarginTop})`
            : `[${new Date().toLocaleTimeString()}] Burning subtitles from 0:00 with no intro delay (${config.font} ${config.fontSize}px, marginTop=${config.captionMarginTop})`,
        !captionFlags.hasAnyCaption
          ? `[${new Date().toLocaleTimeString()}] Caption turned off for intro and clip`
          : captionFlags.introDelayEnabled && captionFlags.showCaptionOnIntro && captionFlags.showCaptionOnClip
            ? `[${new Date().toLocaleTimeString()}] Burning caption on both 0–3s intro and main clip`
            : captionFlags.introDelayEnabled && captionFlags.showCaptionOnIntro
              ? `[${new Date().toLocaleTimeString()}] Burning caption on 0–3s still intro only`
              : `[${new Date().toLocaleTimeString()}] Burning caption on main clip only`
      );
      current.updatedAt = new Date().toISOString();
    }, 650);

    setTimeout(() => {
      const current = memoryJobs[jobId];
      if (!current) return;
      current.progress = 82;
      current.stage = 'Applying brand logo, timed overlays, and loudness normalization';
      current.logs.push(
        `[${new Date().toLocaleTimeString()}] Applying ${config.overlays.length} timed overlay(s) and mixing BGM (${config.bgmPath ? `${config.bgmDb}dB` : 'none'})`
      );
      current.updatedAt = new Date().toISOString();
    }, 1300);

    setTimeout(() => {
      const current = memoryJobs[jobId];
      if (!current) return;

      const outputClip: OutputClip = {
        id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        filename,
        videoPath: `output/${filename}`,
        thumbnailPath: `output/${filename.replace('.mp4', '_thumbnail.jpg')}`,
        thumbnailUrl: outputThumbUrl,
        resolution: config.quality === '2k' ? '1440x2560' : '1080x1920',
        quality: config.quality,
        durationSeconds: duration,
        range: config.range,
        hookText: config.hookText,
        youtubeTitle: config.youtubeTitle || config.hookText,
        youtubeDescription: config.youtubeDescription,
        hashtags: config.hashtags.length > 0 ? config.hashtags : ['#Shorts'],
        createdAt: new Date().toISOString(),
      };

      this.updateProjectData(projectId, (p) => ({
        ...p,
        outputs: [outputClip, ...p.outputs],
      }));

      current.status = 'completed';
      current.progress = 100;
      current.stage = `Rendered ${outputClip.filename} + thumbnail`;
      current.outputClipId = outputClip.id;
      current.logs.push(
        `[${new Date().toLocaleTimeString()}] Wrote ~/Desktop/shorts_projects/${projectId}/${outputClip.videoPath}`,
        `[${new Date().toLocaleTimeString()}] Wrote ~/Desktop/shorts_projects/${projectId}/${outputClip.thumbnailPath}`
      );
      current.updatedAt = new Date().toISOString();
    }, 1900);

    return job;
  },

  getJob(jobId: string): RenderJob | null {
    return memoryJobs[jobId] ?? null;
  },
};

export type { MockState };
