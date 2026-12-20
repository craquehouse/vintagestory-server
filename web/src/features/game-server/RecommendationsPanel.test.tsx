/**
 * Story 33.3: the recommendations panel (Epic 33 ADR-5 decisions 3 and 6, FR428 to FR430).
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { unavailableWorldOptions, worldOptionsData } from '../../../tests/world-options';
import {
  heightConflict,
  recommendationsData,
  stormlessMod,
  terraPrety,
} from '../../../tests/worldgen-recommendations';
import { DialogRecommendations, RecommendationsPanel } from './RecommendationsPanel';
import { RECOMMENDATIONS_FAILED, RECOMMENDATIONS_LOADING } from './world-recommendations';

describe('RecommendationsPanel', () => {
  it('shows a recommendation in words with a link to its mod page', () => {
    render(
      <RecommendationsPanel
        data={recommendationsData([terraPrety()])}
        options={unavailableWorldOptions()}
        onApply={vi.fn()}
      />
    );
    const card = screen.getByTestId('recommendation-terraprety');
    expect(card).toHaveTextContent('Recommended by Terra Prety');
    expect(within(card).getByTestId('recommendation-settings')).toHaveTextContent('Height 448');
    expect(card).toHaveTextContent('the mod says to ignore it');
    const link = within(card).getByRole('link', { name: /Terra Prety's mod page/ });
    expect(link).toHaveAttribute('href', 'https://mods.vintagestory.at/terraprety');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows the ignored settings in muted text', () => {
    render(
      <RecommendationsPanel
        data={recommendationsData([terraPrety()])}
        options={unavailableWorldOptions()}
      />
    );
    const ignored = screen.getByTestId('recommendation-ignored');
    expect(ignored).toHaveClass('text-muted-foreground');
    expect(ignored).toHaveTextContent(
      'Not applied: landformScale: The game is not installed, so no option can be set'
    );
    expect(ignored).toHaveTextContent('Not applied: upheavelCommonness:');
  });

  it("uses the game's labels when its options are known", () => {
    render(
      <RecommendationsPanel
        data={recommendationsData([stormlessMod()])}
        options={worldOptionsData()}
      />
    );
    expect(screen.getByTestId('recommendation-settings')).toHaveTextContent(
      'Height 384, Days per month 3 days, Temporal storms Off'
    );
  });

  it.each(['javascript:alert(1)', 'data:text/html,x'])('does not link %s', (url) => {
    render(
      <RecommendationsPanel
        data={recommendationsData([terraPrety({ sourceUrl: url })])}
        options={undefined}
      />
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByTestId('recommendation-source')).toHaveTextContent(`From ${url}`);
  });

  it('applies one mod at a time', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(
      <RecommendationsPanel
        data={recommendationsData([terraPrety(), stormlessMod()])}
        options={worldOptionsData()}
        onApply={onApply}
      />
    );
    await user.click(screen.getByRole('button', { name: "Apply Stormless's settings" }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0]).toMatchObject({ modid: 'stormless' });
  });

  it('lists every value of a conflict with its mod under a warning, choosing none', () => {
    render(
      <RecommendationsPanel
        data={recommendationsData([terraPrety(), stormlessMod()], {
          conflicts: [
            heightConflict(),
            {
              code: 'temporalStorms',
              values: [
                { modid: 'stormless', name: 'Stormless', value: 'off' },
                { modid: 'other', name: 'Other', value: 'sometimes' },
              ],
            },
          ],
        })}
        options={worldOptionsData()}
        onApply={vi.fn()}
      />
    );
    const conflicts = screen.getByTestId('recommendation-conflicts');
    expect(conflicts).toHaveTextContent('These mods recommend different settings. None is chosen');
    expect(
      within(conflicts)
        .getAllByTestId('recommendation-conflict')
        .map((c) => c.textContent)
    ).toEqual([
      'Height: 448 (Terra Prety), 384 (Stormless)',
      'Temporal storms: Off (Stormless), Every few days (Other)',
    ]);
    // In a dialog (Apply offered) the notice is announced when it appears
    expect(conflicts).toHaveAttribute('role', 'status');
    // Apply stays per mod
    expect(screen.getByRole('button', { name: "Apply Terra Prety's settings" })).toBeEnabled();
    expect(screen.getByRole('button', { name: "Apply Stormless's settings" })).toBeEnabled();
  });

  it('offers no Apply without onApply (a Monitor)', () => {
    render(
      <RecommendationsPanel
        data={recommendationsData([terraPrety()], { conflicts: [heightConflict()] })}
        options={undefined}
      />
    );
    expect(screen.getByText('Recommended by Terra Prety')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    // A Worlds page row is not a live region
    expect(screen.getByTestId('recommendation-conflicts')).not.toHaveAttribute('role');
  });

  it('disables Apply when nothing could be filled, and while busy', () => {
    const { rerender } = render(
      <RecommendationsPanel
        data={recommendationsData([stormlessMod({ mapSizeY: null })])}
        options={unavailableWorldOptions()}
        onApply={vi.fn()}
      />
    );
    expect(screen.getByRole('button', { name: "Apply Stormless's settings" })).toBeDisabled();
    rerender(
      <RecommendationsPanel
        data={recommendationsData([terraPrety()])}
        options={undefined}
        onApply={vi.fn()}
        disabled
      />
    );
    expect(screen.getByRole('button', { name: "Apply Terra Prety's settings" })).toBeDisabled();
  });

  it('says when a mod is disabled in the world', () => {
    render(
      <RecommendationsPanel
        data={recommendationsData([terraPrety({ enabled: false })])}
        options={undefined}
      />
    );
    expect(screen.getByTestId('recommendation-terraprety')).toHaveTextContent(
      'Recommended by Terra Prety (disabled in this world)'
    );
  });

  it('reports a broken operator file, with or without recommendations', () => {
    render(
      <RecommendationsPanel
        data={recommendationsData([], { overrideError: 'The file is not valid JSON' })}
        options={undefined}
      />
    );
    expect(screen.getByTestId('recommendations-override-error')).toHaveTextContent(
      "The operator's recommendations file has a problem, so some of its entries are not used: The file is not valid JSON"
    );
  });

  it('renders nothing when there is nothing to say', () => {
    const { container } = render(
      <RecommendationsPanel data={recommendationsData([])} options={undefined} onApply={vi.fn()} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

// Story 33.3 review: the dialogs say when the recommendations are read or could not be
describe('DialogRecommendations', () => {
  const query = (overrides = {}) => ({
    data: undefined,
    isLoading: false,
    isError: false,
    ...overrides,
  });

  it('shows the panel once read, even when a later read failed', () => {
    render(
      <DialogRecommendations
        query={query({ data: recommendationsData([terraPrety()]), isError: true })}
        options={undefined}
        onApply={vi.fn()}
      />
    );
    expect(screen.getByTestId('recommendation-terraprety')).toBeInTheDocument();
    expect(screen.queryByTestId('recommendations-failed')).not.toBeInTheDocument();
  });

  it('says the read failed, in muted text', () => {
    render(
      <DialogRecommendations
        query={query({ isError: true })}
        options={undefined}
        onApply={vi.fn()}
      />
    );
    const failed = screen.getByTestId('recommendations-failed');
    expect(failed).toHaveTextContent(RECOMMENDATIONS_FAILED);
    expect(failed).toHaveClass('text-muted-foreground');
  });

  it('says they are being read, and nothing for a query that is not asked', () => {
    const { container, rerender } = render(
      <DialogRecommendations
        query={query({ isLoading: true })}
        options={undefined}
        onApply={vi.fn()}
      />
    );
    expect(screen.getByTestId('recommendations-loading')).toHaveTextContent(
      RECOMMENDATIONS_LOADING
    );
    rerender(<DialogRecommendations query={query()} options={undefined} onApply={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
