import type { WorkspaceTab } from '../types/studio';

const APP_NAME = 'Viral Shorts Studio';

const TAB_LABELS: Record<WorkspaceTab, string> = {
  source: 'Source',
  analysis: 'Analysis',
  studio: 'Studio',
  assets: 'Assets',
  outputs: 'Outputs',
};

/**
 * Formats a concise, browser-tab-friendly document title reflecting the active view and project.
 */
export function formatPageTitle(tab: WorkspaceTab, projectTitle?: string | null): string {
  const tabLabel = TAB_LABELS[tab] ?? 'Studio';
  const cleanProject = (projectTitle ?? '').trim().replace(/\s+/g, ' ');
  if (!cleanProject) {
    return `${tabLabel} — ${APP_NAME}`;
  }
  const shortProject =
    cleanProject.length > 40 ? `${cleanProject.slice(0, 39).trimEnd()}…` : cleanProject;
  return `${tabLabel} · ${shortProject} — ${APP_NAME}`;
}
