/**
 * Story 32.5: the "World generation" section (Epic 32 ADR-5 decisions 1 and 2).
 */

import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorldOptionsData } from '@/api/types';
import { worldOptionsData } from '../../../tests/world-options';
import { WorldGenerationSection } from './WorldGenerationSection';
import { NO_CHOICE, generationFields, type GenerationChoice } from './world-generation';

const NOTE = 'Starts from the primary.';

/** The section with its own state; `fields()` reads what a request would carry. */
function renderSection(data: WorldOptionsData = worldOptionsData(), disabled = false) {
  let latest: GenerationChoice = NO_CHOICE;
  function Harness() {
    const [choice, setChoice] = useState<GenerationChoice>(NO_CHOICE);
    latest = choice;
    return (
      <WorldGenerationSection
        data={data}
        choice={choice}
        onChange={setChoice}
        note={NOTE}
        disabled={disabled}
      />
    );
  }
  render(<Harness />);
  return { fields: () => generationFields(latest) };
}

const toggle = () => screen.getByRole('button', { name: 'World generation' });

/** Opens a select from the keyboard: under jsdom a click does not open one. */
async function pick(user: ReturnType<typeof userEvent.setup>, field: string, item: string) {
  screen.getByRole('combobox', { name: field }).focus();
  await user.keyboard('{Enter}');
  await user.click(await screen.findByTestId(item));
}

describe('WorldGenerationSection', () => {
  it('is closed by default and opens', async () => {
    const user = userEvent.setup();
    renderSection();
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('world-generation-note')).toHaveTextContent(NOTE);
    expect(screen.getByRole('combobox', { name: 'Play style' })).toBeInTheDocument();

    await user.click(toggle());
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it("is prefilled from the primary and groups the options by the game's categories", async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(toggle());

    expect(screen.getByRole('combobox', { name: 'Play style' })).toHaveTextContent('Standard');
    expect(screen.getByRole('combobox', { name: 'Play style' })).toHaveAccessibleDescription(
      'The default experience'
    );
    const groups = screen.getAllByRole('group');
    expect(groups.map((g) => g.querySelector('legend')?.textContent)).toEqual([
      'World generation',
      'Temporal stability',
    ]);
    expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('12 days');
    expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveAccessibleDescription(
      'How long a month lasts'
    );
    expect(screen.getByRole('switch', { name: 'Gravity' })).toBeChecked();
    expect(screen.getByRole('combobox', { name: 'Temporal storms' })).toHaveTextContent(
      'Every few days'
    );
  });

  it('keeps only the options changed, without a play style', async () => {
    const user = userEvent.setup();
    const { fields } = renderSection();
    await user.click(toggle());
    expect(fields()).toEqual({});

    await user.click(screen.getByRole('switch', { name: 'Gravity' }));
    await pick(user, 'Days per month', 'world-option-daysPerMonth-3');
    expect(screen.getByRole('switch', { name: 'Gravity' })).not.toBeChecked();
    expect(fields()).toEqual({ worldOptions: { allowFallingBlocks: false, daysPerMonth: '3' } });
  });

  it('a play style starts its options again from its own values', async () => {
    const user = userEvent.setup();
    const { fields } = renderSection();
    await user.click(toggle());
    await pick(user, 'Days per month', 'world-option-daysPerMonth-3');

    await pick(user, 'Play style', 'world-generation-play-style-exploration');
    expect(screen.getByRole('combobox', { name: 'Play style' })).toHaveTextContent('Exploration');
    expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('9 days');
    expect(screen.getByRole('switch', { name: 'Gravity' })).not.toBeChecked();
    expect(screen.getByRole('combobox', { name: 'Temporal storms' })).toHaveTextContent('Off');
    expect(fields()).toEqual({ playStyle: 'exploration' });
  });

  it("uses the play style's defaults", async () => {
    const user = userEvent.setup();
    const { fields } = renderSection();
    await user.click(toggle());
    const defaults = screen.getByRole('button', { name: "Use the play style's defaults" });

    await user.click(defaults);
    // The primary's daysPerMonth "12" gives way to the default "9"
    expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('9 days');
    expect(fields()).toEqual({ playStyle: 'surviveandbuild' });
    expect(defaults).toBeDisabled();

    await user.click(screen.getByRole('switch', { name: 'Gravity' }));
    expect(defaults).toBeEnabled();
    await user.click(defaults);
    expect(screen.getByRole('switch', { name: 'Gravity' })).toBeChecked();
    expect(fields()).toEqual({ playStyle: 'surviveandbuild' });
  });

  it('shows a play style and a value the game does not offer as the config has them', async () => {
    const user = userEvent.setup();
    const base = worldOptionsData();
    renderSection(
      worldOptionsData({
        primary: {
          ...base.primary,
          playStyle: 'modded',
          worldConfiguration: { daysPerMonth: '30' },
        },
      })
    );
    await user.click(toggle());
    expect(screen.getByRole('combobox', { name: 'Play style' })).toHaveTextContent(
      'modded (not offered by the game)'
    );
    expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent(
      '30 (not offered by the game)'
    );
    expect(screen.getByRole('button', { name: "Use the play style's defaults" })).toBeDisabled();
  });

  // Radix refuses a SelectItem whose value is "": an empty PlayStyle must not become one
  it.each([
    ['an empty', ''],
    ['no', null],
  ])('shows "None set" for %s play style in the config and lets one be chosen', async (_, code) => {
    const user = userEvent.setup();
    const base = worldOptionsData();
    const { fields } = renderSection(
      worldOptionsData({ primary: { ...base.primary, playStyle: code } })
    );
    await user.click(toggle());
    expect(screen.getByRole('combobox', { name: 'Play style' })).toHaveTextContent('None set');
    expect(screen.getByRole('button', { name: "Use the play style's defaults" })).toBeDisabled();

    await pick(user, 'Play style', 'world-generation-play-style-exploration');
    expect(screen.getByRole('combobox', { name: 'Play style' })).toHaveTextContent('Exploration');
    expect(fields()).toEqual({ playStyle: 'exploration' });
  });

  it('disables every field while the dialog is busy', async () => {
    const user = userEvent.setup();
    renderSection(worldOptionsData(), true);
    await user.click(toggle());
    expect(screen.getByRole('combobox', { name: 'Play style' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Gravity' })).toBeDisabled();
    expect(screen.getByRole('button', { name: "Use the play style's defaults" })).toBeDisabled();
  });
});
