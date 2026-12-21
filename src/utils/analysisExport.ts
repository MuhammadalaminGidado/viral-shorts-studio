import type { ViralClip } from '../types/studio';

export type AnalysisExportKind = 'transcript' | 'moments-json' | 'moments-md';

export interface ViralMomentExportEntry {
  id: string;
  rank: number;
  title: string;
  tagline: string;
  hookCaption: string;
  range: string;
  duration: number;
  viralScore: number;
  hookMechanism: string;
  transcriptExcerpt: string;
}

export interface ViralMomentsExportPayload {
  projectTitle: string;
  generatedAt: string;
  totalMoments: number;
  moments: ViralMomentExportEntry[];
}

export function resolveClipTagline(clip: Pick<ViralClip, 'tagline' | 'hookCaption' | 'title'>): string {
  const dedicated = (clip.tagline ?? '').trim();
  if (dedicated) return dedicated;
  const hook = (clip.hookCaption ?? '').trim();
  if (hook) return hook;
  return (clip.title ?? '').trim();
}

export function buildViralMomentsPayload(
  projectTitle: string,
  clips: ViralClip[],
  generatedAt: string = new Date().toISOString()
): ViralMomentsExportPayload {
  const ordered = [...clips].sort((a, b) => (a.rank || 0) - (b.rank || 0));
  return {
    projectTitle: projectTitle.trim() || 'Untitled Project',
    generatedAt,
    totalMoments: ordered.length,
    moments: ordered.map((clip, idx) => ({
      id: clip.id,
      rank: clip.rank || idx + 1,
      title: clip.title,
      tagline: resolveClipTagline(clip),
      hookCaption: clip.hookCaption,
      range: clip.range,
      duration: clip.duration,
      viralScore: clip.viralScore,
      hookMechanism: clip.hookMechanism,
      transcriptExcerpt: clip.transcriptExcerpt ?? '',
    })),
  };
}

export function formatViralMomentsJson(
  projectTitle: string,
  clips: ViralClip[],
  generatedAt: string = new Date().toISOString()
): string {
  return JSON.stringify(buildViralMomentsPayload(projectTitle, clips, generatedAt), null, 2);
}

export function formatViralMomentsMarkdown(
  projectTitle: string,
  clips: ViralClip[],
  generatedAt: string = new Date().toISOString()
): string {
  const payload = buildViralMomentsPayload(projectTitle, clips, generatedAt);
  const lines: string[] = [
    `# Viral Moments — ${payload.projectTitle}`,
    '',
    `- **Generated:** ${payload.generatedAt}`,
    `- **Total moments:** ${payload.totalMoments}`,
    '',
  ];

  if (payload.moments.length === 0) {
    lines.push('_No viral moments analyzed yet._', '');
    return lines.join('\n');
  }

  for (const moment of payload.moments) {
    lines.push(
      `## #${moment.rank} — ${moment.title}`,
      '',
      `- **Timestamp range:** \`${moment.range}\` (${moment.duration}s)`,
      `- **Viral score:** ${moment.viralScore}/100`,
      `- **Tagline:** ${moment.tagline}`,
      `- **3.0s still intro hook:** "${moment.hookCaption}"`,
      `- **Why it works:** ${moment.hookMechanism}`,
    );
    if (moment.transcriptExcerpt.trim()) {
      lines.push(`- **Excerpt:** ${moment.transcriptExcerpt.trim()}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function buildAnalysisExportFilename(slug: string, kind: AnalysisExportKind): string {
  const safeSlug =
    slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'project';

  switch (kind) {
    case 'transcript':
      return `${safeSlug}_transcript.txt`;
    case 'moments-json':
      return `${safeSlug}_viral_moments.json`;
    case 'moments-md':
      return `${safeSlug}_viral_moments.md`;
  }
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
