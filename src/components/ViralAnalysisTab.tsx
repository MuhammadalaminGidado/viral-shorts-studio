import { useEffect, useState, type ChangeEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  FileAudio,
  FileText,
  FolderOpen,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { SAMPLE_TRANSCRIPT } from '../data/seedProjects';
import { localFileRegistry } from '../services/localFileRegistry';
import type { ClipCaptionBundle, ProjectData, ViralClip } from '../types/studio';
import {
  buildAnalysisExportFilename,
  downloadTextFile,
  formatViralMomentsJson,
  formatViralMomentsMarkdown,
  resolveClipTagline,
} from '../utils/analysisExport';
import { getUtf8ByteLength } from '../utils/fileSize';
import { validateBrowserMediaSize } from '../utils/audioExtractor';
import type { ProgressUpdate } from '../utils/processProgress';
import { parseSrt } from '../utils/timecode';
import {
  buildCheckpointKey,
  clearTranscriptionCheckpoint,
  findLatestProjectCheckpoint,
  formatCheckpointSummary,
  loadTranscriptionCheckpoint,
} from '../utils/transcriptionCheckpoint';
import { DownloadPreviewModal } from './DownloadPreviewModal';
import { ProcessProgressBar } from './ProcessProgressBar';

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
  onRunAnalysis: (payload: {
    transcript: string;
    youtubeUrl: string;
    projectTitle: string;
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
  onGenerateAndOpenStudio: (clip: ViralClip, openStudioAfter: boolean) => Promise<void>;
  onSaveCaptions: (bundle: ClipCaptionBundle) => void;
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
  onRunAnalysis,
  onSaveSourceDiskPath,
  onAnalyzeLocalVideo,
  onGenerateAndOpenStudio,
  onSaveCaptions,
  onOpenInStudio,
}: ViralAnalysisTabProps) {
  const [transcript, setTranscript] = useState(project.transcript || '');
  const [youtubeUrl, setYoutubeUrl] = useState(project.youtubeUrl || '');
  const [selectedClipId, setSelectedClipId] = useState<string>(
    project.analyzedClips[0]?.id ?? 'custom'
  );

  const activeBundle =
    project.captionsByClip[selectedClipId] ??
    Object.values(project.captionsByClip)[0] ??
    null;

  const [srtContent, setSrtContent] = useState(
    activeBundle?.srtContent ?? project.savedRenderConfig.srtContent ?? ''
  );
  const [ytTitle, setYtTitle] = useState(
    activeBundle?.title ?? project.savedRenderConfig.youtubeTitle ?? ''
  );
  const [ytDescription, setYtDescription] = useState(
    activeBundle?.description ?? project.savedRenderConfig.youtubeDescription ?? ''
  );
  const [hashtagsText, setHashtagsText] = useState(
    (activeBundle?.hashtags ?? project.savedRenderConfig.hashtags ?? ['#Shorts']).join(' ')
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
    const firstClipId = project.analyzedClips[0]?.id ?? 'custom';
    setSelectedClipId(firstClipId);
    const bundle =
      project.captionsByClip[firstClipId] ??
      Object.values(project.captionsByClip)[0];
    setSrtContent(bundle?.srtContent ?? project.savedRenderConfig.srtContent ?? '');
    setYtTitle(bundle?.title ?? project.savedRenderConfig.youtubeTitle ?? '');
    setYtDescription(
      bundle?.description ?? project.savedRenderConfig.youtubeDescription ?? ''
    );
    setHashtagsText(
      (bundle?.hashtags ?? project.savedRenderConfig.hashtags ?? ['#Shorts']).join(' ')
    );
  }, [project.id]);

  useEffect(() => {
    if (project.transcript) {
      setTranscript(project.transcript);
    }
  }, [project.transcript]);

  // Sync editor when captionsByClip updates for selected clip
  useEffect(() => {
    const bundle = project.captionsByClip[selectedClipId];
    if (bundle) {
      setSrtContent(bundle.srtContent);
      setYtTitle(bundle.title);
      setYtDescription(bundle.description);
      setHashtagsText(bundle.hashtags.join(' '));
    }
  }, [project.captionsByClip, selectedClipId]);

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

  const handleAnalyzeLocalClick = () => {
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
          <button
            type="button"
            onClick={() => setTranscript(SAMPLE_TRANSCRIPT)}
            className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
          >
            Load Sample Transcript
          </button>
        </div>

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
                  <span>Extracts 16 kHz mono audio in 5-minute chunks</span>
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
                    <span>Extracts 16 kHz mono audio in 5-minute chunks</span>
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

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={handleAnalyzeLocalClick}
              disabled={!canTranscribeLocal || isTranscribingLocal || isAnalyzing}
              className="inline-flex items-center gap-2 rounded-md border border-amber-500/60 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-amber-300 transition-colors hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <FileAudio className="h-3.5 w-3.5" />
              <span>
                {isTranscribingLocal
                  ? 'Transcribing & Analyzing...'
                  : 'Transcribe & Analyze Video'}
              </span>
            </button>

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

            <div className="flex items-center gap-2 shrink-0">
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

                    <div className="mt-3 rounded border border-zinc-800/80 bg-zinc-950/70 px-3 py-2">
                      <div className="text-[11px] text-zinc-500">
                        3.0s Still Intro Hook
                      </div>
                      <div className="mt-0.5 text-xs font-medium text-zinc-100">
                        “{clip.hookCaption}”
                      </div>
                    </div>

                    <p className="mt-2.5 text-xs leading-relaxed text-zinc-400">
                      {clip.hookMechanism}
                    </p>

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
                Dialogue starts at <span className="font-mono text-zinc-200">00:00:00,000</span>{' '}
                — renderer auto-shifts <span className="font-mono text-amber-400">+3.0s</span> after still intro.
              </p>
            </div>
            {selectedClip ? (
              <button
                type="button"
                disabled={isGeneratingCaptions}
                onClick={() => void onGenerateAndOpenStudio(selectedClip, false)}
                className="rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
              >
                {isGeneratingCaptions ? 'Generating...' : 'Regenerate with Gemini'}
              </button>
            ) : null}
          </div>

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
