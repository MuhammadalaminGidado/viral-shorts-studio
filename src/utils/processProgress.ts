export interface ProgressUpdate {
  progress: number;
  stage: string;
}

export interface StagedProgressLabel {
  at: number;
  label: string;
}

export function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function computeChunkedTranscriptionProgress(params: {
  phase: 'extracting' | 'transcribing' | 'analyzing' | 'saving' | 'done';
  chunkIndex?: number;
  totalChunks?: number;
}): number {
  const { phase, chunkIndex = 0, totalChunks = 1 } = params;
  if (phase === 'extracting') return 12;
  if (phase === 'analyzing') return 88;
  if (phase === 'saving') return 96;
  if (phase === 'done') return 100;

  const safeTotal = Math.max(1, totalChunks);
  const safeIdx = Math.max(0, Math.min(safeTotal, chunkIndex));
  return clampProgress(20 + (safeIdx / safeTotal) * 65);
}

export function advanceSimulatedProgress(current: number, maxCap: number = 92): number {
  if (current >= maxCap) return maxCap;
  const remaining = maxCap - current;
  const step = Math.max(1, Math.ceil(remaining * 0.14));
  return Math.min(maxCap, current + step);
}

export function resolveStagedLabel(progress: number, stages: StagedProgressLabel[]): string {
  if (stages.length === 0) return '';
  let chosen = stages[0].label;
  for (const stage of stages) {
    if (progress >= stage.at) {
      chosen = stage.label;
    }
  }
  return chosen;
}
