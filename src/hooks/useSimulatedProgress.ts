import { useEffect, useState } from 'react';
import {
  advanceSimulatedProgress,
  resolveStagedLabel,
  type StagedProgressLabel,
} from '../utils/processProgress';

export function useSimulatedProgress(
  isActive: boolean,
  stages: StagedProgressLabel[] = []
): { progress: number; stage: string } {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!isActive) {
      setProgress(0);
      return;
    }

    setProgress(8);
    const interval = setInterval(() => {
      setProgress((prev) => advanceSimulatedProgress(prev, 92));
    }, 350);

    return () => clearInterval(interval);
  }, [isActive]);

  const stage = resolveStagedLabel(progress, stages);
  return { progress, stage };
}
