import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiRequestError, studioApi, type RunnerConfig } from '../services/studioApi';
import {
  computeChunkedTranscriptionProgress,
  type ProgressUpdate,
} from '../utils/processProgress';
import type {
  AnalyzeClipsRequest,
  AssetCategory,
  AssetScope,
  ClipCaptionBundle,
  CreateProjectRequest,
  DownloadRequest,
  GenerateCaptionsRequest,
  LocalSourceUploadRequest,
  RenderConfig,
} from '../types/studio';

export const studioKeys = {
  projects: (cfg: RunnerConfig) => ['projects', cfg.mockMode, cfg.localApiUrl] as const,
  project: (id: string | null, cfg: RunnerConfig) =>
    ['project', id, cfg.mockMode, cfg.localApiUrl] as const,
  assets: (id: string | null, cfg: RunnerConfig) =>
    ['assets', id, cfg.mockMode, cfg.localApiUrl] as const,
  job: (jobId: string | null, cfg: RunnerConfig) =>
    ['job', jobId, cfg.mockMode, cfg.localApiUrl] as const,
};

export function useProjects(cfg: RunnerConfig) {
  return useQuery({
    queryKey: studioKeys.projects(cfg),
    queryFn: () => studioApi.listProjects(cfg),
  });
}

export function useProject(projectId: string | null, cfg: RunnerConfig) {
  return useQuery({
    queryKey: studioKeys.project(projectId, cfg),
    queryFn: () => {
      if (!projectId) throw new Error('No active project');
      return studioApi.getProject(projectId, cfg);
    },
    enabled: Boolean(projectId),
  });
}

export function useProjectAssets(projectId: string | null, cfg: RunnerConfig) {
  return useQuery({
    queryKey: studioKeys.assets(projectId, cfg),
    queryFn: () => {
      if (!projectId) throw new Error('No active project');
      return studioApi.listAssets(projectId, cfg);
    },
    enabled: Boolean(projectId),
  });
}

export function useCreateProject(cfg: RunnerConfig) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: CreateProjectRequest) => studioApi.createProject(req, cfg),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

export function useDownloadVideo(projectId: string | null, cfg: RunnerConfig) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (req: DownloadRequest) => {
      if (!projectId) throw new Error('Select a project first.');
      return studioApi.downloadVideo(projectId, req, cfg);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      }
    },
  });
}

export function useUploadLocalSource(projectId: string | null, cfg: RunnerConfig) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      req: LocalSourceUploadRequest;
      onProgress?: (update: ProgressUpdate) => void;
    }) => {
      if (!projectId) throw new Error('Select a project first.');
      return studioApi.uploadLocalSource(projectId, vars.req, cfg, vars.onProgress);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      }
    },
  });
}

export function useUploadAsset(projectId: string | null, cfg: RunnerConfig) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      file: File;
      name: string;
      category: AssetCategory;
      scope: AssetScope;
      previewDataUrl: string;
      onProgress?: (update: ProgressUpdate) => void;
    }) => {
      if (!projectId) throw new Error('Select a project first.');
      const { onProgress, ...payload } = vars;
      return studioApi.uploadAsset(projectId, payload, cfg, onProgress);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ['project', projectId] });
        queryClient.invalidateQueries({ queryKey: ['assets', projectId] });
      }
    },
  });
}

export function useDeleteAsset(projectId: string | null, cfg: RunnerConfig) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (assetId: string) => {
      if (!projectId) throw new Error('Select a project first.');
      return studioApi.deleteAsset(projectId, assetId, cfg);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ['project', projectId] });
        queryClient.invalidateQueries({ queryKey: ['assets', projectId] });
      }
    },
  });
}

export function useSaveCaptions(projectId: string | null, cfg: RunnerConfig) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (bundle: ClipCaptionBundle) => {
      if (!projectId) throw new Error('Select a project first.');
      return studioApi.saveCaptions(projectId, bundle, cfg);
    },
    onSuccess: () => {
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      }
    },
  });
}

export function useAnalyzeViralClips(projectId: string | null, cfg: RunnerConfig) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (req: AnalyzeClipsRequest) => {
      const result = await studioApi.analyzeViralClips(req);
      if (projectId) {
        await studioApi.saveProjectAnalysis(projectId, req.transcript, result.clips, cfg);
      }
      return result;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      }
    },
  });
}

export function useTranscribeAndAnalyzeLocalVideo(
  projectId: string | null,
  cfg: RunnerConfig
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars: {
      file?: File;
      diskPath?: string;
      sourceVideoId?: string;
      youtubeUrl?: string;
      projectTitle?: string;
      onProgress?: (update: ProgressUpdate) => void;
      onTranscriptReady?: (transcript: string) => void;
    }) => {
      const cleanDiskPath = (vars.diskPath ?? '').trim();
      let transcript: string;

      if (!cfg.mockMode && projectId && (vars.sourceVideoId || cleanDiskPath)) {
        try {
          transcript = await studioApi.transcribeViaLocalRunner({
            projectId,
            sourceVideoId: vars.sourceVideoId,
            diskPath: cleanDiskPath || undefined,
            cfg,
            onProgress: vars.onProgress,
            onTranscriptUpdate: vars.onTranscriptReady,
          });
        } catch (err) {
          const isMissingRunnerEndpoint =
            err instanceof ApiRequestError &&
            err.status === 404 &&
            err.message === 'Not Found';
          if (isMissingRunnerEndpoint && cleanDiskPath) {
            transcript = await studioApi.transcribeLocalDiskPath(
              cleanDiskPath,
              vars.onProgress,
              vars.onTranscriptReady
            );
          } else {
            throw err;
          }
        }
      } else if (cleanDiskPath) {
        transcript = await studioApi.transcribeLocalDiskPath(
          cleanDiskPath,
          vars.onProgress,
          vars.onTranscriptReady
        );
      } else if (vars.file) {
        transcript = await studioApi.transcribeLocalVideoFile(
          vars.file,
          vars.onProgress,
          vars.onTranscriptReady
        );
      } else {
        throw new Error(
          'Provide a local disk path or attach a local audio/video file before transcribing.'
        );
      }

      vars.onTranscriptReady?.(transcript);
      vars.onProgress?.({
        progress: computeChunkedTranscriptionProgress({ phase: 'analyzing' }),
        stage: '3. Ranking 15–55s viral moments with Clip Caption Analyst...',
      });
      const result = await studioApi.analyzeViralClips({
        transcript,
        youtubeUrl: vars.youtubeUrl,
        projectTitle: vars.projectTitle,
      });
      if (projectId) {
        vars.onProgress?.({
          progress: computeChunkedTranscriptionProgress({ phase: 'saving' }),
          stage: '4. Saving transcript and viral clips to project.json...',
        });
        await studioApi.saveProjectAnalysis(projectId, transcript, result.clips, cfg);
      }
      vars.onProgress?.({
        progress: computeChunkedTranscriptionProgress({ phase: 'done' }),
        stage: 'Transcription and viral moment discovery complete',
      });
      return { transcript, clips: result.clips };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      }
    },
  });
}

export function useGenerateCaptions() {
  return useMutation({
    mutationFn: (req: GenerateCaptionsRequest) => studioApi.generateCaptions(req),
  });
}

export function useRenderShort(projectId: string | null, cfg: RunnerConfig) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (config: RenderConfig) => {
      if (!projectId) throw new Error('Select a project first.');
      return studioApi.startRender(projectId, config, cfg);
    },
    onSuccess: () => {
      if (projectId) {
        queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      }
    },
  });
}

export function useRenderJob(
  projectId: string | null,
  jobId: string | null,
  cfg: RunnerConfig
) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: studioKeys.job(jobId, cfg),
    queryFn: async () => {
      if (!jobId) throw new Error('No active job');
      const job = await studioApi.getJob(jobId, cfg);
      if (job.status === 'completed' && projectId) {
        queryClient.invalidateQueries({ queryKey: ['projects'] });
        queryClient.invalidateQueries({ queryKey: ['project', projectId] });
      }
      return job;
    },
    enabled: Boolean(jobId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === 'completed' || status === 'failed') return false;
      return 350;
    },
  });
}
