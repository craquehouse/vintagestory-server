import { describe, it, expect } from 'vitest';
import type { WorldOption } from '@/api/types';
import { unavailableWorldOptions, worldOptionsData } from '../../../tests/world-options';
import {
  NO_CHOICE,
  changeOption,
  choosePlayStyle,
  generationFields,
  hasChoice,
  hasWorldOptions,
  optionValue,
  shownCategories,
  shownPlayStyle,
  shownValues,
  startingValues,
  startingWorld,
  styleDefaults,
} from './world-generation';

/** Story 32.5: the rules of the "World generation" section. */

const data = worldOptionsData();
const [daysPerMonth, gravity] = data.categories[0].options;

describe('starting values', () => {
  it('take the primary config, then its play style, then the defaults', () => {
    expect(startingValues(data, null)).toEqual({
      daysPerMonth: '12', // the primary's WorldConfiguration
      allowFallingBlocks: true, // the default "true"
      temporalStorms: 'sometimes', // surviveandbuild's own value
    });
  });

  it("take a chosen play style's values and the defaults, not the primary config", () => {
    expect(startingValues(data, 'exploration')).toEqual({
      daysPerMonth: '9',
      allowFallingBlocks: false,
      temporalStorms: 'off',
    });
  });

  it('use the defaults when the primary has no config and an unknown play style', () => {
    const odd = worldOptionsData({
      primary: { ...data.primary, playStyle: 'modded', worldConfiguration: null },
    });
    expect(startingValues(odd, null)).toEqual({
      daysPerMonth: '9',
      allowFallingBlocks: true,
      temporalStorms: 'sometimes',
    });
    expect(shownPlayStyle(odd, NO_CHOICE)).toBe('modded');
  });

  it('read a bool from "false" and a dropdown from a number, and skip other values', () => {
    const typed = worldOptionsData({
      primary: {
        ...data.primary,
        worldConfiguration: { allowFallingBlocks: 'false', daysPerMonth: 3, temporalStorms: {} },
      },
    });
    expect(startingValues(typed, null)).toEqual({
      daysPerMonth: '3',
      allowFallingBlocks: false,
      temporalStorms: 'sometimes',
    });
  });

  it('start from the world asked for (?world=) over the primary, when there is one', () => {
    const reset = worldOptionsData({
      world: {
        worldId: 'test',
        playStyle: 'exploration',
        playStyleLangCode: null,
        worldType: 'standard',
        worldConfiguration: { daysPerMonth: '3' },
        mapSizeY: 256,
      },
    });
    expect(startingWorld(reset).worldId).toBe('test');
    expect(startingWorld(data).worldId).toBe('main');
    expect(shownPlayStyle(reset, NO_CHOICE)).toBe('exploration');
    expect(startingValues(reset, null)).toEqual({
      daysPerMonth: '3', // the world's own WorldConfiguration, not the primary's 12
      allowFallingBlocks: false, // exploration's
      temporalStorms: 'off', // exploration's
    });
    expect(styleDefaults(reset, NO_CHOICE)).toEqual({ playStyle: 'exploration', changed: {} });
    // Back at the world's own value is no change: its config keeps it
    const back = changeOption(
      reset,
      changeOption(reset, NO_CHOICE, 'daysPerMonth', '12'),
      'daysPerMonth',
      '3'
    );
    expect(generationFields(back)).toEqual({});
    // The primary's value is a change for this world
    expect(generationFields(changeOption(reset, NO_CHOICE, 'daysPerMonth', '12'))).toEqual({
      worldOptions: { daysPerMonth: '12' },
    });
  });

  it('keep a dropdown value the game does not offer, as the config has it', () => {
    const odd = worldOptionsData({
      primary: { ...data.primary, worldConfiguration: { daysPerMonth: '30' } },
    });
    expect(startingValues(odd, null).daysPerMonth).toBe('30');
  });
});

describe('optionValue', () => {
  it('reads bools from booleans and their strings only', () => {
    expect(optionValue(gravity, true)).toBe(true);
    expect(optionValue(gravity, 'true')).toBe(true);
    expect(optionValue(gravity, false)).toBe(false);
    expect(optionValue(gravity, 'false')).toBe(false);
    expect(optionValue(gravity, 'yes')).toBeUndefined();
    expect(optionValue(gravity, 1)).toBeUndefined();
  });

  it('reads dropdowns from strings and finite numbers only', () => {
    expect(optionValue(daysPerMonth, '6')).toBe('6');
    expect(optionValue(daysPerMonth, 6)).toBe('6');
    expect(optionValue(daysPerMonth, Number.NaN)).toBeUndefined();
    expect(optionValue(daysPerMonth, null)).toBeUndefined();
    expect(optionValue(daysPerMonth, true)).toBeUndefined();
  });
});

describe('choices', () => {
  it('send nothing when nothing was chosen', () => {
    expect(generationFields(NO_CHOICE)).toEqual({});
    expect(hasChoice(NO_CHOICE)).toBe(false);
    expect(shownValues(data, NO_CHOICE)).toEqual(startingValues(data, null));
  });

  it('send only the changed options, without a play style', () => {
    const choice = changeOption(data, NO_CHOICE, 'temporalStorms', 'off');
    expect(generationFields(choice)).toEqual({ worldOptions: { temporalStorms: 'off' } });
    expect(shownValues(data, choice).temporalStorms).toBe('off');
    expect(hasChoice(choice)).toBe(true);
  });

  it('forget a change set back to its starting value', () => {
    const changed = changeOption(data, NO_CHOICE, 'daysPerMonth', '3');
    const back = changeOption(data, changed, 'daysPerMonth', '12');
    expect(generationFields(back)).toEqual({});
  });

  it('start again from a chosen play style, dropping the changes', () => {
    const changed = changeOption(data, NO_CHOICE, 'daysPerMonth', '3');
    const choice = choosePlayStyle('exploration');
    expect(choice).toEqual({ playStyle: 'exploration', changed: {} });
    expect(generationFields(choice)).toEqual({ playStyle: 'exploration' });
    expect(shownValues(data, choice)).toEqual(startingValues(data, 'exploration'));
    expect(changed.changed).toEqual({ daysPerMonth: '3' });
  });

  it('send the play style and the options changed after it, against its own values', () => {
    let choice = choosePlayStyle('exploration');
    choice = changeOption(data, choice, 'allowFallingBlocks', true);
    choice = changeOption(data, choice, 'temporalStorms', 'off'); // exploration's own value
    expect(generationFields(choice)).toEqual({
      playStyle: 'exploration',
      worldOptions: { allowFallingBlocks: true },
    });
  });

  it("use the shown play style's defaults", () => {
    const changed = changeOption(data, NO_CHOICE, 'daysPerMonth', '3');
    expect(styleDefaults(data, changed)).toEqual({ playStyle: 'surviveandbuild', changed: {} });
    const chosen = changeOption(data, choosePlayStyle('exploration'), 'daysPerMonth', '3');
    expect(styleDefaults(data, chosen)).toEqual({ playStyle: 'exploration', changed: {} });
  });

  it('have no play style defaults when the shown play style is unknown', () => {
    const odd = worldOptionsData({ primary: { ...data.primary, playStyle: null } });
    expect(styleDefaults(odd, NO_CHOICE)).toBeNull();
  });
});

describe('what the section offers', () => {
  it('shows dropdowns with values and bools, and drops empty categories', () => {
    const other: WorldOption = { ...daysPerMonth, code: 'odd', dataType: 'string', values: null };
    const empty: WorldOption = { ...daysPerMonth, code: 'empty', values: [] };
    const odd = worldOptionsData({
      categories: [...data.categories, { code: 'mods', label: 'Mods', options: [other, empty] }],
    });
    expect(shownCategories(odd).map((c) => c.code)).toEqual(['worldgen', 'temporalstability']);
  });

  it('has options only when they are available and there is something to show', () => {
    expect(hasWorldOptions(data)).toBe(true);
    expect(hasWorldOptions(undefined)).toBe(false);
    expect(hasWorldOptions(unavailableWorldOptions())).toBe(false);
    expect(hasWorldOptions(worldOptionsData({ playStyles: [] }))).toBe(false);
  });
});
