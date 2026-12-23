import { useEffect, useState, type ChangeEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  FileAudio,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { SAMPLE_TRANSCRIPT } from '../data/seedProjects';
import { localFileRegistry } from '../services/localFileRegistry';
import type {
  ClipCaptionBundle,
  ProjectData,
  ThumbnailDimensions,
  ThumbnailSource,
  ViralClip,
} from '../types/studio';
import {
  buildAnalysisExportFilename,
  downloadTextFile,
  formatViralMomentsJson,
  formatViralMomentsMarkdown,
  resolveClipTagline,
} from '../utils/analysisExport';
import {
  getClipThumbnailTimestampSeconds,
  normalizeUploadedThumbnail,
  type ThumbnailAspect,
} from '../utils/analysisThumbnail';
import { getUtf8ByteLength } from '../utils/fileSize';
import { validateBrowserMediaSize } from '../utils/audioExtractor';
import type { ProgressUpdate } from '../utils/processProgress';
import { formatSecondsToTimecode, parseSrt } from '../utils/timecode';
import {
  buildCheckpointKey,
  clearTranscriptionCheckpoint,
  findLatestProjectCheckpoint,
  formatCheckpointSummary,
  loadTranscriptionCheckpoint,
} from '../utils/transcriptionCheckpoint';
import { DownloadPreviewModal } from './DownloadPreviewModal';
import { MediaFallbackImage } from './MediaFallbackImage';
import { ProcessProgressBar } from './ProcessProgressBar';
import { ThumbnailPreviewModal } from './ThumbnailPreviewModal';

interface ViralAnalysisTabProps {
  project: ProjectData;
  selectedSourceId: string | null;
  onSelectSourceId: (sourceId: string | null) => void;
  isAnalyzing: boolean;
  analyzeError: string | null;
  isTranscribingLocal: boolean;
  localAnalysisProgress: ProgressUpdate | null;
  transcribeLocalError: string | null;
  isGeneratingCaptions: boolean;
  captionsError: string | null;
  isSavingCaptions: boolean;
  lastAnalysisCacheSaved?: number | null;
  lastCaptionsCacheSaved?: number | null;
  onClearAiCache: () => Promise<{ ok: boolean; cleared: number }>;
  onRunAnalysis: (payload: {
    transcript: string;
    youtubeUrl: string;
    projectTitle: string;
    bypassCache?: boolean;
  }) => void;
  onSaveSourceDiskPath: (sourceVideoId: string, diskPath: string) => void;
  onAnalyzeLocalVideo: (
    opts: {
      file?: File;
      diskPath?: string;
      sourceVideoId?: string;
      fresh?: boolean;
      checkpointKey?: string;
    },
    onTranscriptReady: (transcript: string) => void
  ) => Promise<void>;
  onGenerateAndOpenStudio: (
    clip: ViralClip,
    openStudioAfter: boolean,
    bypassCache?: boolean
  ) => Promise<void>;
  onSaveCaptions: (bundle: ClipCaptionBundle) => void;
  onGenerateClipThumbnail: (req: {
    clipId: string;
    range: string;
    sourceVideoId?: string;
    diskPath?: string;
    fallbackThumbnailUrl?: string;
    timestampSeconds?: number;
    aspect?: ThumbnailAspect;
    thumbnailSource?: ThumbnailSource;
    customImageDataUrl?: string;
  }) => Promise<{
    clipId: string;
    thumbnailUrl: string;
    thumbnailPath?: string;
    thumbnailTimestamp: number;
    thumbnailSource: ThumbnailSource;
    thumbnailDimensions: ThumbnailDimensions;
  }>;
  onOpenInStudio: (bundle: ClipCaptionBundle, clip?: ViralClip) => void;
}

export function ViralAnalysisTab({
  project,
  selectedSourceId,
  onSelectSourceId,
  isAnalyzing,
  analyzeError,
  isTranscribingLocal,
  localAnalysisProgress,
  transcribeLocalError,
  isGeneratingCaptions,
  captionsError,
  isSavingCaptions,
  lastAnalysisCacheSaved,
  lastCaptionsCacheSaved,
  onClearAiCache,
  onRunAnalysis,
  onSaveSourceDiskPath,
  onAnalyzeLocalVideo,
  onGenerateAndOpenStudio,
  onSaveCaptions,
  onGenerateClipThumbnail,
  onOpenInStudio,
}: ViralAnalysisTabProps) {
  const [transcript, setTranscript] = useState(project.transcript || '');
  const [youtubeUrl, setYoutubeUrl] = useState(project.youtubeUrl || '');
  const [selectedClipId, setSelectedClipId] = useState<string>(
    project.analyzedClips[0]?.id ?? 'custom'
  );

  const initialClip = project.analyzedClips[0] ?? null;
  const activeBundle = project.captionsByClip[selectedClipId] ?? null;

  const [srtContent, setSrtContent] = useState(
    activeBundle?.srtContent ?? (initialClip ? '' : project.savedRenderConfig.srtContent ?? '')
  );
  const [ytTitle, setYtTitle] = useState(
    activeBundle?.title ??
      (initialClip ? initialClip.title.slice(0, 60) : project.savedRenderConfig.youtubeTitle ?? '')
  );
  const [ytDescription, setYtDescription] = useState(
    activeBundle?.description ??
      (initialClip ? resolveClipTagline(initialClip) : project.savedRenderConfig.youtubeDescription ?? '')
  );
  const [hashtagsText, setHashtagsText] = useState(
    (
      activeBundle?.hashtags ??
      (initialClip ? ['#Shorts'] : project.savedRenderConfig.hashtags ?? ['#Shorts'])
    ).join(' ')
  );
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [fileHandleVersion, setFileHandleVersion] = useState(0);
  const [checkpointVersion, setCheckpointVersion] = useState(0);
  const [pendingExport, setPendingExport] = useState<{
    title: string;
    filename: string;
    content: string;
    mimeType: string;
    fileType: string;
  } | null>(null);
  const [generatingClipId, setGeneratingClipId] = useState<string | null>(null);
  const [batchThumbProgress, setBatchThumbProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [thumbErrors, setThumbErrors] = useState<Record<string, string>>({});
  const [batchThumbError, setBatchThumbError] = useState<string | null>(null);
  const [previewClipId, setPreviewClipId] = useState<string | null>(null);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);
  const [isClearingCache, setIsClearingCache] = useState(false);

  const effectiveSource =
    project.sources.find((s) => s.id === selectedSourceId) ??
    project.sources[0] ??
    null;
  const registryKey = effectiveSource?.id ?? `adhoc-${project.id}`;
  // Read fileHandleVersion so re-attaching a local file re-evaluates immediately
  const activeLocalFile =
    fileHandleVersion >= 0 ? localFileRegistry.get(registryKey) : undefined;
  const [diskPath, setDiskPath] = useState(effectiveSource?.localDiskPath ?? '');

  useEffect(() => {
    setDiskPath(effectiveSource?.localDiskPath ?? '');
  }, [effectiveSource?.id, effectiveSource?.localDiskPath]);

  useEffect(() => {
    setCheckpointVersion((v) => v + 1);
  }, [isTranscribingLocal, isAnalyzing, project.id]);

  const browserOversizeWarning = activeLocalFile
    ? validateBrowserMediaSize(activeLocalFile.size, activeLocalFile.name)
    : null;
  const cleanDiskPath = diskPath.trim();
  const canTranscribeLocal = Boolean(cleanDiskPath || (activeLocalFile && !browserOversizeWarning));

  const activeCheckpointKey = buildCheckpointKey({
    projectId: project.id,
    sourceVideoId: effectiveSource?.id,
    diskPath: cleanDiskPath,
    file: activeLocalFile
      ? {
          name: activeLocalFile.name,
          size: activeLocalFile.size,
          lastModified: activeLocalFile.lastModified,
        }
      : undefined,
  });

  const savedCheckpoint =
    checkpointVersion >= 0
      ? loadTranscriptionCheckpoint(activeCheckpointKey) ??
        findLatestProjectCheckpoint(project.id)
      : null;
  const checkpointSummary = savedCheckpoint
    ? formatCheckpointSummary(savedCheckpoint)
    : null;

  useEffect(() => {
    setTranscript(project.transcript || '');
    setYoutubeUrl(project.youtubeUrl || '');
    const firstClip = project.analyzedClips[0] ?? null;
    const firstClipId = firstClip?.id ?? 'custom';
    setSelectedClipId(firstClipId);
    const bundle = project.captionsByClip[firstClipId] ?? null;
    setSrtContent(
      bundle?.srtContent ?? (firstClip ? '' : project.savedRenderConfig.srtContent ?? '')
    );
    setYtTitle(
      bundle?.title ??
        (firstClip ? firstClip.title.slice(0, 60) : project.savedRenderConfig.youtubeTitle ?? '')
    );
    setYtDescription(
      bundle?.description ??
        (firstClip ? resolveClipTagline(firstClip) : project.savedRenderConfig.youtubeDescription ?? '')
    );
    setHashtagsText(
      (
        bundle?.hashtags ??
        (firstClip ? ['#Shorts'] : project.savedRenderConfig.hashtags ?? ['#Shorts'])
      ).join(' ')
    );
  }, [project.id]);

  useEffect(() => {
    if (project.transcript) {
      setTranscript(project.transcript);
    }
  }, [project.transcript]);

  // Sync editor strictly to selected clip — never leave another clip's title or SRT behind
  useEffect(() => {
    const bundle = project.captionsByClip[selectedClipId];
    if (bundle) {
      setSrtContent(bundle.srtContent);
      setYtTitle(bundle.title);
      setYtDescription(bundle.description);
      setHashtagsText(bundle.hashtags.join(' '));
      return;
    }
    const clip = project.analyzedClips.find((c) => c.id === selectedClipId);
    if (clip) {
      setSrtContent('');
      setYtTitle(clip.title.slice(0, 60));
      setYtDescription(resolveClipTagline(clip));
      setHashtagsText('#Shorts');
    }
  }, [project.captionsByClip, project.analyzedClips, selectedClipId]);

  const parsedCues = parseSrt(srtContent);
  const selectedClip = project.analyzedClips.find((c) => c.id === selectedClipId);

  const parseHashtags = (): string[] => {
    return hashtagsText
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith('#') ? t : `#${t}`));
  };

  const handleCopy = async (field: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1500);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleAnalyzeClick = () => {
    if (!transcript.trim() && !youtubeUrl.trim()) {
      setFormError('Paste a transcript, YouTube URL, or attach a local video before running analysis.');
      return;
    }
    setFormError(null);
    onRunAnalysis({
      transcript: transcript.trim(),
      youtubeUrl: youtubeUrl.trim(),
      projectTitle: project.title,
    });
  };

  const handleAttachLocalFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    localFileRegistry.set(registryKey, file);
    setFormError(null);
    setFileHandleVersion((v) => v + 1);
    e.target.value = '';
  };

  const handleAnalyzeLocalClick = (fresh?: boolean) => {
    if (!cleanDiskPath && !activeLocalFile) {
      setFormError('Enter a Local Disk Path or attach a local audio/video file before transcribing.');
      return;
    }
    if (!cleanDiskPath && browserOversizeWarning) {
      setFormError(browserOversizeWarning);
      return;
    }
    if (effectiveSource && cleanDiskPath !== (effectiveSource.localDiskPath ?? '')) {
      onSaveSourceDiskPath(effectiveSource.id, cleanDiskPath);
    }
    setFormError(null);
    void onAnalyzeLocalVideo(
      {
        file: activeLocalFile,
        diskPath: cleanDiskPath || undefined,
        sourceVideoId: effectiveSource?.id,
        fresh,
      },
      (generatedTranscript) => {
        setTranscript(generatedTranscript);
      }
    );
  };

  const handleResumeCheckpoint = () => {
    if (!savedCheckpoint) return;
    const resumedDiskPath = cleanDiskPath || savedCheckpoint.diskPath || '';
    const resumedSourceId = effectiveSource?.id || savedCheckpoint.sourceVideoId;
    if (
      !savedCheckpoint.transcriptComplete &&
      !resumedDiskPath &&
      !resumedSourceId &&
      !activeLocalFile
    ) {
      setFormError(
        `Attach "${savedCheckpoint.sourceLabel}" above to resume transcription from chunk ${(checkpointSummary?.completedCount ?? 0) + 1}.`
      );
      return;
    }
    if (!resumedDiskPath && activeLocalFile && browserOversizeWarning) {
      setFormError(browserOversizeWarning);
      return;
    }
    if (resumedDiskPath && !cleanDiskPath) {
      setDiskPath(resumedDiskPath);
    }
    setFormError(null);
    void onAnalyzeLocalVideo(
      {
        file: activeLocalFile,
        diskPath: resumedDiskPath || undefined,
        sourceVideoId: resumedSourceId,
        checkpointKey: savedCheckpoint.key,
      },
      (generatedTranscript) => {
        setTranscript(generatedTranscript);
      }
    );
  };

  const handleDiscardCheckpoint = () => {
    if (!savedCheckpoint) return;
    clearTranscriptionCheckpoint(savedCheckpoint.key);
    setCheckpointVersion((v) => v + 1);
  };

  const buildBundle = (): ClipCaptionBundle => ({
    clipId: selectedClip?.id || selectedClipId || 'custom',
    range: selectedClip?.range || project.savedRenderConfig.range || '00:15-00:48',
    srtContent,
    title: ytTitle.trim().slice(0, 60),
    description: ytDescription.trim(),
    hashtags: parseHashtags(),
    updatedAt: new Date().toISOString(),
  });

  const previewClip =
    previewClipId ? project.analyzedClips.find((c) => c.id === previewClipId) ?? null : null;

  const isBatchGeneratingThumbs = batchThumbProgress !== null;
  const isBusyGeneratingThumbs = isBatchGeneratingThumbs || generatingClipId !== null;

  const generateThumbnailForClip = async (
    clip: ViralClip,
    options?: {
      timestampSeconds?: number;
      aspect?: ThumbnailAspect;
      thumbnailSource?: ThumbnailSource;
      customImageDataUrl?: string;
    }
  ): Promise<boolean> => {
    setGeneratingClipId(clip.id);
    setThumbErrors((prev) => {
      if (!(clip.id in prev)) return prev;
      const next = { ...prev };
      delete next[clip.id];
      return next;
    });
    try {
      const startSeconds = getClipThumbnailTimestampSeconds(clip.range);
      await onGenerateClipThumbnail({
        clipId: clip.id,
        range: clip.range,
        sourceVideoId: effectiveSource?.id,
        diskPath: cleanDiskPath || effectiveSource?.localDiskPath || undefined,
        fallbackThumbnailUrl: effectiveSource?.thumbnailUrl || project.thumbnailUrl,
        timestampSeconds: options?.timestampSeconds ?? startSeconds,
        aspect: options?.aspect ?? '16:9',
        thumbnailSource:
          options?.thumbnailSource ??
          (options?.customImageDataUrl
            ? 'upload'
            : options?.timestampSeconds != null
              ? 'custom-timestamp'
              : 'start'),
        customImageDataUrl: options?.customImageDataUrl,
      });
      return true;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to extract frame thumbnail.';
      setThumbErrors((prev) => ({ ...prev, [clip.id]: message }));
      return false;
    } finally {
      setGeneratingClipId((current) => (current === clip.id ? null : current));
    }
  };

  const handleUploadThumbnailForClip = async (
    clip: ViralClip,
    file: File,
    aspect: ThumbnailAspect
  ): Promise<void> => {
    setGeneratingClipId(clip.id);
    setThumbErrors((prev) => {
      if (!(clip.id in prev)) return prev;
      const next = { ...prev };
      delete next[clip.id];
      return next;
    });
    try {
      const normalized = await normalizeUploadedThumbnail(file, aspect);
      await onGenerateClipThumbnail({
        clipId: clip.id,
        range: clip.range,
        sourceVideoId: effectiveSource?.id,
        diskPath: cleanDiskPath || effectiveSource?.localDiskPath || undefined,
        fallbackThumbnailUrl: effectiveSource?.thumbnailUrl || project.thumbnailUrl,
        timestampSeconds:
          clip.thumbnailTimestamp ?? getClipThumbnailTimestampSeconds(clip.range),
        aspect,
        thumbnailSource: 'upload',
        customImageDataUrl: normalized.dataUrl,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to process uploaded thumbnail image.';
      setThumbErrors((prev) => ({ ...prev, [clip.id]: message }));
    } finally {
      setGeneratingClipId((current) => (current === clip.id ? null : current));
    }
  };

  const handleGenerateAllThumbnails = async () => {
    const clips = project.analyzedClips;
    if (clips.length === 0 || isBusyGeneratingThumbs) return;
    setBatchThumbError(null);
    setBatchThumbProgress({ completed: 0, total: clips.length });
    const failedTitles: string[] = [];
    for (let i = 0; i < clips.length; i += 1) {
      const ok = await generateThumbnailForClip(clips[i]);
      if (!ok) {
        failedTitles.push(`#${clips[i].rank}`);
      }
      setBatchThumbProgress({ completed: i + 1, total: clips.length });
    }
    setBatchThumbProgress(null);
    if (failedTitles.length > 0) {
      setBatchThumbError(
        `Could not generate thumbnails for ${failedTitles.join(', ')}. Check individual cards for details.`
      );
    }
  };

  return (
    <div className="space-y-8">
      {/* Section 1: Transcript & Gemini Viral Discovery */}
      <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              Clip Caption Analyst
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Identifies up to 10 high-retention 15–55s moments with spoiler-free 3–8 word intro hooks.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="clear-ai-cache-btn"
              disabled={isClearingCache}
              onClick={() => {
                setIsClearingCache(true);
                void onClearAiCache()
                  .then((res) => {
                    setCacheNotice(
                      res.cleared > 0
                        ? `Cleared ${res.cleared} cached result${res.cleared === 1 ? '' : 's'}.`
                        : 'AI token cache is already empty.'
                    );
                    window.setTimeout(() => setCacheNotice(null), 2500);
                  })
                  .catch(() => {
                    setCacheNotice('Could not clear AI cache.');
                    window.setTimeout(() => setCacheNotice(null), 2500);
                  })
                  .finally(() => setIsClearingCache(false));
              }}
              className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {isClearingCache ? 'Clearing...' : 'Clear AI Cache'}
            </button>
            <button
              type="button"
              onClick={() => setTranscript(SAMPLE_TRANSCRIPT)}
              className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
            >
              Load Sample Transcript
            </button>
          </div>
        </div>
        {cacheNotice ? (
          <p className="mb-3 text-xs text-zinc-400" role="status">
            {cacheNotice}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-4">
          {/* Local Source Video Transcription Selector */}
          <div className="rounded-md border border-zinc-800 bg-zinc-950/70 p-3.5 space-y-2.5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-7">
                <label
                  htmlFor="analysis-source-video"
                  className="block text-xs font-medium text-zinc-300 mb-1.5"
                >
                  Local Video Source for Transcription
                </label>
                <select
                  id="analysis-source-video"
                  value={effectiveSource?.id ?? ''}
                  onChange={(e) => onSelectSourceId(e.target.value || null)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-amber-500 focus:outline-none"
                >
                  {project.sources.length === 0 ? (
                    <option value="">No project source imported yet (attach a file directly)</option>
                  ) : (
                    project.sources.map((src) => (
                      <option key={src.id} value={src.id}>
                        {src.filename} ({src.resolution} · {src.durationFormatted}
                        {src.origin === 'local' ? ' · Local' : ''})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="md:col-span-5 flex flex-wrap items-center justify-between gap-2 md:justify-end">
                <input
                  id="reattach-local-video"
                  type="file"
                  accept="video/*,audio/*,.mp4,.mov,.mkv,.webm,.m4v,.mp3,.wav,.m4a,.aac"
                  onChange={handleAttachLocalFile}
                  className="sr-only"
                />
                <label
                  htmlFor="reattach-local-video"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-amber-400" />
                  <span>
                    {activeLocalFile ? 'Swap Audio / Video File' : 'Attach Audio / Video File'}
                  </span>
                </label>
              </div>
            </div>

            <div>
              <label
                htmlFor="analysis-disk-path"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Local Disk Path (for 5 GB+ files via server ffmpeg)
              </label>
              <input
                id="analysis-disk-path"
                type="text"
                value={diskPath}
                onChange={(e) => setDiskPath(e.target.value)}
                onBlur={() => {
                  if (effectiveSource && cleanDiskPath !== (effectiveSource.localDiskPath ?? '')) {
                    onSaveSourceDiskPath(effectiveSource.id, cleanDiskPath);
                  }
                }}
                placeholder="~/Desktop/clipping_content/Man On_Ep 12_Donovan V2.mp4"
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 tabular-nums">
              {cleanDiskPath ? (
                <>
                  <span className="font-mono text-emerald-400">
                    Server ffmpeg disk mode
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-zinc-200 truncate max-w-md">
                    {cleanDiskPath}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Extracts 16 kHz mono audio in 90-second anchored chunks</span>
                </>
              ) : activeLocalFile ? (
                browserOversizeWarning ? (
                  <span className="text-amber-400">
                    {browserOversizeWarning}
                  </span>
                ) : (
                  <>
                    <span className="font-mono text-emerald-400">
                      Browser session file active
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-zinc-200 truncate max-w-xs">
                      {activeLocalFile.name}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">
                      {Math.max(0.1, Math.round((activeLocalFile.size / (1024 * 1024)) * 10) / 10)} MB
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Extracts 16 kHz mono audio in 90-second anchored chunks</span>
                  </>
                )
              ) : (
                <span>
                  {effectiveSource
                    ? `Enter the Local Disk Path for "${effectiveSource.filename}" (for local ffmpeg) or attach an MP3/WAV/MP4 file for browser preview.`
                    : 'Enter a Local Disk Path above (local machine) or attach an MP3/WAV/MP4 file (browser preview).'}
                </span>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="analysis-url"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              YouTube URL Context (optional for local videos)
            </label>
            <input
              id="analysis-url"
              type="url"
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <label
                  htmlFor="analysis-transcript"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Timestamped Video Transcript
                </label>
                {project.transcriptPath ? (
                  <span
                    data-testid="transcript-saved-path"
                    className="font-mono text-[11px] text-emerald-400"
                  >
                    Saved: {project.transcriptPath}
                  </span>
                ) : null}
              </div>

              <button
                type="button"
                data-testid="download-transcript-btn"
                disabled={!transcript.trim()}
                onClick={() =>
                  setPendingExport({
                    title: 'Transcript Download Preview',
                    filename: buildAnalysisExportFilename(project.slug, 'transcript'),
                    content: transcript.trim() + '\n',
                    mimeType: 'text/plain;charset=utf-8',
                    fileType: 'TXT · Plain Text Transcript',
                  })
                }
                className="inline-flex items-center gap-1.5 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Download className="h-3 w-3" />
                <span>Download .txt</span>
              </button>
            </div>
            <textarea
              id="analysis-transcript"
              rows={6}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder="[04:12] Speaker: Paste your timestamped transcript here, or transcribe a local video above..."
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2.5 font-mono text-xs leading-relaxed text-zinc-200 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
            />
          </div>

          {savedCheckpoint && checkpointSummary && !isTranscribingLocal && !isAnalyzing ? (
            <div
              data-testid="resume-checkpoint-banner"
              className="rounded-md border border-amber-500/40 bg-amber-950/20 px-4 py-3 space-y-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-semibold text-amber-300">
                    {checkpointSummary.headline}
                  </div>
                  <p className="text-xs text-zinc-300 break-words">
                    {checkpointSummary.detail}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleDiscardCheckpoint}
                    className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Discard</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleResumeCheckpoint}
                    className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Resume from Failure</span>
                  </button>
                </div>
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full bg-amber-500 transition-all duration-300"
                  style={{ width: `${checkpointSummary.percent}%` }}
                />
              </div>
            </div>
          ) : null}

          {(formError || transcribeLocalError || analyzeError) ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-red-400" role="alert">
              <span>{formError || transcribeLocalError || analyzeError}</span>
              {analyzeError && transcript.trim() && !isAnalyzing && !savedCheckpoint ? (
                <button
                  type="button"
                  onClick={handleAnalyzeClick}
                  className="inline-flex items-center gap-1 rounded border border-red-500/40 bg-red-950/30 px-2.5 py-1 text-[11px] font-medium text-red-200 hover:bg-red-950/60"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Retry Analysis</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {(isTranscribingLocal || isAnalyzing) ? (
            <ProcessProgressBar
              testId="analysis-progress-bar"
              label={
                isTranscribingLocal
                  ? 'Transcribing audio & discovering viral clips'
                  : 'Running Clip Caption Analyst'
              }
              progress={isTranscribingLocal ? (localAnalysisProgress?.progress ?? 10) : null}
              stage={isTranscribingLocal ? localAnalysisProgress?.stage : undefined}
              stages={
                isAnalyzing
                  ? [
                      { at: 0, label: 'Sending transcript & context to Gemini...' },
                      { at: 35, label: 'Identifying top 15–55s retention windows...' },
                      { at: 72, label: 'Scoring viral potential & 3.0s intro hooks...' },
                    ]
                  : []
              }
            />
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 text-xs text-zinc-400">
              {lastAnalysisCacheSaved ? (
                <span data-testid="analysis-cache-hit-note" className="text-emerald-400">
                  Loaded from token cache · saved ~{lastAnalysisCacheSaved.toLocaleString()} tokens
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={!canTranscribeLocal || isTranscribingLocal || isAnalyzing}
                onClick={() => handleAnalyzeLocalClick(false)}
                className="inline-flex items-center gap-2 rounded-md border border-amber-500/60 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-amber-300 transition-colors hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <FileAudio className="h-3.5 w-3.5" />
                <span>
                  {isTranscribingLocal
                    ? 'Transcribing & Analyzing...'
                    : 'Transcribe & Analyze Video'}
                </span>
              </button>

              {transcript.trim() && canTranscribeLocal ? (
                <button
                  type="button"
                  data-testid="retranscribe-fresh-btn"
                  disabled={isTranscribingLocal || isAnalyzing}
                  onClick={() => handleAnalyzeLocalClick(true)}
                  title="Rebuild transcript with fresh 90s code-anchored timestamps (bypasses old cache)"
                  className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-zinc-300" />
                  <span>Re-transcribe Fresh</span>
                </button>
              ) : null}

              <button
                type="button"
                onClick={handleAnalyzeClick}
                disabled={isAnalyzing || isTranscribingLocal}
                className="inline-flex items-center gap-2 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{isAnalyzing ? 'Analyzing Transcript...' : 'Analyze Viral Moments'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Ranked Clips + SRT & Metadata Editor */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        {/* Ranked Clips List */}
        <section className="xl:col-span-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-zinc-100">
                Ranked Viral Moments
              </h3>
              <span className="text-xs text-zinc-400 tabular-nums">
                {project.analyzedClips.length} moments
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="generate-all-thumbnails-btn"
                disabled={project.analyzedClips.length === 0 || isBusyGeneratingThumbs}
                onClick={() => void handleGenerateAllThumbnails()}
                className="inline-flex items-center gap-1.5 rounded border border-amber-500/60 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-40 whitespace-nowrap"
              >
                {isBatchGeneratingThumbs ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <ImageIcon className="h-3 w-3" />
                )}
                <span>
                  {isBatchGeneratingThumbs && batchThumbProgress
                    ? `Generating ${batchThumbProgress.completed}/${batchThumbProgress.total}...`
                    : 'Generate All'}
                </span>
              </button>
              <button
                type="button"
                data-testid="download-moments-json-btn"
                disabled={project.analyzedClips.length === 0}
                onClick={() =>
                  setPendingExport({
                    title: 'Viral Moments JSON Preview',
                    filename: buildAnalysisExportFilename(project.slug, 'moments-json'),
                    content: formatViralMomentsJson(project.title, project.analyzedClips) + '\n',
                    mimeType: 'application/json;charset=utf-8',
                    fileType: 'JSON · Structured Viral Moments',
                  })
                }
                className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3 w-3" />
                <span>JSON</span>
              </button>
              <button
                type="button"
                data-testid="download-moments-md-btn"
                disabled={project.analyzedClips.length === 0}
                onClick={() =>
                  setPendingExport({
                    title: 'Viral Moments Markdown Preview',
                    filename: buildAnalysisExportFilename(project.slug, 'moments-md'),
                    content: formatViralMomentsMarkdown(project.title, project.analyzedClips),
                    mimeType: 'text/markdown;charset=utf-8',
                    fileType: 'Markdown · Viral Moments Summary',
                  })
                }
                className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3 w-3" />
                <span>Markdown</span>
              </button>
            </div>
          </div>
          {batchThumbError ? (
            <p className="text-xs text-red-400" role="alert">
              {batchThumbError}
            </p>
          ) : null}
          {(project.viralMomentsJsonPath || project.viralMomentsMdPath) ? (
            <p className="font-mono text-[11px] text-zinc-500">
              Saved: {[project.viralMomentsJsonPath, project.viralMomentsMdPath].filter(Boolean).join(' · ')}
            </p>
          ) : null}

          {project.analyzedClips.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 p-8 text-center">
              <Sparkles className="mx-auto h-5 w-5 text-zinc-600 mb-2" />
              <p className="text-sm font-medium text-zinc-300">
                No analyzed clips yet
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Run the Clip Caption Analyst above to surface top retention windows.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {project.analyzedClips.map((clip) => {
                const isSelected = clip.id === selectedClipId;
                return (
                  <article
                    key={clip.id}
                    className={`rounded-lg border p-4 transition-colors ${
                      isSelected
                        ? 'border-amber-500/60 bg-zinc-900/70'
                        : 'border-zinc-800 bg-zinc-900/30 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs text-zinc-400 tabular-nums">
                          <span className="font-mono font-semibold text-zinc-200">
                            #{clip.rank}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-zinc-200">{clip.range}</span>
                          <span aria-hidden="true">·</span>
                          <span>{clip.duration}s</span>
                        </div>
                        <h4 className="mt-1 text-sm font-semibold text-zinc-100">
                          {clip.title}
                        </h4>
                        <p
                          data-testid="moment-tagline"
                          className="mt-1 text-xs text-zinc-300 leading-snug"
                        >
                          <span className="text-zinc-500 font-medium">Tagline: </span>
                          {resolveClipTagline(clip)}
                        </p>
                      </div>

                      <div className="shrink-0 text-right tabular-nums">
                        <div className="text-sm font-semibold text-amber-400 font-mono">
                          {clip.viralScore}/100
                        </div>
                        <div className="text-[11px] text-zinc-500">viral score</div>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start">
                      {/* 16:9 Moment Preview Thumbnail */}
                      <div className="w-full sm:w-44 shrink-0 space-y-1.5">
                        {clip.thumbnailUrl ? (
                          <button
                            type="button"
                            data-testid={`moment-thumbnail-${clip.id}`}
                            onClick={() => setPreviewClipId(clip.id)}
                            className="group relative block aspect-video w-full overflow-hidden rounded-md border border-zinc-800 bg-black text-left focus:outline-none focus:ring-2 focus:ring-amber-500"
                            aria-label={`Preview thumbnail for moment #${clip.rank}: ${clip.title}`}
                          >
                            <MediaFallbackImage
                              src={clip.thumbnailUrl}
                              alt={`Moment #${clip.rank} preview frame`}
                              fallbackLabel="Preview unavailable"
                              isLoading={generatingClipId === clip.id}
                              loadingLabel={`Capturing ${formatSecondsToTimecode(getClipThumbnailTimestampSeconds(clip.range))}...`}
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                            />
                            <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/45">
                              <span className="inline-flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-[11px] font-medium text-zinc-100 opacity-0 transition-opacity group-hover:opacity-100">
                                <Eye className="h-3 w-3 text-amber-400" />
                                <span>Preview</span>
                              </span>
                            </div>
                            {clip.thumbnailSource && clip.thumbnailSource !== 'start' ? (
                              <span className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-black/80 px-1 py-0.5 font-mono text-[9px] uppercase text-amber-300">
                                {clip.thumbnailSource === 'upload' ? 'Upload' : 'Custom'}
                              </span>
                            ) : null}
                            {clip.thumbnailTimestamp != null ? (
                              <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded bg-black/80 px-1 py-0.5 font-mono text-[10px] text-zinc-100 tabular-nums">
                                {formatSecondsToTimecode(clip.thumbnailTimestamp)}
                              </span>
                            ) : null}
                          </button>
                        ) : (
                          <div
                            data-testid={`moment-thumbnail-empty-${clip.id}`}
                            className="relative flex aspect-video w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-md border border-dashed border-zinc-800 bg-zinc-950/60 px-2 text-center"
                          >
                            {generatingClipId === clip.id ? (
                              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-zinc-900/90 animate-pulse">
                                <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                                <span className="text-[11px] text-zinc-300 font-mono tabular-nums">
                                  Capturing {formatSecondsToTimecode(getClipThumbnailTimestampSeconds(clip.range))}...
                                </span>
                              </div>
                            ) : (
                              <>
                                <ImageIcon className="h-4 w-4 text-zinc-600" />
                                <span className="text-[11px] text-zinc-500">
                                  Start @ {formatSecondsToTimecode(getClipThumbnailTimestampSeconds(clip.range))}
                                </span>
                              </>
                            )}
                          </div>
                        )}

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid={`generate-thumbnail-btn-${clip.id}`}
                            disabled={isBusyGeneratingThumbs}
                            onClick={() => void generateThumbnailForClip(clip)}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap"
                          >
                            {generatingClipId === clip.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <ImageIcon className="h-3 w-3 text-amber-400" />
                            )}
                            <span>
                              {generatingClipId === clip.id
                                ? 'Generating...'
                                : clip.thumbnailUrl
                                  ? 'Regenerate'
                                  : 'Generate'}
                            </span>
                          </button>

                          {clip.thumbnailUrl ? (
                            <button
                              type="button"
                              data-testid={`preview-thumbnail-btn-${clip.id}`}
                              onClick={() => setPreviewClipId(clip.id)}
                              className="inline-flex items-center justify-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                              aria-label={`Open full preview for moment #${clip.rank}`}
                            >
                              <Eye className="h-3 w-3" />
                              <span>Preview</span>
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div className="rounded border border-zinc-800/80 bg-zinc-950/70 px-3 py-2">
                          <div className="text-[11px] text-zinc-500">
                            3.0s Still Intro Hook
                          </div>
                          <div className="mt-0.5 text-xs font-medium text-zinc-100">
                            “{clip.hookCaption}”
                          </div>
                        </div>

                        <p className="text-xs leading-relaxed text-zinc-400">
                          {clip.hookMechanism}
                        </p>
                      </div>
                    </div>

                    {thumbErrors[clip.id] ? (
                      <p className="mt-2 text-xs text-red-400" role="alert">
                        {thumbErrors[clip.id]}
                      </p>
                    ) : null}

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/70">
                      <button
                        type="button"
                        onClick={() => setSelectedClipId(clip.id)}
                        className="text-xs font-medium text-zinc-300 hover:text-zinc-100"
                      >
                        {isSelected ? 'Editing Captions' : 'Load in Editor'}
                      </button>

                      {(() => {
                        const existingBundle = project.captionsByClip[clip.id];
                        return (
                          <button
                            type="button"
                            disabled={isGeneratingCaptions}
                            onClick={() => {
                              setSelectedClipId(clip.id);
                              if (existingBundle) {
                                onOpenInStudio(existingBundle, clip);
                              } else {
                                void onGenerateAndOpenStudio(clip, true);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-md bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>
                              {isGeneratingCaptions && selectedClipId === clip.id
                                ? 'Generating SRT...'
                                : existingBundle
                                  ? 'Open in Studio (Saved)'
                                  : 'Generate SRT & Open in Studio'}
                            </span>
                          </button>
                        );
                      })()}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Built-in Editable SRT & Metadata Panel */}
        <section className="xl:col-span-6 rounded-lg border border-zinc-800 bg-zinc-900/40 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                SRT Cue Editor & Shorts Metadata
              </h3>
              <p className="mt-0.5 text-xs text-zinc-400">
                {selectedClip ? (
                  <>
                    Editing <span className="font-mono text-zinc-200">#{selectedClip.rank} · {selectedClip.range}</span> —{' '}
                  </>
                ) : null}
                Dialogue starts at <span className="font-mono text-zinc-200">00:00:00,000</span>{' '}
                — renderer auto-shifts <span className="font-mono text-amber-400">+3.0s</span> after still intro.
              </p>
            </div>
            {selectedClip ? (
              <button
                type="button"
                disabled={isGeneratingCaptions}
                onClick={() => void onGenerateAndOpenStudio(selectedClip, false, true)}
                className="rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
              >
                {isGeneratingCaptions ? 'Generating...' : 'Regenerate with Gemini'}
              </button>
            ) : null}
          </div>

          {lastCaptionsCacheSaved ? (
            <p data-testid="captions-cache-hit-note" className="text-xs text-emerald-400">
              Loaded from token cache · saved ~{lastCaptionsCacheSaved.toLocaleString()} tokens
            </p>
          ) : null}

          {captionsError ? (
            <p className="text-xs text-red-400" role="alert">
              {captionsError}
            </p>
          ) : null}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="srt-raw-editor"
                className="text-xs font-medium text-zinc-300"
              >
                Synced .srt Captions ({parsedCues.length} cues · 2–7 words/cue)
              </label>
              <button
                type="button"
                onClick={() => void handleCopy('srt', srtContent)}
                className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-100"
              >
                {copiedField === 'srt' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy SRT</span>
                  </>
                )}
              </button>
            </div>
            <textarea
              id="srt-raw-editor"
              rows={9}
              value={srtContent}
              onChange={(e) => setSrtContent(e.target.value)}
              placeholder={`1\n00:00:00,000 --> 00:00:02,200\nYour opening line here`}
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2.5 font-mono text-xs leading-relaxed text-zinc-200 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="yt-shorts-title"
                className="text-xs font-medium text-zinc-300"
              >
                YouTube Shorts Title
              </label>
              <div className="flex items-center gap-3">
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    ytTitle.length > 60 ? 'text-red-400' : 'text-zinc-500'
                  }`}
                >
                  {ytTitle.length}/60
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy('title', ytTitle)}
                  className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-100"
                >
                  {copiedField === 'title' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>Copy Title</span>
                </button>
              </div>
            </div>
            <input
              id="yt-shorts-title"
              type="text"
              value={ytTitle}
              onChange={(e) => setYtTitle(e.target.value)}
              placeholder="Concise title under 60 characters"
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="yt-shorts-description"
                className="text-xs font-medium text-zinc-300"
              >
                Description
              </label>
              <button
                type="button"
                onClick={() => void handleCopy('desc', ytDescription)}
                className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-100"
              >
                {copiedField === 'desc' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>Copy Description</span>
              </button>
            </div>
            <textarea
              id="yt-shorts-description"
              rows={2}
              value={ytDescription}
              onChange={(e) => setYtDescription(e.target.value)}
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="yt-shorts-hashtags"
                className="text-xs font-medium text-zinc-300"
              >
                Hashtags (5–8 tags including #Shorts)
              </label>
              <button
                type="button"
                onClick={() => void handleCopy('tags', parseHashtags().join(' '))}
                className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-100"
              >
                {copiedField === 'tags' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>Copy Hashtags</span>
              </button>
            </div>
            <input
              id="yt-shorts-hashtags"
              type="text"
              value={hashtagsText}
              onChange={(e) => setHashtagsText(e.target.value)}
              placeholder="#Shorts #Startups #Founders"
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200 focus:border-amber-500 focus:outline-none"
            />
          </div>

          {(isGeneratingCaptions || isSavingCaptions) ? (
            <ProcessProgressBar
              testId="captions-progress-bar"
              compact
              label={
                isGeneratingCaptions
                  ? 'Generating synced SRT & Shorts metadata'
                  : 'Saving .srt bundle to captions/'
              }
              stages={
                isGeneratingCaptions
                  ? [
                      { at: 0, label: 'Aligning 2–7 word cues starting at 00:00:00,000...' },
                      { at: 50, label: 'Writing YouTube Shorts title, description & hashtags...' },
                    ]
                  : [{ at: 0, label: 'Writing .srt file & updating project.json...' }]
              }
            />
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-zinc-800">
            <button
              type="button"
              disabled={isSavingCaptions}
              onClick={() => onSaveCaptions(buildBundle())}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{isSavingCaptions ? 'Saving...' : 'Save to captions/'}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenInStudio(buildBundle(), selectedClip)}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>Open in Studio</span>
            </button>
          </div>
        </section>
      </div>
      <ThumbnailPreviewModal
        isOpen={Boolean(previewClip)}
        onClose={() => setPreviewClipId(null)}
        title={previewClip?.title ?? ''}
        subtitle={
          previewClip ? `Moment #${previewClip.rank} · ${previewClip.range}` : undefined
        }
        imageUrl={previewClip?.thumbnailUrl}
        initialAspect="16:9"
        allowAspectToggle
        isLoading={Boolean(previewClip && generatingClipId === previewClip.id)}
        loadingLabel="Updating thumbnail..."
        currentTimestamp={previewClip?.thumbnailTimestamp}
        defaultStartTimestamp={
          previewClip ? getClipThumbnailTimestampSeconds(previewClip.range) : undefined
        }
        thumbnailSource={previewClip?.thumbnailSource ?? 'start'}
        overrideError={previewClip ? thumbErrors[previewClip.id] ?? null : null}
        onCaptureTimestamp={
          previewClip
            ? async (ts, aspect) => {
                await generateThumbnailForClip(previewClip, {
                  timestampSeconds: ts,
                  aspect,
                  thumbnailSource:
                    ts === getClipThumbnailTimestampSeconds(previewClip.range)
                      ? 'start'
                      : 'custom-timestamp',
                });
              }
            : undefined
        }
        onUploadThumbnail={
          previewClip
            ? (file, aspect) => handleUploadThumbnailForClip(previewClip, file, aspect)
            : undefined
        }
        onResetToStart={
          previewClip
            ? async (aspect) => {
                await generateThumbnailForClip(previewClip, {
                  timestampSeconds: getClipThumbnailTimestampSeconds(previewClip.range),
                  aspect,
                  thumbnailSource: 'start',
                });
              }
            : undefined
        }
        durationLabel={previewClip ? `${previewClip.duration}s` : undefined}
        hookText={previewClip?.hookCaption}
        tagline={previewClip ? resolveClipTagline(previewClip) : undefined}
        metadata={
          previewClip
            ? [
                previewClip.range,
                `${previewClip.duration}s`,
                `${previewClip.viralScore}/100 viral score`,
                ...(previewClip.thumbnailTimestamp != null
                  ? [`Frame @ ${formatSecondsToTimecode(previewClip.thumbnailTimestamp)}`]
                  : []),
                ...(previewClip.thumbnailDimensions
                  ? [
                      `${previewClip.thumbnailDimensions.width}×${previewClip.thumbnailDimensions.height} JPEG`,
                    ]
                  : []),
              ]
            : []
        }
        pathLabel={previewClip?.thumbnailPath}
        actions={
          previewClip ? (
            <button
              type="button"
              disabled={isGeneratingCaptions}
              onClick={() => {
                const target = previewClip;
                const existingBundle = project.captionsByClip[target.id];
                setSelectedClipId(target.id);
                setPreviewClipId(null);
                if (existingBundle) {
                  onOpenInStudio(existingBundle, target);
                } else {
                  void onGenerateAndOpenStudio(target, true);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap"
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>
                {project.captionsByClip[previewClip.id]
                  ? 'Open in Studio'
                  : 'Generate SRT & Open in Studio'}
              </span>
            </button>
          ) : undefined
        }
      />
      <DownloadPreviewModal
        isOpen={Boolean(pendingExport)}
        title={pendingExport?.title}
        preview={
          pendingExport
            ? {
                filename: pendingExport.filename,
                sizeBytes: getUtf8ByteLength(pendingExport.content),
                sizeEstimated: false,
                fileType: pendingExport.fileType,
                mimeType: pendingExport.mimeType,
              }
            : null
        }
        textContent={pendingExport?.content ?? null}
        confirmLabel="Confirm Download"
        onClose={() => setPendingExport(null)}
        onConfirm={() => {
          if (!pendingExport) return;
          downloadTextFile(
            pendingExport.filename,
            pendingExport.content,
            pendingExport.mimeType
          );
          setPendingExport(null);
        }}
      />
    </div>
  );
}
