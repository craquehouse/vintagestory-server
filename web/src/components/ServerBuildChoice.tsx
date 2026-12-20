/**
 * ServerBuildChoice - Vintage Story or Stratum (Story 33.6, Epic 33 ADR-5 decision 4).
 *
 * Two radio buttons with a line about Stratum and a link to its site. The Version page's
 * version list and the install dialog both use it; `testIdPrefix` keeps their test IDs
 * apart.
 */

import { useId } from 'react';
import { ExternalLink } from 'lucide-react';
import { OPENS_IN_NEW_TAB } from '@/lib/new-tab';
import { BUILD_NAMES, STRATUM_DESCRIPTION, STRATUM_SITE_URL } from '@/lib/server-build';
import { cn } from '@/lib/utils';
import type { ServerBuild } from '@/api/types';

const BUILDS: ServerBuild[] = ['vanilla', 'stratum'];

export interface ServerBuildChoiceProps {
  value: ServerBuild;
  onChange: (build: ServerBuild) => void;
  /** Prefix of the test IDs: `<prefix>-vanilla`, `<prefix>-stratum`, `<prefix>-stratum-link` */
  testIdPrefix: string;
  disabled?: boolean;
  className?: string;
}

export function ServerBuildChoice({
  value,
  onChange,
  testIdPrefix,
  disabled = false,
  className,
}: ServerBuildChoiceProps) {
  const name = useId();
  const descriptionId = useId();

  return (
    <fieldset className={cn('space-y-1', className)} data-testid={testIdPrefix}>
      <legend className="text-sm font-medium">Server</legend>
      <div className="flex flex-wrap gap-x-4">
        {BUILDS.map((build) => (
          <label key={build} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input
              type="radio"
              name={name}
              value={build}
              checked={value === build}
              onChange={() => onChange(build)}
              disabled={disabled}
              aria-describedby={build === 'stratum' ? descriptionId : undefined}
              className="size-4"
              data-testid={`${testIdPrefix}-${build}`}
            />
            {BUILD_NAMES[build]}
          </label>
        ))}
      </div>
      <p
        id={descriptionId}
        className="text-sm text-muted-foreground"
        data-testid={`${testIdPrefix}-stratum-description`}
      >
        Stratum: {STRATUM_DESCRIPTION}{' '}
        <a
          href={STRATUM_SITE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground"
          data-testid={`${testIdPrefix}-stratum-link`}
        >
          stratumvs.dev
          <ExternalLink className="size-3.5" aria-hidden="true" />
          <span className="sr-only">{OPENS_IN_NEW_TAB}</span>
        </a>
      </p>
    </fieldset>
  );
}
