import { useEffect } from 'react';
import { FolderOpen, Plus, X } from 'lucide-react';
import type { ProjectSummary } from '../types/studio';
import type { RunnerConfig } from '../services/studioApi';
import { MediaFallbackImage } from './MediaFallbackImage';

interface ProjectsSidebarProps {
  projects: ProjectSummary[];
  activeProjectId: string | null;
  onSelectProject: (projectId: string) => void;
  onOpenNewProject: () => void;
  runnerConfig: RunnerConfig;
  onUpdateRunnerConfig: (next: RunnerConfig) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export function ProjectsSidebar({
  projects,
  activeProjectId,
  onSelectProject,
  onOpenNewProject,
  runnerConfig,
  onUpdateRunnerConfig,
  isOpenMobile,
  onCloseMobile,
}: ProjectsSidebarProps) {
  useEffect(() => {
    if (!isOpenMobile) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isOpenMobile]);

  return (
    <>
      {isOpenMobile ? (
        <div
          className="fixed inset-0 z-40 bg-black/70 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      ) : null}

      <aside
        aria-label="Project folders"
        className={`fixed inset-y-0 left-0 z-50 flex w-72 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 transition-transform duration-200 lg:static lg:z-auto lg:h-full lg:translate-x-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-xs font-semibold tracking-wide text-zinc-300">
              Projects
            </h2>
            <p className="truncate font-mono text-[11px] text-zinc-500">
              ~/Desktop/shorts_projects/
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenNewProject}
              aria-label="Create new project folder"
              className="inline-flex h-8 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-xs font-medium text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-amber-500 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close projects sidebar"
              className="inline-flex h-8 w-8 items-center justify-center rounded border border-zinc-800 text-zinc-400 hover:text-zinc-100 lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-y-contain p-3 space-y-2">
          {projects.length === 0 ? (
            <div className="rounded-md border border-dashed border-zinc-800 p-4 text-center">
              <FolderOpen className="mx-auto h-5 w-5 text-zinc-600 mb-2" />
              <p className="text-xs text-zinc-400 mb-3">
                No project folders yet.
              </p>
              <button
                type="button"
                onClick={onOpenNewProject}
                className="rounded bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
              >
                Create First Project
              </button>
            </div>
          ) : (
            projects.map((project) => {
              const isSelected = project.id === activeProjectId;
              return (
                <button
                  key={project.id}
                  type="button"
                  onClick={() => {
                    onSelectProject(project.id);
                    onCloseMobile();
                  }}
                  aria-current={isSelected ? 'true' : undefined}
                  className={`w-full text-left rounded-md border p-2.5 transition-colors focus-visible:outline-2 focus-visible:outline-amber-500 ${
                    isSelected
                      ? 'border-amber-500/60 bg-zinc-900'
                      : 'border-zinc-800/80 bg-zinc-950 hover:border-zinc-700 hover:bg-zinc-900/50'
                  }`}
                >
                  <div className="flex gap-2.5 items-start">
                    <MediaFallbackImage
                      src={project.thumbnailUrl}
                      alt={`${project.title} thumbnail`}
                      className="h-12 w-20 shrink-0 rounded object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-zinc-100 truncate">
                        {project.title}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-zinc-500 truncate">
                        /{project.slug}
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-zinc-400 tabular-nums truncate">
                        <span>{project.sourceResolution}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500 tabular-nums">
                        <span>{project.clipCount} clips</span>
                        <span aria-hidden="true">·</span>
                        <span>{project.assetCount} assets</span>
                        <span aria-hidden="true">·</span>
                        <span>{project.outputCount} shorts</span>
                      </div>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="border-t border-zinc-800 p-3 space-y-2.5 bg-zinc-950">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-300">
              Backend Runner
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={runnerConfig.mockMode}
              aria-label="Toggle Mock Mode fallback"
              onClick={() =>
                onUpdateRunnerConfig({
                  ...runnerConfig,
                  mockMode: !runnerConfig.mockMode,
                })
              }
              className={`inline-flex items-center rounded px-2 py-1 text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                runnerConfig.mockMode
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              {runnerConfig.mockMode ? 'Mock Mode' : 'Local Runner'}
            </button>
          </div>
          <div>
            <label
              htmlFor="local-runner-url"
              className="block text-[11px] text-zinc-500 mb-1"
            >
              Local API endpoint
            </label>
            <input
              id="local-runner-url"
              type="url"
              value={runnerConfig.localApiUrl}
              disabled={runnerConfig.mockMode}
              onChange={(e) =>
                onUpdateRunnerConfig({
                  ...runnerConfig,
                  localApiUrl: e.target.value,
                })
              }
              className="w-full rounded border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none disabled:opacity-50"
            />
          </div>
        </div>
      </aside>
    </>
  );
}
