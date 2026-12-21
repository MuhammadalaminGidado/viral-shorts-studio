import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Download, Eye, Film, FolderInput, Sliders, Sparkles, Upload } from 'lucide-react';
import type {
  DownloadRequest,
  LocalSourceUploadRequest,
  ProjectData,
  SourceVideo,
  VideoQuality,
} from '../types/studio';
import { formatSecondsToTimecode, inferQualityFromDimensions, isValidTimeRange, sanitizeVideoFilename } from '../utils/timecode';
import { validateBrowserMediaSize } from '../utils/audioExtractor';
import type { ProgressUpdate } from '../utils/processProgress';
import { MediaFallbackImage } from './MediaFallbackImage';
import { ProcessProgressBar } from './ProcessProgressBar';
import { ThumbnailPreviewModal } from './ThumbnailPreviewModal';

interface SourceDownloadTabProps {
  project: ProjectData;
  isDownloading: boolean;
  downloadError: string | null;
  isUploadingLocal: boolean;
  localUploadProgress: ProgressUpdate | null;
  localUploadError: string | null;
  onDownload: (req: DownloadRequest) => void;
  onUploadLocalSource: (req: LocalSourceUploadRequest) => Promise<void>;
  onAnalyzeSource: (video: SourceVideo) => void;
  onSendToStudio: (video: SourceVideo) => void;
}

type SourceInputMode = 'youtube' | 'local';

interface StagedLocalVideo {
  file: File;
  filename: string;
  resolution: string;
  quality: VideoQuality;
  durationSeconds: number;
  sizeMb: number;
  thumbnailDataUrl: string;
}

const QUALITIES: VideoQuality[] = ['720p', '1080p', '2k', '4k'];

async function probeLocalVideoMetadata(file: File): Promise<Omit<StagedLocalVideo, 'file' | 'filename'>> {
  const sizeMb = Math.max(0.1, Math.round((file.size / (1024 * 1024)) * 10) / 10);
  const fallback = {
    resolution: '1920x1080',
    quality: '1080p' as VideoQuality,
    durationSeconds: 30,
    sizeMb,
    thumbnailDataUrl: '',
  };

  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return fallback;
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    let settled = false;

    const finish = (result: Omit<StagedLocalVideo, 'file' | 'filename'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
      resolve(result);
    };

    const timer = setTimeout(() => finish(fallback), 1500);

    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    video.onloadedmetadata = () => {
      const width = video.videoWidth || 1920;
      const height = video.videoHeight || 1080;
      const durationSeconds =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.round(video.duration)
          : 30;
      const quality = inferQualityFromDimensions(width, height);
      const resolution = `${width}x${height}`;

      const seekTarget = Math.min(1, Math.max(0, durationSeconds * 0.1));
      if (seekTarget > 0) {
        video.currentTime = seekTarget;
      } else {
        finish({ resolution, quality, durationSeconds, sizeMb, thumbnailDataUrl: '' });
      }
    };

    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        const w = Math.min(640, video.videoWidth || 640);
        const h = Math.round(w * ((video.videoHeight || 360) / (video.videoWidth || 640)));
        canvas.width = w;
        canvas.height = Math.max(1, h);
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
        const thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.8);
        finish({
          resolution: `${video.videoWidth || 1920}x${video.videoHeight || 1080}`,
          quality: inferQualityFromDimensions(video.videoWidth || 1920, video.videoHeight || 1080),
          durationSeconds:
            Number.isFinite(video.duration) && video.duration > 0
              ? Math.round(video.duration)
              : 30,
          sizeMb,
          thumbnailDataUrl,
        });
      } catch {
        finish({
          resolution: `${video.videoWidth || 1920}x${video.videoHeight || 1080}`,
          quality: inferQualityFromDimensions(video.videoWidth || 1920, video.videoHeight || 1080),
          durationSeconds:
            Number.isFinite(video.duration) && video.duration > 0
              ? Math.round(video.duration)
              : 30,
          sizeMb,
          thumbnailDataUrl: '',
        });
      }
    };

    video.onerror = () => finish(fallback);
    video.src = objectUrl;
  });
}

export function SourceDownloadTab({
  project,
  isDownloading,
  downloadError,
  isUploadingLocal,
  localUploadProgress,
  localUploadError,
  onDownload,
  onUploadLocalSource,
  onAnalyzeSource,
  onSendToStudio,
}: SourceDownloadTabProps) {
  const [mode, setMode] = useState<SourceInputMode>('youtube');

  // YouTube download state
  const [url, setUrl] = useState(project.youtubeUrl || '');
  const [quality, setQuality] = useState<VideoQuality>('1080p');
  const [range, setRange] = useState('');
  const [outputFilename, setOutputFilename] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  // Local filesystem upload state (staged first, explicit upload button required)
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const [stagedVideo, setStagedVideo] = useState<StagedLocalVideo | null>(null);
  const [localDiskPath, setLocalDiskPath] = useState('');
  const [diskFilename, setDiskFilename] = useState('');
  const [diskQuality, setDiskQuality] = useState<VideoQuality>('1080p');
  const [isProbingFile, setIsProbingFile] = useState(false);
  const [previewSource, setPreviewSource] = useState<SourceVideo | null>(null);
  const [previewStaged, setPreviewStaged] = useState(false);

  useEffect(() => {
    setUrl(project.youtubeUrl || '');
    setStagedVideo(null);
    setLocalDiskPath('');
    setDiskFilename('');
    setDiskQuality('1080p');
    setPreviewSource(null);
    setPreviewStaged(false);
    if (localFileInputRef.current) {
      localFileInputRef.current.value = '';
    }
  }, [project.id, project.youtubeUrl]);

  const handleYoutubeSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) {
      setValidationError('Paste a valid YouTube URL before downloading.');
      return;
    }
    if (range.trim() && !isValidTimeRange(range.trim())) {
      setValidationError('Optional clip range must use MM:SS-MM:SS format.');
      return;
    }
    setValidationError(null);
    onDownload({
      url: url.trim(),
      quality,
      range: range.trim() || undefined,
      output: outputFilename.trim() || undefined,
    });
  };

  const handleLocalFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setValidationError(null);
    setIsProbingFile(true);
    const probed = await probeLocalVideoMetadata(file);
    setStagedVideo({
      file,
      filename: sanitizeVideoFilename(file.name),
      ...probed,
    });
    setIsProbingFile(false);
  };

  const cleanDiskPath = localDiskPath.trim();
  const diskBasename = cleanDiskPath.split(/[/\\]/).pop() ?? '';
  const canSubmitLocal = Boolean(stagedVideo || cleanDiskPath);

  const handleLocalSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!stagedVideo && !cleanDiskPath) {
      setValidationError('Select a local video file or enter a Local Disk Path first.');
      return;
    }
    setValidationError(null);

    if (stagedVideo) {
      await onUploadLocalSource({
        file: stagedVideo.file,
        filename: sanitizeVideoFilename(stagedVideo.filename || stagedVideo.file.name),
        resolution: stagedVideo.resolution,
        quality: stagedVideo.quality,
        durationSeconds: stagedVideo.durationSeconds,
        sizeMb: stagedVideo.sizeMb,
        thumbnailDataUrl: stagedVideo.thumbnailDataUrl,
        localDiskPath: cleanDiskPath || undefined,
      });
    } else {
      const targetResolution =
        diskQuality === '4k'
          ? '3840x2160'
          : diskQuality === '2k'
            ? '2560x1440'
            : diskQuality === '720p'
              ? '1280x720'
              : '1920x1080';
      await onUploadLocalSource({
        filename: sanitizeVideoFilename(diskFilename || diskBasename || 'local_source.mp4'),
        resolution: targetResolution,
        quality: diskQuality,
        durationSeconds: 30,
        sizeMb: 0.1,
        thumbnailDataUrl: '',
        localDiskPath: cleanDiskPath,
      });
    }

    setStagedVideo(null);
    setLocalDiskPath('');
    setDiskFilename('');
    setDiskQuality('1080p');
    if (localFileInputRef.current) {
      localFileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-8">
      <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              {mode === 'youtube' ? 'Download Source Video' : 'Import Local Source Video'}
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              {mode === 'youtube' ? (
                <>
                  Runs <span className="font-mono text-zinc-300">download_video.py</span>{' '}
                  via yt-dlp + deno + ffmpeg into{' '}
                  <span className="font-mono text-zinc-300">{project.folderPath}/source/</span>
                </>
              ) : (
                <>
                  Link a local file path directly (recommended for 5 GB+ files) or select a file for{' '}
                  <span className="font-mono text-zinc-300">{project.folderPath}/source/</span>
                </>
              )}
            </p>
          </div>

          <div
            role="group"
            aria-label="Source input method"
            className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-1 shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                setMode('youtube');
                setValidationError(null);
              }}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                mode === 'youtube'
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              YouTube URL
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('local');
                setValidationError(null);
              }}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                mode === 'local'
                  ? 'bg-amber-500 text-zinc-950 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Local File
            </button>
          </div>
        </div>

        {mode === 'youtube' ? (
          <form key="youtube-source-form" onSubmit={handleYoutubeSubmit} className="grid grid-cols-1 gap-4 md:grid-cols-12">
            <div className="md:col-span-6">
              <label
                htmlFor="source-youtube-url"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                YouTube Video URL
              </label>
              <input
                id="source-youtube-url"
                type="url"
                placeholder="https://www.youtube.com/watch?v=..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="source-quality"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Quality
              </label>
              <select
                id="source-quality"
                value={quality}
                onChange={(e) => setQuality(e.target.value as VideoQuality)}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
              >
                {QUALITIES.map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="source-range"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Clip Range (opt.)
              </label>
              <input
                id="source-range"
                type="text"
                placeholder="04:10-08:30"
                value={range}
                onChange={(e) => setRange(e.target.value)}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="source-filename"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Filename (opt.)
              </label>
              <input
                id="source-filename"
                type="text"
                placeholder="ep42_master.mp4"
                value={outputFilename}
                onChange={(e) => setOutputFilename(e.target.value)}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            {(validationError || downloadError) ? (
              <div className="md:col-span-12">
                <p className="text-xs text-red-400" role="alert">
                  {validationError || downloadError}
                </p>
              </div>
            ) : null}

            {isDownloading ? (
              <div className="md:col-span-12">
                <ProcessProgressBar
                  testId="download-progress-bar"
                  label="Downloading YouTube source video"
                  stages={[
                    { at: 0, label: 'Resolving YouTube stream formats via yt-dlp & deno...' },
                    { at: 32, label: 'Downloading selected video/audio track into source/...' },
                    { at: 72, label: 'Muxing container & generating preview thumbnail with ffmpeg...' },
                  ]}
                />
              </div>
            ) : null}

            <div className="md:col-span-12 flex items-center justify-between gap-3">
              <span className="font-mono text-[11px] text-zinc-500">
                player_client=default,mweb,web_safari
              </span>
              <button
                type="submit"
                disabled={isDownloading}
                className="inline-flex items-center gap-2 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{isDownloading ? 'Downloading...' : 'Download to Project'}</span>
              </button>
            </div>
          </form>
        ) : (
          <form key="local-source-form" onSubmit={(e) => void handleLocalSubmit(e)} className="grid grid-cols-1 gap-4 md:grid-cols-12 items-start">
            <div className="md:col-span-6">
              <label
                htmlFor="source-local-file"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Select Video or Audio File (.mp4, .mov, .mkv, .mp3, .wav)
              </label>
              <input
                ref={localFileInputRef}
                id="source-local-file"
                type="file"
                accept="video/*,audio/*,.mp4,.mov,.mkv,.webm,.m4v,.mp3,.wav,.m4a,.aac"
                onChange={(e) => void handleLocalFileSelect(e)}
                className="block w-full cursor-pointer rounded-md border border-zinc-800 bg-zinc-950 text-xs text-zinc-300 file:mr-3 file:border-0 file:border-r file:border-zinc-800 file:bg-zinc-900 file:px-3 file:py-2 file:text-xs file:font-medium file:text-zinc-200 hover:file:bg-zinc-800"
              />
              <p className="mt-1.5 text-[11px] text-zinc-500">
                Optional for disk-path linking — or pick a file to stage metadata before clicking Add Video to Project.
              </p>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="source-local-filename"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Target Filename in source/
              </label>
              <input
                id="source-local-filename"
                type="text"
                disabled={!canSubmitLocal}
                placeholder={diskBasename ? sanitizeVideoFilename(diskBasename) : 'raw_interview.mp4'}
                value={stagedVideo ? stagedVideo.filename : diskFilename}
                onChange={(e) => {
                  const val = e.target.value;
                  if (stagedVideo) {
                    setStagedVideo((prev) => (prev ? { ...prev, filename: val } : null));
                  } else {
                    setDiskFilename(val);
                  }
                }}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none disabled:opacity-50"
              />
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="source-local-quality"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Detected Quality
              </label>
              <select
                id="source-local-quality"
                disabled={!canSubmitLocal}
                value={stagedVideo?.quality ?? diskQuality}
                onChange={(e) => {
                  const q = e.target.value as VideoQuality;
                  if (stagedVideo) {
                    setStagedVideo((prev) => (prev ? { ...prev, quality: q } : null));
                  } else {
                    setDiskQuality(q);
                  }
                }}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none disabled:opacity-50"
              >
                {QUALITIES.map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-12">
              <label
                htmlFor="source-local-disk-path"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Local Disk Path (links 5 GB+ files directly without browser upload)
              </label>
              <input
                id="source-local-disk-path"
                type="text"
                placeholder="~/Desktop/clipping_content/Man On_Ep 12_Donovan V2.mp4"
                value={localDiskPath}
                onChange={(e) => setLocalDiskPath(e.target.value)}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            {isProbingFile ? (
              <div className="md:col-span-12 text-xs text-zinc-400">
                Inspecting local video metadata...
              </div>
            ) : null}

            {stagedVideo ? (
              <div
                data-testid="staged-local-source"
                className="md:col-span-12 flex flex-wrap items-center justify-between gap-4 rounded-md border border-zinc-800 bg-zinc-950 p-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setPreviewStaged(true)}
                    aria-label={`Preview still thumbnail for ${stagedVideo.file.name}`}
                    className="group relative h-14 w-24 shrink-0 overflow-hidden rounded border border-zinc-800 focus:border-amber-500 focus:outline-none"
                  >
                    <MediaFallbackImage
                      src={stagedVideo.thumbnailDataUrl}
                      alt={`Staged video ${stagedVideo.file.name}`}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover:bg-black/45 group-hover:opacity-100">
                      <Eye className="h-4 w-4 drop-shadow" />
                    </span>
                  </button>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-100 truncate">
                      {stagedVideo.file.name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-400 tabular-nums">
                      <span>{stagedVideo.resolution}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatSecondsToTimecode(stagedVideo.durationSeconds)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{stagedVideo.sizeMb} MB</span>
                    </div>
                    {validateBrowserMediaSize(stagedVideo.file.size, stagedVideo.file.name) &&
                    !localDiskPath.trim() ? (
                      <div className="mt-1 text-[11px] text-amber-400">
                        Large file ({stagedVideo.sizeMb} MB) — add the Local Disk Path above for server ffmpeg extraction.
                      </div>
                    ) : null}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
                  <FolderInput className="h-3.5 w-3.5 text-amber-400" />
                  <span>Ready to import</span>
                </span>
              </div>
            ) : cleanDiskPath ? (
              <div
                data-testid="staged-local-disk-source"
                className="md:col-span-12 flex flex-wrap items-center justify-between gap-4 rounded-md border border-zinc-800 bg-zinc-950 px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-100 truncate">
                    {sanitizeVideoFilename(diskFilename || diskBasename || 'local_source.mp4')}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-emerald-400 truncate">
                    Direct disk link · {cleanDiskPath}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400 shrink-0">
                  <FolderInput className="h-3.5 w-3.5 text-amber-400" />
                  <span>Ready to link</span>
                </span>
              </div>
            ) : null}

            {(validationError || localUploadError) ? (
              <div className="md:col-span-12">
                <p className="text-xs text-red-400" role="alert">
                  {validationError || localUploadError}
                </p>
              </div>
            ) : null}

            {isProbingFile ? (
              <div className="md:col-span-12">
                <ProcessProgressBar
                  testId="probe-progress-bar"
                  label="Inspecting local video metadata"
                  stages={[
                    { at: 0, label: 'Reading video dimensions, duration & preview frame...' },
                  ]}
                />
              </div>
            ) : null}

            {isUploadingLocal ? (
              <div className="md:col-span-12">
                <ProcessProgressBar
                  testId="local-upload-progress-bar"
                  label="Importing local video into project"
                  progress={localUploadProgress?.progress ?? null}
                  stage={localUploadProgress?.stage}
                  stages={[
                    { at: 0, label: 'Linking or copying source video to source/...' },
                    { at: 65, label: 'Extracting video thumbnail & saving project.json...' },
                  ]}
                />
              </div>
            ) : null}

            <div className="md:col-span-12 flex items-center justify-end">
              <button
                type="submit"
                disabled={!canSubmitLocal || isUploadingLocal || isProbingFile}
                className="inline-flex items-center gap-2 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{isUploadingLocal ? 'Importing Video...' : 'Add Video to Project'}</span>
              </button>
            </div>
          </form>
        )}
      </section>

      <section>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              Project Source Media
            </h3>
            <p className="text-xs text-zinc-500">
              Files stored in <span className="font-mono">{project.slug}/source/</span>
            </p>
          </div>
          <span className="text-xs text-zinc-400 tabular-nums">
            {project.sources.length} {project.sources.length === 1 ? 'file' : 'files'}
          </span>
        </div>

        {project.sources.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-800 p-10 text-center">
            <Film className="mx-auto h-6 w-6 text-zinc-600 mb-2" />
            <p className="text-sm font-medium text-zinc-300">
              No source videos in this project yet
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Download from a YouTube URL or import a local video file above to populate this project folder.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-800 rounded-lg border border-zinc-800 bg-zinc-900/30">
            {project.sources.map((video) => (
              <div
                key={video.id}
                className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <button
                    type="button"
                    onClick={() => setPreviewSource(video)}
                    aria-label={`Preview still thumbnail for ${video.filename}`}
                    className="group relative h-16 w-28 shrink-0 overflow-hidden rounded border border-zinc-800 focus:border-amber-500 focus:outline-none"
                  >
                    <MediaFallbackImage
                      src={video.thumbnailUrl}
                      alt={`${video.filename} preview`}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover:bg-black/45 group-hover:opacity-100">
                      <Eye className="h-4 w-4 drop-shadow" />
                    </span>
                  </button>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-zinc-100 truncate">
                      {video.filename}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-400 tabular-nums">
                      <span className="font-mono text-zinc-300">{video.resolution}</span>
                      <span aria-hidden="true">·</span>
                      <span>{video.quality}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{video.durationFormatted}</span>
                      <span aria-hidden="true">·</span>
                      <span>{video.sizeMb} MB</span>
                      <span aria-hidden="true">·</span>
                      <span>{video.origin === 'local' ? 'Local file' : 'YouTube'}</span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-zinc-500 truncate">
                      {video.localDiskPath || `${project.folderPath}/${video.relativePath}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewSource(video)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
                  >
                    <Eye className="h-3.5 w-3.5 text-zinc-400" />
                    <span>Preview</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onAnalyzeSource(video)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                    <span>Analyze</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendToStudio(video)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-zinc-100 px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-white whitespace-nowrap shrink-0"
                  >
                    <Sliders className="h-3.5 w-3.5" />
                    <span>Send to Studio</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ThumbnailPreviewModal
        isOpen={Boolean(previewSource)}
        onClose={() => setPreviewSource(null)}
        title={previewSource?.filename || ''}
        subtitle={previewSource?.origin === 'local' ? 'Local Source' : 'YouTube Source'}
        imageUrl={previewSource?.thumbnailUrl || project.thumbnailUrl}
        initialAspect="16:9"
        metadata={
          previewSource
            ? [
                previewSource.resolution,
                previewSource.quality,
                previewSource.durationFormatted,
                `${previewSource.sizeMb} MB`,
              ]
            : []
        }
        pathLabel={
          previewSource
            ? previewSource.localDiskPath || `${project.folderPath}/${previewSource.relativePath}`
            : undefined
        }
        durationLabel={previewSource?.durationFormatted}
        channelName={`@${project.slug.replace(/-/g, '')}`}
        actions={
          previewSource ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = previewSource;
                  setPreviewSource(null);
                  onAnalyzeSource(target);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                <span>Analyze</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = previewSource;
                  setPreviewSource(null);
                  onSendToStudio(target);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 whitespace-nowrap shrink-0"
              >
                <Sliders className="h-3.5 w-3.5" />
                <span>Send to Studio</span>
              </button>
            </>
          ) : null
        }
      />

      <ThumbnailPreviewModal
        isOpen={previewStaged && Boolean(stagedVideo)}
        onClose={() => setPreviewStaged(false)}
        title={stagedVideo?.filename || stagedVideo?.file.name || ''}
        subtitle="Staged Local Video"
        imageUrl={stagedVideo?.thumbnailDataUrl}
        initialAspect="16:9"
        metadata={
          stagedVideo
            ? [
                stagedVideo.resolution,
                stagedVideo.quality,
                formatSecondsToTimecode(stagedVideo.durationSeconds),
                `${stagedVideo.sizeMb} MB`,
              ]
            : []
        }
        durationLabel={
          stagedVideo ? formatSecondsToTimecode(stagedVideo.durationSeconds) : undefined
        }
        channelName={`@${project.slug.replace(/-/g, '')}`}
      />
    </div>
  );
}
