/**
 * Story 32.5: the "World generation" section (Epic 32 ADR-5 decisions 1 and 2).
 * Story 33.3 fourth review: each change says what made it.
 */

import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorldOptionsData } from '@/api/types';
import { unavailableWorldOptions, worldOptionsData } from '../../../tests/world-options';
import { WorldGenerationSection } from './WorldGenerationSection';
import {
  NO_CHOICE,
  generationFields,
  type GenerationChange,
  type GenerationChoice,
} from './world-generation';
import { NO_HEIGHT_CHOICE, heightField, type HeightChoice } from './world-height';

const NOTE = 'Starts from the primary.';

/** The section with its own state; `fields()` reads what a request would carry. */
function renderSection(
  data: WorldOptionsData = worldOptionsData(),
  disabled = false,
  startHeight: HeightChoice = NO_HEIGHT_CHOICE
) {
  let latest: GenerationChoice = NO_CHOICE;
  let latestHeight: HeightChoice = startHeight;
  const changes: GenerationChange[] = [];
  function Harness() {
    const [choice, setChoice] = useState<GenerationChoice>(NO_CHOICE);
    const [height, setHeight] = useState<HeightChoice>(startHeight);
    latest = choice;
    latestHeight = height;
    return (
      <WorldGenerationSection
        data={data}
        choice={choice}
        onChange={(next, change) => {
          changes.push(change);
          setChoice(next);
        }}
        height={height}
        onHeightChange={setHeight}
        note={NOTE}
        disabled={disabled}
      />
    );
  }
  render(<Harness />);
  return {
    fields: () => generationFields(latest),
    height: () => heightField(data, latestHeight),
    heightChoice: () => latestHeight,
    changes,
  };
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

  // Story 33.3 fourth review: the New world dialog forgets applied options only on a restart
  it('says what made each change: a play style, its defaults, or one option', async () => {
    const user = userEvent.setup();
    const { fields, changes } = renderSection();
    await user.click(toggle());
    await pick(user, 'Play style', 'world-generation-play-style-exploration');
    await pick(user, 'Days per month', 'world-option-daysPerMonth-3');
    await user.click(screen.getByRole('button', { name: "Use the play style's defaults" }));
    await pick(user, 'Temporal storms', 'world-option-temporalStorms-sometimes');
    // Back to the start: an option change that leaves no change is still one option
    await pick(user, 'Temporal storms', 'world-option-temporalStorms-off');
    expect(fields()).toEqual({ playStyle: 'exploration' });
    expect(changes).toEqual(['play-style', 'option', 'defaults', 'option', 'option']);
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
    expect(screen.getByRole('spinbutton', { name: 'World height' })).toBeDisabled();
  });

  // Story 33.3 (Epic 33 ADR-5 decisions 1 and 2)
  describe('World height', () => {
    const heightInput = () => screen.getByRole('spinbutton', { name: 'World height' });
    const warnings = () =>
      screen.queryAllByTestId('world-height-warning').map((w) => w.textContent);

    async function setHeight(user: ReturnType<typeof userEvent.setup>, text: string) {
      await user.clear(heightInput());
      if (text) await user.type(heightInput(), text);
    }

    it('comes first, prefilled from the world, stepping by 32 from 32 to 16384', async () => {
      const user = userEvent.setup();
      const { height } = renderSection();
      await user.click(toggle());
      const field = heightInput();
      expect(field).toHaveValue(256);
      expect(field).toHaveAttribute('min', '32');
      expect(field).toHaveAttribute('max', '16384');
      expect(field).toHaveAttribute('step', '32');
      expect(field).toHaveClass('min-h-11');
      expect(warnings()).toEqual([]);
      expect(height()).toBeUndefined();
    });

    it("starts from the asked world's own height", async () => {
      const user = userEvent.setup();
      const base = worldOptionsData();
      renderSection(
        worldOptionsData({ world: { ...base.primary, worldId: 'tall', mapSizeY: 448 } })
      );
      await user.click(toggle());
      expect(heightInput()).toHaveValue(448);
    });

    it('starts at 256 for a primary that never started', async () => {
      const user = userEvent.setup();
      const base = worldOptionsData();
      renderSection(worldOptionsData({ primary: { ...base.primary, mapSizeY: null } }));
      await user.click(toggle());
      expect(heightInput()).toHaveValue(256);
    });

    it("shows the game's warning for the shown play style, and the request takes the height", async () => {
      const user = userEvent.setup();
      const { height } = renderSection();
      await user.click(toggle());
      await setHeight(user, '448');
      expect(warnings()).toEqual([
        "The recommended world height for survival is 256 blocks, you've selected 448. This will slow down certain parts of the game. Also World generation is not well adapted to large heights yet.",
      ]);
      expect(heightInput()).toHaveAccessibleDescription(/you've selected 448/);
      expect(height()).toBe(448);

      await setHeight(user, '96');
      expect(warnings()).toEqual([
        "The recommended world height for survival is 256 blocks, you've selected 96. You might not get the full survival experience at that height.",
        "The game's own client offers no world height below 128.",
      ]);

      await setHeight(user, '384');
      expect(warnings()).toEqual([]);
    });

    it('follows the creative rules once Creative Building is chosen', async () => {
      const user = userEvent.setup();
      const base = worldOptionsData();
      const creative = {
        ...base.playStyles[0],
        code: 'creativebuilding',
        label: 'Creative Building',
        description: null,
      };
      renderSection(worldOptionsData({ playStyles: [...base.playStyles, creative] }));
      await user.click(toggle());
      await setHeight(user, '1024');
      expect(warnings()).toHaveLength(1);

      await pick(user, 'Play style', 'world-generation-play-style-creativebuilding');
      expect(warnings()).toEqual([]);
      await setHeight(user, '2080');
      expect(warnings()).toEqual([
        "The recommended world height for creative building is 128-1024 blocks, you've selected 2080. This will slow down certain parts of the game.",
        "The game's own client offers no world height above 2048, and the game may take very long to start a world this high.",
      ]);
    });

    it.each([
      [
        '300',
        'The world height must be a multiple of 32; the game cannot make a world 300 blocks high.',
      ],
      ['16416', 'The world height must be from 32 to 16384 blocks.'],
      ['', 'Enter a world height.'],
    ])('shows %j as a problem, with no warning, and sends no height', async (text, problem) => {
      const user = userEvent.setup();
      const { height } = renderSection();
      await user.click(toggle());
      await setHeight(user, text);
      expect(screen.getByTestId('world-height-problem')).toHaveTextContent(problem);
      expect(heightInput()).toHaveAttribute('aria-invalid', 'true');
      expect(warnings()).toEqual([]);
      expect(height()).toBeUndefined();
    });

    it('starts open on a world whose own height is a problem, and says it when closed', async () => {
      const user = userEvent.setup();
      const base = worldOptionsData();
      renderSection(worldOptionsData({ primary: { ...base.primary, mapSizeY: 300 } }));
      expect(toggle()).toHaveAttribute('aria-expanded', 'true');
      expect(heightInput()).toHaveValue(300);
      expect(screen.getByTestId('world-height-problem')).toBeInTheDocument();

      await user.click(toggle());
      expect(screen.getByTestId('world-height-problem-closed')).toHaveTextContent(
        'The world height must be a multiple of 32'
      );
      expect(toggle()).toHaveAccessibleDescription(/multiple of 32/);
    });

    it('says who recommended the height until it is edited', async () => {
      const user = userEvent.setup();
      const { heightChoice } = renderSection(worldOptionsData(), false, {
        text: '448',
        recommendedBy: 'Terra Prety',
      });
      await user.click(toggle());
      expect(screen.getByTestId('world-height-recommended-by')).toHaveTextContent(
        'Recommended by Terra Prety'
      );
      expect(warnings()).toHaveLength(1);

      await user.type(heightInput(), '0');
      expect(heightChoice()).toEqual({ text: '4480', recommendedBy: null });
      expect(screen.queryByTestId('world-height-recommended-by')).not.toBeInTheDocument();
    });

    // Story 33.3 review: focus stays where the change was made, so changes are announced
    it('announces the problem as an alert and the warnings as a status, the help outside', async () => {
      const user = userEvent.setup();
      renderSection();
      await user.click(toggle());
      const status = screen.getByRole('status');
      expect(status).toBeEmptyDOMElement();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByText(/A multiple of 32 from 32 to 16384/)).not.toHaveAttribute('role');
      expect(status).not.toHaveTextContent('A multiple of 32');

      await setHeight(user, '448');
      expect(screen.getByRole('status')).toBe(status);
      expect(within(status).getAllByTestId('world-height-warning')).toHaveLength(1);

      await setHeight(user, '300');
      expect(screen.getByRole('alert')).toHaveTextContent('multiple of 32');
      expect(status).toBeEmptyDOMElement();
      // Both stay in the field's description
      expect(heightInput()).toHaveAccessibleDescription(/multiple of 32/);
    });

    it("offers only the height when the game's options are not known", async () => {
      const user = userEvent.setup();
      const { height } = renderSection(unavailableWorldOptions());
      await user.click(toggle());
      expect(heightInput()).toHaveValue(256);
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
      expect(screen.queryByRole('switch')).not.toBeInTheDocument();
      expect(screen.getByTestId('world-generation-no-options')).toHaveTextContent(
        "The installed game's play styles and world options are not known (The game is not installed), so only the height can be set here."
      );
      await setHeight(user, '448');
      // The world's play style (surviveandbuild) decides the warning without the game
      expect(warnings()).toHaveLength(1);
      expect(height()).toBe(448);
    });
  });
  // Story 33.3 review: the recommendations' trouble shows under the closed toggle
  it('shows the closed note only while closed', async () => {
    const user = userEvent.setup();
    render(
      <WorldGenerationSection
        data={worldOptionsData()}
        choice={NO_CHOICE}
        onChange={vi.fn()}
        height={NO_HEIGHT_CHOICE}
        onHeightChange={vi.fn()}
        note={NOTE}
        closedNote="Could not read the recommended settings for this world."
      />
    );
    const closedNote = screen.getByTestId('world-generation-closed-note');
    expect(closedNote).toHaveTextContent('Could not read the recommended settings');
    expect(closedNote).toHaveClass('text-muted-foreground');
    expect(screen.queryByTestId('world-generation-recommended-hint')).not.toBeInTheDocument();
    await user.click(toggle());
    expect(screen.queryByTestId('world-generation-closed-note')).not.toBeInTheDocument();
  });
});
