import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { useSimulatedProgress } from '../hooks/useSimulatedProgress';
import { clampProgress, type StagedProgressLabel } from '../utils/processProgress';

interface ProcessProgressBarProps {
  label: string;
  stage?: string;
  progress?: number | null;
  isActive?: boolean;
  status?: 'running' | 'completed' | 'failed';
  stages?: StagedProgressLabel[];
  action?: ReactNode;
  compact?: boolean;
  testId?: string;
}

export function ProcessProgressBar({
  label,
  stage,
  progress,
  isActive = true,
  status = 'running',
  stages = [],
  action,
  compact = false,
  testId,
}: ProcessProgressBarProps) {
  const useSim = isActive && status === 'running' && (progress === undefined || progress === null);
  const simulated = useSimulatedProgress(useSim, stages);

  const resolvedProgress =
    status === 'completed'
      ? 100
      : progress !== undefined && progress !== null
        ? clampProgress(progress)
        : simulated.progress;

  const resolvedStage = stage?.trim() || simulated.stage || '';

  const barColor =
    status === 'failed'
      ? 'bg-red-500'
      : status === 'completed'
        ? 'bg-emerald-500'
        : 'bg-amber-500';

  return (
    <div
      data-testid={testId}
      className={`rounded-md border border-zinc-800 bg-zinc-950 ${
        compact ? 'px-3 py-2 space-y-1.5' : 'p-3 space-y-2'
      }`}
    >
      <div className="flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {status === 'failed' ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-400" />
          ) : status === 'completed' ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
          )}
          <span className="font-medium text-zinc-100 truncate">{label}</span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {action}
          <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
            {resolvedProgress}%
          </span>
        </div>
      </div>

      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={resolvedProgress}
        className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800"
      >
        <div
          className={`h-full transition-all duration-300 ${barColor}`}
          style={{ width: `${resolvedProgress}%` }}
        />
      </div>

      {resolvedStage ? (
        <div className="truncate font-mono text-[11px] text-zinc-400">
          {resolvedStage}
        </div>
      ) : null}
    </div>
  );
}
