import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AssetLibraryTab } from './components/AssetLibraryTab';
import { NewProjectModal } from './components/NewProjectModal';
import { OutputClipsTab } from './components/OutputClipsTab';
import { ProcessProgressBar } from './components/ProcessProgressBar';
import { ProjectsSidebar } from './components/ProjectsSidebar';
import { ShortBuilderTab } from './components/ShortBuilderTab';
import { SourceDownloadTab } from './components/SourceDownloadTab';
import { TopBar } from './components/TopBar';
import { ViralAnalysisTab } from './components/ViralAnalysisTab';
import type { ProgressUpdate } from './utils/processProgress';
import { formatPageTitle } from './utils/pageTitle';
import { extractStrictTranscriptForRange } from './utils/transcriptContext';
import { getClipThumbnailTimestampSeconds } from './utils/analysisThumbnail';
import { formatSecondsToTimecode } from './utils/timecode';
import {
  useAnalyzeViralClips,
  useCreateProject,
  useDeleteAsset,
  useDownloadVideo,
  useGenerateCaptions,
  useGenerateClipThumbnail,
  useProject,
  useProjectAssets,
  useProjects,
  useRenderJob,
  useRenderShort,
  useSaveCaptions,
  useTranscribeAndAnalyzeLocalVideo,
  useUploadAsset,
  useUploadLocalSource,
} from './hooks/useStudioQueries';
import { DEFAULT_LOCAL_API_URL, studioApi, type RunnerConfig } from './services/studioApi';
import type {
  ClipCaptionBundle,
  RenderConfig,
  SourceVideo,
  ViralClip,
  WorkspaceTab,
} from './types/studio';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
    },
  },
});

const RUNNER_STORAGE_KEY = 'vss_runner_config_v1';

function loadInitialRunnerConfig(): RunnerConfig {
  try {
    const raw = localStorage.getItem(RUNNER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RunnerConfig>;
      return {
        mockMode: parsed.mockMode ?? true,
        localApiUrl: parsed.localApiUrl || DEFAULT_LOCAL_API_URL,
      };
    }
  } catch {
    // Fallback
  }
  return {
    mockMode: true,
    localApiUrl: DEFAULT_LOCAL_API_URL,
  };
}

function StudioWorkspace() {
  const [runnerConfig, setRunnerConfig] = useState<RunnerConfig>(loadInitialRunnerConfig);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('studio');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [isNewProjectOpen, setIsNewProjectOpen] = useState(false);
  const [isSidebarOpenMobile, setIsSidebarOpenMobile] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [studioDraftConfig, setStudioDraftConfig] = useState<RenderConfig | null>(null);
  const [selectedAnalysisSourceId, setSelectedAnalysisSourceId] = useState<string | null>(null);
  const [localAnalysisProgress, setLocalAnalysisProgress] = useState<ProgressUpdate | null>(null);
  const [localUploadProgress, setLocalUploadProgress] = useState<ProgressUpdate | null>(null);
  const [assetUploadProgress, setAssetUploadProgress] = useState<ProgressUpdate | null>(null);
  const [lastAnalysisCacheSaved, setLastAnalysisCacheSaved] = useState<number | null>(null);
  const [lastCaptionsCacheSaved, setLastCaptionsCacheSaved] = useState<number | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  }, [activeTab, selectedProjectId]);

  const handleUpdateRunnerConfig = (next: RunnerConfig) => {
    setRunnerConfig(next);
    try {
      localStorage.setItem(RUNNER_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
  };

  const projectsQuery = useProjects(runnerConfig);
  const projects = projectsQuery.data ?? [];

  useEffect(() => {
    if (!selectedProjectId && projects.length > 0) {
      setSelectedProjectId(projects[0].id);
    }
  }, [projects, selectedProjectId]);

  const projectQuery = useProject(selectedProjectId, runnerConfig);
  const activeProject = projectQuery.data ?? null;

  const assetsQuery = useProjectAssets(selectedProjectId, runnerConfig);
  const sharedAssets = assetsQuery.data?.sharedAssets ?? [];

  useEffect(() => {
    document.title = formatPageTitle(activeTab, activeProject?.title);
  }, [activeTab, activeProject?.title]);

  useEffect(() => {
    if (activeProject) {
      setStudioDraftConfig(activeProject.savedRenderConfig);
      setActiveJobId(null);
      setSelectedAnalysisSourceId(
        activeProject.sources.find((s) => s.origin === 'local')?.id ??
          activeProject.sources[0]?.id ??
          null
      );
      setLocalAnalysisProgress(null);
      setLocalUploadProgress(null);
      setAssetUploadProgress(null);
    }
  }, [activeProject?.id]);

  const createProjectMutation = useCreateProject(runnerConfig);
  const downloadMutation = useDownloadVideo(selectedProjectId, runnerConfig);
  const uploadLocalSourceMutation = useUploadLocalSource(selectedProjectId, runnerConfig);
  const uploadAssetMutation = useUploadAsset(selectedProjectId, runnerConfig);
  const deleteAssetMutation = useDeleteAsset(selectedProjectId, runnerConfig);
  const saveCaptionsMutation = useSaveCaptions(selectedProjectId, runnerConfig);
  const analyzeMutation = useAnalyzeViralClips(selectedProjectId, runnerConfig);
  const transcribeLocalMutation = useTranscribeAndAnalyzeLocalVideo(
    selectedProjectId,
    runnerConfig
  );
  const generateCaptionsMutation = useGenerateCaptions();
  const generateClipThumbnailMutation = useGenerateClipThumbnail(selectedProjectId, runnerConfig);
  const renderMutation = useRenderShort(selectedProjectId, runnerConfig);
  const jobQuery = useRenderJob(selectedProjectId, activeJobId, runnerConfig);

  const handleCreateProject = async (data: {
    title: string;
    youtubeUrl: string;
    slug: string;
  }) => {
    const created = await createProjectMutation.mutateAsync(data);
    setSelectedProjectId(created.id);
    setIsNewProjectOpen(false);
    setActiveTab('source');
  };

  const saveConfigTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (saveConfigTimerRef.current !== null) {
        window.clearTimeout(saveConfigTimerRef.current);
      }
    };
  }, [activeProject?.id]);

  const scheduleSaveRenderConfig = useCallback(
    (projectIdToSave: string, nextConfig: RenderConfig) => {
      if (saveConfigTimerRef.current !== null) {
        window.clearTimeout(saveConfigTimerRef.current);
      }
      saveConfigTimerRef.current = window.setTimeout(() => {
        saveConfigTimerRef.current = null;
        void studioApi.saveRenderConfig(projectIdToSave, nextConfig, runnerConfig);
      }, 450);
    },
    [runnerConfig]
  );

  const handleSendSourceToStudio = (video: SourceVideo) => {
    if (!activeProject) return;
    const base = studioDraftConfig ?? activeProject.savedRenderConfig;
    const updated: RenderConfig = {
      ...base,
      sourceVideoId: video.id,
      sourcePath: video.relativePath,
    };
    setStudioDraftConfig(updated);
    scheduleSaveRenderConfig(activeProject.id, updated);
    setActiveTab('studio');
  };

  const handleGenerateAndOpenStudio = async (
    clip: ViralClip,
    openStudioAfter: boolean,
    bypassCache?: boolean
  ) => {
    if (!activeProject) return;
    const rangeMatch = activeProject.transcript
      ? extractStrictTranscriptForRange(activeProject.transcript, clip.range, 3, 3000)
      : null;
    const transcriptContext =
      (rangeMatch?.exactWindowMatched ? rangeMatch.excerpt.trim() : '') ||
      clip.transcriptExcerpt?.trim() ||
      '';
    if (rangeMatch?.hasTimestamps && !transcriptContext) {
      throw new Error(
        `No spoken dialogue was found inside ${clip.range}. Adjust the timestamp range or re-transcribe the video first.`
      );
    }

    const generated = await generateCaptionsMutation.mutateAsync({
      clipRange: clip.range,
      clipTitle: clip.title,
      hookCaption: clip.hookCaption,
      transcriptContext,
      bypassCache,
      strictRange: Boolean(rangeMatch?.exactWindowMatched),
      padSeconds: 3,
    });
    setLastCaptionsCacheSaved(
      generated.cached && generated.tokensSaved ? generated.tokensSaved : null
    );

    const bundle: ClipCaptionBundle = {
      clipId: clip.id,
      range: clip.range,
      srtContent: generated.srtContent,
      title: generated.title,
      description: generated.description,
      hashtags: generated.hashtags,
      updatedAt: new Date().toISOString(),
    };

    await saveCaptionsMutation.mutateAsync(bundle);

    if (openStudioAfter) {
      handleOpenBundleInStudio(bundle, clip);
    }
  };

  const handleGenerateCaptionsForRange = async (opts: {
    range: string;
    clipTitle?: string;
    hookCaption?: string;
    bypassCache?: boolean;
  }) => {
    if (!activeProject) {
      throw new Error('Select a project first.');
    }
    const cleanRange = opts.range.trim();
    const rangeMatch = extractStrictTranscriptForRange(
      activeProject.transcript || '',
      cleanRange,
      3,
      3000
    );
    const transcriptContext = rangeMatch.excerpt.trim();
    if (!transcriptContext) {
      throw new Error(
        rangeMatch.hasTimestamps
          ? `No spoken dialogue was found inside ${cleanRange}. Adjust the timestamp range or re-transcribe the video first.`
          : 'No transcript available for this timestamp range. Transcribe or paste a transcript in Analysis first.'
      );
    }

    const generated = await generateCaptionsMutation.mutateAsync({
      clipRange: cleanRange,
      clipTitle: opts.clipTitle?.trim() || '',
      hookCaption: opts.hookCaption?.trim() || '',
      transcriptContext,
      bypassCache: opts.bypassCache,
      strictRange: true,
      padSeconds: 3,
    });
    setLastCaptionsCacheSaved(
      generated.cached && generated.tokensSaved ? generated.tokensSaved : null
    );
    return {
      srtContent: generated.srtContent,
      title: generated.title,
      description: generated.description,
      hashtags: generated.hashtags,
      range: cleanRange,
      cached: generated.cached,
      tokensSaved: generated.tokensSaved,
      lineCount: rangeMatch.lineCount,
      exactWindowMatched: rangeMatch.exactWindowMatched,
    };
  };

  const handleOpenBundleInStudio = (
    bundle: ClipCaptionBundle,
    clip?: ViralClip
  ) => {
    if (!activeProject) return;
    const base = studioDraftConfig ?? activeProject.savedRenderConfig;
    const targetRange = clip?.range || bundle.range || base.range;
    const rangeStartSeconds = getClipThumbnailTimestampSeconds(targetRange);
    const rangeStart = targetRange.split('-')[0] || '00:05';
    const nextConfig: RenderConfig = {
      ...base,
      range: targetRange,
      hookText: clip?.hookCaption || base.hookText,
      hookAt:
        clip?.thumbnailTimestamp != null
          ? formatSecondsToTimecode(clip.thumbnailTimestamp)
          : rangeStart,
      srtRange: bundle.range || targetRange,
      srtContent: bundle.srtContent,
      youtubeTitle: bundle.title,
      youtubeDescription: bundle.description,
      hashtags: bundle.hashtags,
      thumbnailUrl: clip?.thumbnailUrl ?? base.thumbnailUrl,
      thumbnailPath: clip?.thumbnailPath ?? base.thumbnailPath,
      thumbnailTimestamp: clip?.thumbnailTimestamp ?? rangeStartSeconds,
      thumbnailSource: clip?.thumbnailSource ?? 'start',
    };
    setStudioDraftConfig(nextConfig);
    scheduleSaveRenderConfig(activeProject.id, nextConfig);
    setActiveTab('studio');
  };

  const handleRenderShort = async (config: RenderConfig) => {
    setStudioDraftConfig(config);
    const job = await renderMutation.mutateAsync(config);
    setActiveJobId(job.id);
  };

  const handleSaveSourceDiskPath = (sourceVideoId: string, diskPath: string) => {
    if (!activeProject) return;
    void studioApi
      .updateSourceDiskPath(activeProject.id, sourceVideoId, diskPath, runnerConfig)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['project', activeProject.id] });
      });
  };

  const handleAnalyzeLocalVideo = async (
    opts: {
      file?: File;
      diskPath?: string;
      sourceVideoId?: string;
      fresh?: boolean;
      checkpointKey?: string;
    },
    onTranscriptReady: (transcript: string) => void
  ) => {
    if (!activeProject) return;
    setLocalAnalysisProgress(
      opts.diskPath || opts.sourceVideoId
        ? { progress: 8, stage: '1. Preparing server ffmpeg audio extraction & checkpoint...' }
        : { progress: 8, stage: '1. Checking checkpoint & compact 16 kHz audio...' }
    );
    try {
      await transcribeLocalMutation.mutateAsync({
        file: opts.file,
        diskPath: opts.diskPath,
        sourceVideoId: opts.sourceVideoId,
        fresh: opts.fresh,
        checkpointKey: opts.checkpointKey,
        youtubeUrl: activeProject.youtubeUrl,
        projectTitle: activeProject.title,
        onProgress: (update) => setLocalAnalysisProgress(update),
        onTranscriptReady,
      });
    } finally {
      setLocalAnalysisProgress(null);
    }
  };

  const activeRenderJob = jobQuery.data ?? renderMutation.data ?? null;
  const isRenderingShort =
    renderMutation.isPending ||
    activeRenderJob?.status === 'queued' ||
    activeRenderJob?.status === 'running';
  const hasAnyGlobalProcess =
    downloadMutation.isPending ||
    uploadLocalSourceMutation.isPending ||
    transcribeLocalMutation.isPending ||
    analyzeMutation.isPending ||
    generateCaptionsMutation.isPending ||
    saveCaptionsMutation.isPending ||
    uploadAssetMutation.isPending ||
    deleteAssetMutation.isPending ||
    isRenderingShort ||
    createProjectMutation.isPending;

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-zinc-950 text-zinc-100">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenNewProject={() => setIsNewProjectOpen(true)}
        onToggleSidebar={() => setIsSidebarOpenMobile((v) => !v)}
      />

      <div className="flex flex-1 min-h-0">
        <ProjectsSidebar
          projects={projects}
          activeProjectId={selectedProjectId}
          onSelectProject={(id) => setSelectedProjectId(id)}
          onOpenNewProject={() => setIsNewProjectOpen(true)}
          runnerConfig={runnerConfig}
          onUpdateRunnerConfig={handleUpdateRunnerConfig}
          isOpenMobile={isSidebarOpenMobile}
          onCloseMobile={() => setIsSidebarOpenMobile(false)}
        />

        <main
          ref={mainRef}
          className="flex-1 min-w-0 lg:overflow-y-auto lg:overscroll-y-contain lg:[scrollbar-gutter:stable] px-4 py-6 md:px-8"
        >
          {projectsQuery.isError ? (
            <div
              role="alert"
              className="mx-auto max-w-2xl rounded-lg border border-red-500/40 bg-red-500/10 p-6 space-y-3"
            >
              <h1 className="text-base font-semibold text-red-200">
                Could not reach Local Runner ({runnerConfig.localApiUrl})
              </h1>
              <p className="text-xs text-red-300">
                {(projectsQuery.error as Error)?.message ||
                  'Ensure your local Python API runner is running or switch back to Mock Mode.'}
              </p>
              <button
                type="button"
                onClick={() =>
                  handleUpdateRunnerConfig({ ...runnerConfig, mockMode: true })
                }
                className="rounded-md bg-amber-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
              >
                Switch to Mock Mode
              </button>
            </div>
          ) : !activeProject || !studioDraftConfig ? (
            <div className="mx-auto max-w-5xl space-y-4">
              <div className="h-8 w-64 rounded bg-zinc-900 animate-pulse" />
              <div className="h-64 rounded-lg border border-zinc-800 bg-zinc-900/40 animate-pulse" />
            </div>
          ) : (
            <div className="mx-auto max-w-6xl space-y-6">
              {/* Active Project Scope Header */}
              <div className="flex flex-wrap items-end justify-between gap-4 border-b border-zinc-800 pb-4">
                <div className="min-w-0">
                  <h1 className="text-xl font-semibold tracking-tight text-zinc-100 truncate">
                    {activeProject.title}
                  </h1>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-400 tabular-nums">
                    <span className="font-mono text-zinc-300">
                      {activeProject.folderPath}/
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{activeProject.sourceResolution}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeProject.analyzedClips.length} clips</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeProject.outputs.length} rendered shorts</span>
                  </div>
                </div>
              </div>

              {/* Global Active Processes Bar (visible across all tabs whenever anything is running) */}
              {hasAnyGlobalProcess ? (
                <div
                  aria-live="polite"
                  data-testid="global-process-tracker"
                  className="space-y-2"
                >
                  {createProjectMutation.isPending ? (
                    <ProcessProgressBar
                      compact
                      label="Creating project workspace"
                      stages={[
                        { at: 0, label: 'Creating project folders (source, assets, captions, output)...' },
                        { at: 55, label: 'Writing initial project.json...' },
                      ]}
                    />
                  ) : null}

                  {downloadMutation.isPending ? (
                    <ProcessProgressBar
                      compact
                      label="Downloading YouTube source"
                      stages={[
                        { at: 0, label: 'Resolving YouTube formats with yt-dlp & deno...' },
                        { at: 30, label: 'Downloading video & audio streams...' },
                        { at: 72, label: 'Muxing MP4 & extracting preview thumbnail with ffmpeg...' },
                      ]}
                      action={
                        activeTab !== 'source' ? (
                          <button
                            type="button"
                            onClick={() => setActiveTab('source')}
                            className="text-[11px] font-medium text-amber-400 hover:text-amber-300"
                          >
                            View Source
                          </button>
                        ) : null
                      }
                    />
                  ) : null}

                  {uploadLocalSourceMutation.isPending ? (
                    <ProcessProgressBar
                      compact
                      label="Importing local source video"
                      progress={localUploadProgress?.progress ?? null}
                      stage={localUploadProgress?.stage}
                      stages={[
                        { at: 0, label: 'Linking or copying source media...' },
                        { at: 65, label: 'Probing resolution & generating thumbnail...' },
                      ]}
                      action={
                        activeTab !== 'source' ? (
                          <button
                            type="button"
                            onClick={() => setActiveTab('source')}
                            className="text-[11px] font-medium text-amber-400 hover:text-amber-300"
                          >
                            View Source
                          </button>
                        ) : null
                      }
                    />
                  ) : null}

                  {transcribeLocalMutation.isPending ? (
                    <ProcessProgressBar
                      compact
                      label="Transcribing & discovering viral moments"
                      progress={localAnalysisProgress?.progress ?? 10}
                      stage={localAnalysisProgress?.stage ?? 'Preparing audio extraction...'}
                      action={
                        activeTab !== 'analysis' ? (
                          <button
                            type="button"
                            onClick={() => setActiveTab('analysis')}
                            className="text-[11px] font-medium text-amber-400 hover:text-amber-300"
                          >
                            View Analysis
                          </button>
                        ) : null
                      }
                    />
                  ) : null}

                  {analyzeMutation.isPending ? (
                    <ProcessProgressBar
                      compact
                      label="Analyzing transcript with Clip Caption Analyst"
                      stages={[
                        { at: 0, label: 'Sending transcript to Gemini Clip Caption Analyst...' },
                        { at: 40, label: 'Scoring 15–55s high-retention moments...' },
                        { at: 75, label: 'Writing 3.0s still intro hooks & saving clips...' },
                      ]}
                      action={
                        activeTab !== 'analysis' ? (
                          <button
                            type="button"
                            onClick={() => setActiveTab('analysis')}
                            className="text-[11px] font-medium text-amber-400 hover:text-amber-300"
                          >
                            View Analysis
                          </button>
                        ) : null
                      }
                    />
                  ) : null}

                  {generateCaptionsMutation.isPending ? (
                    <ProcessProgressBar
                      compact
                      label="Generating synced .srt captions & Shorts metadata"
                      stages={[
                        { at: 0, label: 'Generating 2–7 word cues starting at 00:00:00,000...' },
                        { at: 55, label: 'Drafting YouTube title, description & #Shorts tags...' },
                      ]}
                      action={
                        activeTab !== 'analysis' ? (
                          <button
                            type="button"
                            onClick={() => setActiveTab('analysis')}
                            className="text-[11px] font-medium text-amber-400 hover:text-amber-300"
                          >
                            View Editor
                          </button>
                        ) : null
                      }
                    />
                  ) : null}

                  {saveCaptionsMutation.isPending ? (
                    <ProcessProgressBar
                      compact
                      label="Saving .srt bundle to captions/"
                      stages={[
                        { at: 0, label: 'Writing .srt subtitle file & updating project.json...' },
                      ]}
                    />
                  ) : null}

                  {uploadAssetMutation.isPending ? (
                    <ProcessProgressBar
                      compact
                      label="Uploading brand asset"
                      progress={assetUploadProgress?.progress ?? null}
                      stage={assetUploadProgress?.stage}
                      stages={[
                        { at: 0, label: 'Saving original file & generating preview thumbnail...' },
                      ]}
                      action={
                        activeTab !== 'assets' ? (
                          <button
                            type="button"
                            onClick={() => setActiveTab('assets')}
                            className="text-[11px] font-medium text-amber-400 hover:text-amber-300"
                          >
                            View Assets
                          </button>
                        ) : null
                      }
                    />
                  ) : null}

                  {deleteAssetMutation.isPending ? (
                    <ProcessProgressBar
                      compact
                      label="Removing asset"
                      stages={[{ at: 0, label: 'Deleting asset & preview thumbnail from project...' }]}
                    />
                  ) : null}

                  {isRenderingShort ? (
                    <ProcessProgressBar
                      compact
                      label="Rendering 9:16 YouTube Short"
                      progress={activeRenderJob?.progress ?? 8}
                      stage={activeRenderJob?.stage ?? 'Queuing build_short.py render job...'}
                      action={
                        activeTab !== 'studio' ? (
                          <button
                            type="button"
                            onClick={() => setActiveTab('studio')}
                            className="text-[11px] font-medium text-amber-400 hover:text-amber-300"
                          >
                            View Studio
                          </button>
                        ) : null
                      }
                    />
                  ) : null}
                </div>
              ) : null}

              {/* Scoped Workflow Views */}
              {activeTab === 'source' ? (
                <SourceDownloadTab
                  project={activeProject}
                  isDownloading={downloadMutation.isPending}
                  downloadError={
                    downloadMutation.isError
                      ? (downloadMutation.error as Error).message
                      : null
                  }
                  isUploadingLocal={uploadLocalSourceMutation.isPending}
                  localUploadProgress={localUploadProgress}
                  localUploadError={
                    uploadLocalSourceMutation.isError
                      ? (uploadLocalSourceMutation.error as Error).message
                      : null
                  }
                  onPreviewDownload={(req) =>
                    studioApi.previewDownload(activeProject.id, req, runnerConfig)
                  }
                  onDownload={(req) => downloadMutation.mutate(req)}
                  onUploadLocalSource={async (req) => {
                    setLocalUploadProgress({
                      progress: 10,
                      stage: 'Starting local video import...',
                    });
                    try {
                      const uploaded = await uploadLocalSourceMutation.mutateAsync({
                        req,
                        onProgress: (update) => setLocalUploadProgress(update),
                      });
                      setSelectedAnalysisSourceId(uploaded.id);
                    } finally {
                      setLocalUploadProgress(null);
                    }
                  }}
                  onAnalyzeSource={(video) => {
                    setSelectedAnalysisSourceId(video.id);
                    setActiveTab('analysis');
                  }}
                  onSendToStudio={handleSendSourceToStudio}
                />
              ) : null}

              {activeTab === 'analysis' ? (
                <ViralAnalysisTab
                  project={activeProject}
                  selectedSourceId={selectedAnalysisSourceId}
                  onSelectSourceId={setSelectedAnalysisSourceId}
                  isAnalyzing={analyzeMutation.isPending}
                  analyzeError={
                    analyzeMutation.isError
                      ? (analyzeMutation.error as Error).message
                      : null
                  }
                  isTranscribingLocal={transcribeLocalMutation.isPending}
                  localAnalysisProgress={localAnalysisProgress}
                  transcribeLocalError={
                    transcribeLocalMutation.isError
                      ? (transcribeLocalMutation.error as Error).message
                      : null
                  }
                  isGeneratingCaptions={generateCaptionsMutation.isPending}
                  captionsError={
                    generateCaptionsMutation.isError
                      ? (generateCaptionsMutation.error as Error).message
                      : null
                  }
                  isSavingCaptions={saveCaptionsMutation.isPending}
                  lastAnalysisCacheSaved={lastAnalysisCacheSaved}
                  lastCaptionsCacheSaved={lastCaptionsCacheSaved}
                  onClearAiCache={async () => {
                    const result = await studioApi.clearAiCache();
                    setLastAnalysisCacheSaved(null);
                    setLastCaptionsCacheSaved(null);
                    return result;
                  }}
                  onRunAnalysis={(payload) => {
                    void analyzeMutation
                      .mutateAsync(payload)
                      .then((result) => {
                        setLastAnalysisCacheSaved(
                          result.cached && result.tokensSaved ? result.tokensSaved : null
                        );
                      })
                      .catch(() => {
                        setLastAnalysisCacheSaved(null);
                      });
                  }}
                  onSaveSourceDiskPath={handleSaveSourceDiskPath}
                  onAnalyzeLocalVideo={handleAnalyzeLocalVideo}
                  onGenerateAndOpenStudio={handleGenerateAndOpenStudio}
                  onSaveCaptions={(bundle) => saveCaptionsMutation.mutate(bundle)}
                  onGenerateClipThumbnail={(req) =>
                    generateClipThumbnailMutation.mutateAsync(req)
                  }
                  onOpenInStudio={handleOpenBundleInStudio}
                />
              ) : null}

              {activeTab === 'studio' ? (
                <ShortBuilderTab
                  project={activeProject}
                  sharedAssets={sharedAssets}
                  initialConfig={studioDraftConfig}
                  activeJob={activeRenderJob}
                  isStartingRender={renderMutation.isPending}
                  renderError={
                    renderMutation.isError
                      ? (renderMutation.error as Error).message
                      : null
                  }
                  isGeneratingCaptions={generateCaptionsMutation.isPending}
                  onGenerateCaptionsForRange={handleGenerateCaptionsForRange}
                  onChangeConfig={(next) => {
                    setStudioDraftConfig(next);
                    scheduleSaveRenderConfig(activeProject.id, next);
                  }}
                  onRenderShort={(cfg) => void handleRenderShort(cfg)}
                  onViewOutputs={() => setActiveTab('outputs')}
                />
              ) : null}

              {activeTab === 'assets' ? (
                <AssetLibraryTab
                  project={activeProject}
                  sharedAssets={sharedAssets}
                  isUploading={uploadAssetMutation.isPending}
                  isDeleting={deleteAssetMutation.isPending}
                  uploadProgress={assetUploadProgress}
                  uploadError={
                    uploadAssetMutation.isError
                      ? (uploadAssetMutation.error as Error).message
                      : null
                  }
                  onUploadAsset={async (payload) => {
                    setAssetUploadProgress({
                      progress: 10,
                      stage: `Starting upload for ${payload.file.name}...`,
                    });
                    try {
                      await uploadAssetMutation.mutateAsync({
                        ...payload,
                        onProgress: (update) => setAssetUploadProgress(update),
                      });
                    } finally {
                      setAssetUploadProgress(null);
                    }
                  }}
                  onDeleteAsset={(assetId) => deleteAssetMutation.mutate(assetId)}
                />
              ) : null}

              {activeTab === 'outputs' ? (
                <OutputClipsTab
                  project={activeProject}
                  onGoToStudio={() => setActiveTab('studio')}
                />
              ) : null}
            </div>
          )}
        </main>
      </div>

      <NewProjectModal
        isOpen={isNewProjectOpen}
        isSubmitting={createProjectMutation.isPending}
        onClose={() => setIsNewProjectOpen(false)}
        onCreate={(data) => void handleCreateProject(data)}
      />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <StudioWorkspace />
    </QueryClientProvider>
  );
}
