/**
 * The settings a world's worldgen mods recommend (Story 33.3, Epic 33 ADR-5 decisions 3
 * and 6; API: Story 33.2).
 *
 * Each recommendation: "Recommended by <mod>", its settings in words, its note, a link to
 * the mod page it came from, and what the installed game would not take, in muted text.
 * When two or more mods disagree on a setting, every value shows with its mod under a
 * warning and nothing is chosen (the maintainer's decision, ADR-2 decision 5); Apply is
 * per mod. Apply is shown only when `onApply` is given: the dialogs give it for an Admin,
 * the Worlds page never does, so a Monitor sees the recommendations and cannot apply them.
 *
 * Story 33.3 review: in the dialogs (where Apply is offered) the conflicts notice is a polite
 * live region, and `DialogRecommendations` says when the recommendations are being read or
 * could not be read, so a failure does not look like "no recommendations". The Worlds
 * page's rows stay silent then.
 */

import { ExternalLink } from 'lucide-react';
import type {
  WorldgenRecommendation,
  WorldgenRecommendationsData,
  WorldOptionsData,
} from '@/api/types';
import { Button } from '@/components/ui/button';
import {
  RECOMMENDATIONS_FAILED,
  RECOMMENDATIONS_LOADING,
  canApplyRecommendation,
  isSafeExternalUrl,
  recommendationInWords,
  settingLabel,
  settingValueText,
  type RecommendationsQuery,
} from './world-recommendations';

interface RecommendationsPanelProps {
  data: WorldgenRecommendationsData;
  /** The game's options, for their labels; undefined or unavailable shows the codes */
  options: WorldOptionsData | undefined;
  /** Fills the dialog's fields with one mod's settings; absent, nothing can be applied */
  onApply?: (recommendation: WorldgenRecommendation) => void;
  disabled?: boolean;
  /** Whether to report a broken operator file; the Worlds page's rows leave it to the dialogs */
  showOverrideError?: boolean;
}

export function RecommendationsPanel({
  data,
  options,
  onApply,
  disabled = false,
  showOverrideError = true,
}: RecommendationsPanelProps) {
  const overrideError = showOverrideError ? data.overrideError : null;
  if (data.recommendations.length === 0 && !overrideError) return null;

  return (
    <div className="min-w-0 space-y-3" data-testid="worldgen-recommendations">
      {data.conflicts.length > 0 && (
        <div
          className="min-w-0 space-y-1 rounded-md border border-warning/50 p-3 text-sm"
          role={onApply ? 'status' : undefined}
          data-testid="recommendation-conflicts"
        >
          <p className="font-medium text-warning">
            These mods recommend different settings. None is chosen: apply one mod&apos;s settings,
            or set the fields yourself.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            {data.conflicts.map((conflict) => (
              <li
                key={conflict.code}
                className="wrap-anywhere"
                data-testid="recommendation-conflict"
              >
                {settingLabel(conflict.code, options)}:{' '}
                {conflict.values
                  .map(
                    (value) =>
                      `${settingValueText(conflict.code, value.value, options)} (${value.name})`
                  )
                  .join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.recommendations.map((recommendation) => (
        <RecommendationCard
          key={recommendation.modid}
          recommendation={recommendation}
          options={options}
          onApply={onApply}
          disabled={disabled}
        />
      ))}

      {overrideError && (
        <p
          className="text-sm wrap-anywhere text-muted-foreground"
          data-testid="recommendations-override-error"
        >
          The operator&apos;s recommendations file has a problem, so some of its entries are not
          used: {overrideError}
        </p>
      )}
    </div>
  );
}

interface DialogRecommendationsProps {
  query: RecommendationsQuery;
  options: WorldOptionsData | undefined;
  onApply: (recommendation: WorldgenRecommendation) => void;
  disabled?: boolean;
}

/**
 * The recommendations in a dialog: the panel once they are read, else a muted line while
 * they are read or when they could not be (a 409 `MODS_SOURCE_UNREADABLE`, a 500, the
 * network), so the Admin knows the dialog does not know.
 */
export function DialogRecommendations({
  query,
  options,
  onApply,
  disabled = false,
}: DialogRecommendationsProps) {
  if (query.data) {
    return (
      <RecommendationsPanel
        data={query.data}
        options={options}
        onApply={onApply}
        disabled={disabled}
      />
    );
  }
  if (query.isError) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="recommendations-failed">
        {RECOMMENDATIONS_FAILED}
      </p>
    );
  }
  if (query.isLoading) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="recommendations-loading">
        {RECOMMENDATIONS_LOADING}
      </p>
    );
  }
  return null;
}

interface RecommendationCardProps {
  recommendation: WorldgenRecommendation;
  options: WorldOptionsData | undefined;
  onApply?: (recommendation: WorldgenRecommendation) => void;
  disabled: boolean;
}

function RecommendationCard({
  recommendation,
  options,
  onApply,
  disabled,
}: RecommendationCardProps) {
  const words = recommendationInWords(recommendation, options);
  const linkable = isSafeExternalUrl(recommendation.sourceUrl);

  return (
    <div
      className="min-w-0 space-y-1 rounded-md border p-3 text-sm"
      data-testid={`recommendation-${recommendation.modid}`}
    >
      <p className="font-medium wrap-anywhere">
        Recommended by {recommendation.name}
        {recommendation.enabled === false && (
          <span className="font-normal text-muted-foreground"> (disabled in this world)</span>
        )}
      </p>
      {words && (
        <p className="wrap-anywhere" data-testid="recommendation-settings">
          {words}
        </p>
      )}
      {recommendation.note && (
        <p className="wrap-anywhere text-muted-foreground">{recommendation.note}</p>
      )}
      {linkable ? (
        <a
          href={recommendation.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1 text-primary underline-offset-4 hover:underline"
          data-testid="recommendation-source"
        >
          {recommendation.name}&apos;s mod page
          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : (
        <p className="wrap-anywhere text-muted-foreground" data-testid="recommendation-source">
          From {recommendation.sourceUrl}
        </p>
      )}
      {recommendation.ignored.length > 0 && (
        <ul className="space-y-1 text-muted-foreground" data-testid="recommendation-ignored">
          {recommendation.ignored.map((setting) => (
            <li key={setting.code} className="wrap-anywhere">
              Not applied: {settingLabel(setting.code, options)}: {setting.reason}
            </li>
          ))}
        </ul>
      )}
      {onApply && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11"
          disabled={disabled || !canApplyRecommendation(recommendation, options)}
          onClick={() => onApply(recommendation)}
          aria-label={`Apply ${recommendation.name}'s settings`}
          data-testid={`recommendation-apply-${recommendation.modid}`}
        >
          Apply
        </Button>
      )}
    </div>
  );
}
