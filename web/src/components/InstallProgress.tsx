/**
 * Progress of a server installation: the stage, and how much is downloaded when the API
 * knows it. Used by ServerInstallCard and InstallVersionDialog.
 */

import { Progress } from '@/components/ui/progress';
import type { InstallStage, InstallStatus } from '@/api/types';

const STAGE_LABELS: Record<InstallStage, string> = {
  downloading: 'Downloading...',
  extracting: 'Extracting...',
  // Stratum's prepare: it downloads the base game and patches it (Story 33.4)
  preparing: 'Preparing...',
  configuring: 'Configuring...',
};

interface InstallProgressProps {
  /** Undefined until the first install status has loaded */
  status: InstallStatus | undefined;
}

export function InstallProgress({ status }: InstallProgressProps) {
  // A result cached from an earlier installation says nothing about this one
  const current = status?.state === 'installing' ? status : undefined;
  const label = current?.stage ? STAGE_LABELS[current.stage] : 'Installing...';
  const percentage = typeof current?.percentage === 'number' ? current.percentage : null;

  return (
    <div
      className="space-y-3"
      role="status"
      aria-label="Installation progress"
      data-testid="install-progress"
    >
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">{label}</span>
        {percentage !== null && <span className="font-medium">{percentage}%</span>}
      </div>
      <Progress value={percentage} aria-label={label} />
      {current?.message && <p className="text-xs text-muted-foreground">{current.message}</p>}
    </div>
  );
}
