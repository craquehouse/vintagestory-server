/**
 * Story 33.3: worldgen recommendations in words, and what Apply fills (Epic 33 ADR-5
 * decision 3). Review: what leaving the source world undoes, and the closed section's note.
 * Third review: a play style chosen after Apply forgets the options it set.
 * Fourth review: only a play style or its defaults does, never a change of one option.
 */

import { describe, it, expect } from 'vitest';
import type { WorldgenRecommendation } from '@/api/types';
import { unavailableWorldOptions, worldOptionsData } from '../../../tests/world-options';
import {
  recommendationsData,
  stormlessMod,
  terraPrety,
} from '../../../tests/worldgen-recommendations';
import {
  NO_CHOICE,
  changeOption,
  choosePlayStyle,
  generationFields,
  shownValues,
  styleDefaults,
  type GenerationChange,
} from './world-generation';
import { NO_HEIGHT_CHOICE, typeHeight } from './world-height';
import {
  OVERRIDE_ERROR_HINT,
  RECOMMENDATIONS_FAILED,
  applyRecommendation,
  canApplyRecommendation,
  closedRecommendationsNote,
  forgetAppliedOptions,
  hasApplyToUndo,
  leaveSource,
  recordApply,
  restartsOptions,
  undoRecommendations,
  type AppliedFields,
  type AppliedRecommendations,
  isSafeExternalUrl,
  recommendationInWords,
  settingLabel,
  settingValueText,
} from './world-recommendations';

describe('recommendations in words', () => {
  it("uses the game's labels when its options are known", () => {
    expect(recommendationInWords(stormlessMod(), worldOptionsData())).toBe(
      'Height 384, Days per month 3 days, Temporal storms Off'
    );
  });

  it('falls back to the codes and values without the game', () => {
    expect(recommendationInWords(stormlessMod(), unavailableWorldOptions())).toBe(
      'Height 384, daysPerMonth 3, temporalStorms off'
    );
    expect(recommendationInWords(stormlessMod(), undefined)).toBe(
      'Height 384, daysPerMonth 3, temporalStorms off'
    );
  });

  it('says only the height when the options were ignored', () => {
    expect(recommendationInWords(terraPrety(), unavailableWorldOptions())).toBe('Height 448');
  });

  it('is empty when nothing is left', () => {
    expect(recommendationInWords(terraPrety({ mapSizeY: null }), undefined)).toBe('');
  });

  it('names the height and bools in words', () => {
    expect(settingLabel('map_size_y', undefined)).toBe('Height');
    expect(settingLabel('daysPerMonth', worldOptionsData())).toBe('Days per month');
    expect(settingValueText('allowFallingBlocks', false, worldOptionsData())).toBe('off');
    expect(settingValueText('allowFallingBlocks', true, undefined)).toBe('on');
    expect(settingValueText('map_size_y', 448, undefined)).toBe('448');
  });
});

describe('isSafeExternalUrl', () => {
  it.each(['https://mods.vintagestory.at/terraprety', 'http://example.com/x'])(
    'links %s',
    (url) => {
      expect(isSafeExternalUrl(url)).toBe(true);
    }
  );

  it.each(['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com', 'not a url', ''])(
    'does not link %j',
    (url) => {
      expect(isSafeExternalUrl(url)).toBe(false);
    }
  );
});

describe('applyRecommendation', () => {
  it('fills the height, marked as set by the mod, and the options as changes', () => {
    const data = worldOptionsData();
    const applied = applyRecommendation(data, NO_CHOICE, NO_HEIGHT_CHOICE, stormlessMod());
    expect(applied.height).toEqual({ text: '384', recommendedBy: 'Stormless' });
    // temporalStorms "off" differs from the primary's "sometimes"; daysPerMonth from its "12"
    expect(generationFields(applied.generation)).toEqual({
      worldOptions: { daysPerMonth: '3', temporalStorms: 'off' },
    });
  });

  it('keeps a chosen play style and other changes', () => {
    const data = worldOptionsData();
    const chosen = {
      ...choosePlayStyle('exploration'),
      changed: { allowFallingBlocks: true },
    };
    const applied = applyRecommendation(data, chosen, typeHeight('320'), stormlessMod());
    expect(applied.generation.playStyle).toBe('exploration');
    expect(applied.generation.changed).toEqual({
      allowFallingBlocks: true,
      daysPerMonth: '3',
    });
  });

  it('fills only the height when the game is not installed', () => {
    const applied = applyRecommendation(
      unavailableWorldOptions(),
      NO_CHOICE,
      NO_HEIGHT_CHOICE,
      stormlessMod()
    );
    expect(applied.height.text).toBe('384');
    expect(applied.generation).toBe(NO_CHOICE);
  });

  it('leaves the height as it is when the mod recommends none', () => {
    const height = typeHeight('320');
    const applied = applyRecommendation(
      worldOptionsData(),
      NO_CHOICE,
      height,
      stormlessMod({ mapSizeY: null })
    );
    expect(applied.height).toBe(height);
  });

  it('skips an option the game does not list', () => {
    const applied = applyRecommendation(
      worldOptionsData(),
      NO_CHOICE,
      NO_HEIGHT_CHOICE,
      stormlessMod({ worldOptions: { unknownOption: 'x' } })
    );
    expect(applied.generation.changed).toEqual({});
  });

  it('can apply a height, or options the game knows', () => {
    expect(canApplyRecommendation(terraPrety(), undefined)).toBe(true);
    const optionsOnly = stormlessMod({ mapSizeY: null });
    expect(canApplyRecommendation(optionsOnly, worldOptionsData())).toBe(true);
    expect(canApplyRecommendation(optionsOnly, unavailableWorldOptions())).toBe(false);
  });
});

// Story 33.3 review: leaving the source world undoes what Apply set
describe('undoRecommendations', () => {
  const data = worldOptionsData();
  /** Applies one mod after another from the given fields, as the dialog does */
  function applyAll(start: AppliedFields, mods: WorldgenRecommendation[]) {
    let fields = start;
    let applied: AppliedRecommendations | null = null;
    for (const mod of mods) {
      applied = recordApply(data, applied, fields, 'source', mod);
      fields = applyRecommendation(data, fields.generation, fields.height, mod);
    }
    if (applied === null) throw new Error('give at least one mod');
    return { fields, applied };
  }

  it('records the fields before the first Apply and the options each set, the last winning', () => {
    const start = { generation: NO_CHOICE, height: typeHeight('320') };
    const { applied } = applyAll(start, [
      stormlessMod(),
      terraPrety({
        worldOptions: { temporalStorms: 'sometimes', unknownOption: 'x' },
      }),
    ]);
    expect(applied.source).toBe('source');
    expect(applied.before).toEqual(start);
    expect(applied.options).toEqual({
      daysPerMonth: '3',
      temporalStorms: 'sometimes',
    });
  });

  it('records no option when the game is not installed', () => {
    const applied = recordApply(
      unavailableWorldOptions(),
      null,
      { generation: NO_CHOICE, height: NO_HEIGHT_CHOICE },
      'source',
      stormlessMod()
    );
    expect(applied.options).toEqual({});
  });

  it('puts back the height and options as they were before the first Apply', () => {
    const start = {
      generation: changeOption(data, NO_CHOICE, 'allowFallingBlocks', false),
      height: typeHeight('320'),
    };
    const { fields, applied } = applyAll(start, [stormlessMod(), terraPrety()]);
    expect(fields.height.text).toBe('448');
    const undone = undoRecommendations(data, fields, applied);
    expect(undone.height).toEqual(start.height);
    expect(shownValues(data, undone.generation)).toEqual(shownValues(data, start.generation));
    expect(generationFields(undone.generation)).toEqual({
      worldOptions: { allowFallingBlocks: false },
    });
  });

  it('keeps a height typed after Apply, and an option changed after it', () => {
    const { fields, applied } = applyAll({ generation: NO_CHOICE, height: NO_HEIGHT_CHOICE }, [
      stormlessMod(),
    ]);
    const edited = {
      generation: changeOption(data, fields.generation, 'daysPerMonth', '9'),
      height: typeHeight('480'),
    };
    const undone = undoRecommendations(data, edited, applied);
    expect(undone.height).toEqual(typeHeight('480'));
    // temporalStorms still showed the applied "off" and goes back; daysPerMonth was edited
    expect(generationFields(undone.generation)).toEqual({
      worldOptions: { daysPerMonth: '9' },
    });
  });

  it('touches no option once another play style was chosen', () => {
    const { applied } = applyAll({ generation: NO_CHOICE, height: NO_HEIGHT_CHOICE }, [
      stormlessMod(),
    ]);
    const restyled = {
      generation: changeOption(data, choosePlayStyle('exploration'), 'temporalStorms', 'off'),
      height: NO_HEIGHT_CHOICE,
    };
    expect(undoRecommendations(data, restyled, applied).generation).toBe(restyled.generation);
  });

  // Second review: an Apply after a play style change was left applied
  it('undoes the options applied under a play style chosen after an earlier Apply', () => {
    const start = { generation: NO_CHOICE, height: typeHeight('320') };
    // Apply under no play style chosen
    const first = terraPrety({ worldOptions: { allowFallingBlocks: false } });
    let applied = recordApply(data, null, start, 'source', first);
    let fields = applyRecommendation(data, start.generation, start.height, first);
    // Then a play style, which replaces the options, and an Apply that sets one
    fields = { ...fields, generation: choosePlayStyle('exploration') };
    applied = recordApply(data, applied, fields, 'source', stormlessMod());
    expect(applied.before).toEqual({
      generation: choosePlayStyle('exploration'),
      height: typeHeight('320'),
    });
    expect(applied.options).toEqual({ daysPerMonth: '3', temporalStorms: 'off' });
    fields = applyRecommendation(data, fields.generation, fields.height, stormlessMod());
    expect(generationFields(fields.generation)).toEqual({
      playStyle: 'exploration',
      worldOptions: { daysPerMonth: '3' },
    });

    const undone = undoRecommendations(data, fields, applied);
    expect(undone.height).toEqual(typeHeight('320'));
    // The play style the Admin chose stays; Stormless's option goes
    expect(generationFields(undone.generation)).toEqual({ playStyle: 'exploration' });
  });

  it('keeps the options applied since the first Apply while the play style stays', () => {
    const start = { generation: choosePlayStyle('exploration'), height: NO_HEIGHT_CHOICE };
    const { applied } = applyAll(start, [stormlessMod(), terraPrety()]);
    expect(applied.before).toEqual(start);
    expect(applied.options).toEqual({ daysPerMonth: '3', temporalStorms: 'off' });
  });

  it('puts back only the height without the game', () => {
    const unavailable = unavailableWorldOptions();
    const applied = recordApply(
      unavailable,
      null,
      { generation: NO_CHOICE, height: NO_HEIGHT_CHOICE },
      'source',
      terraPrety()
    );
    const fields = applyRecommendation(unavailable, NO_CHOICE, NO_HEIGHT_CHOICE, terraPrety());
    expect(undoRecommendations(unavailable, fields, applied)).toEqual({
      generation: NO_CHOICE,
      height: NO_HEIGHT_CHOICE,
    });
  });
});

// Third review: a play style round trip made an Admin's own value look applied
describe('a play style chosen after Apply', () => {
  const data = worldOptionsData();
  const threeDays = stormlessMod({ mapSizeY: 384, worldOptions: { daysPerMonth: '3' } });
  const start = { generation: choosePlayStyle('exploration'), height: NO_HEIGHT_CHOICE };

  /** A change of the play style and options, as the New world dialog makes it */
  function change(
    fields: AppliedFields,
    applied: AppliedRecommendations | null,
    next: AppliedFields['generation'],
    made: GenerationChange
  ) {
    return {
      fields: { ...fields, generation: next },
      applied: restartsOptions(made) ? forgetAppliedOptions(applied) : applied,
    };
  }

  it('starts the options again on a play style or its defaults, not on one option', () => {
    expect(restartsOptions('play-style')).toBe(true);
    expect(restartsOptions('defaults')).toBe(true);
    expect(restartsOptions('option')).toBe(false);
  });

  // Fourth review: an option edit that left no change was taken for the defaults
  it('keeps the applied options when an option edit leaves no change', () => {
    const start = { generation: NO_CHOICE, height: NO_HEIGHT_CHOICE };
    const twelveDays = stormlessMod({
      worldOptions: { daysPerMonth: '12', temporalStorms: 'off' },
    });
    // The Admin's 3 days, then Apply: the mod's 12 is the start, so only the storms change
    let fields: AppliedFields = {
      ...start,
      generation: changeOption(data, NO_CHOICE, 'daysPerMonth', '3'),
    };
    let applied: AppliedRecommendations | null = recordApply(
      data,
      null,
      fields,
      'source',
      twelveDays
    );
    fields = applyRecommendation(data, fields.generation, fields.height, twelveDays);
    expect(fields.generation.changed).toEqual({ temporalStorms: 'off' });
    // Storms back to the start: no change is left, but no play style started them again
    ({ fields, applied } = change(
      fields,
      applied,
      changeOption(data, fields.generation, 'temporalStorms', 'sometimes'),
      'option'
    ));
    expect(fields.generation.changed).toEqual({});
    if (applied === null) throw new Error('expected a record');
    expect(applied.options).toEqual({ daysPerMonth: '12', temporalStorms: 'off' });

    const undone = undoRecommendations(data, fields, applied);
    expect(generationFields(undone.generation)).toEqual({ worldOptions: { daysPerMonth: '3' } });
    expect(undone.height).toEqual(NO_HEIGHT_CHOICE);
  });

  it('forgets the applied options and keeps the height and the source', () => {
    const applied = recordApply(data, null, start, 'source', threeDays);
    expect(forgetAppliedOptions(applied)).toEqual({ ...applied, options: {} });
    expect(forgetAppliedOptions(null)).toBeNull();
    // A record kept only for its options has nothing left
    expect(forgetAppliedOptions({ ...applied, source: null })).toBeNull();
  });

  it('keeps a value the Admin set after a round trip through another play style', () => {
    let applied: AppliedRecommendations | null = recordApply(
      data,
      null,
      start,
      'source',
      threeDays
    );
    let fields = applyRecommendation(data, start.generation, start.height, threeDays);
    ({ fields, applied } = change(
      fields,
      applied,
      choosePlayStyle('surviveandbuild'),
      'play-style'
    ));
    ({ fields, applied } = change(fields, applied, choosePlayStyle('exploration'), 'play-style'));
    expect(shownValues(data, fields.generation).daysPerMonth).toBe('9');
    // The Admin sets the value Apply had set, themselves
    ({ fields, applied } = change(
      fields,
      applied,
      changeOption(data, fields.generation, 'daysPerMonth', '3'),
      'option'
    ));
    if (applied === null) throw new Error('expected a record');

    const undone = undoRecommendations(data, fields, applied);
    expect(generationFields(undone.generation)).toEqual({
      playStyle: 'exploration',
      worldOptions: { daysPerMonth: '3' },
    });
    // The height Apply set still goes back
    expect(undone.height).toEqual(NO_HEIGHT_CHOICE);
  });

  it("puts an option applied after the defaults back to the Admin's value before that Apply", () => {
    let applied: AppliedRecommendations | null = recordApply(
      data,
      null,
      start,
      'source',
      threeDays
    );
    let fields = applyRecommendation(data, start.generation, start.height, threeDays);
    const defaults = styleDefaults(data, fields.generation);
    if (defaults === null) throw new Error('expected the defaults');
    ({ fields, applied } = change(fields, applied, defaults, 'defaults'));
    ({ fields, applied } = change(
      fields,
      applied,
      changeOption(data, fields.generation, 'daysPerMonth', '12'),
      'option'
    ));
    // Applied again: the options' baseline is the Admin's 12, not the 9 before the first
    applied = recordApply(data, applied, fields, 'source', threeDays);
    fields = applyRecommendation(data, fields.generation, fields.height, threeDays);
    expect(applied.before.height).toEqual(NO_HEIGHT_CHOICE);

    const undone = undoRecommendations(data, fields, applied);
    expect(shownValues(data, undone.generation).daysPerMonth).toBe('12');
    expect(undone.height).toEqual(NO_HEIGHT_CHOICE);
  });
});

// Second review: a world switch reads the world options again as the source changes
describe('leaveSource', () => {
  const data = worldOptionsData();
  const start = { generation: NO_CHOICE, height: NO_HEIGHT_CHOICE };
  const applied = recordApply(data, null, start, 'main', stormlessMod());
  const fields = applyRecommendation(data, NO_CHOICE, NO_HEIGHT_CHOICE, stormlessMod());

  it('undoes everything and keeps no record when the world options are known', () => {
    const left = leaveSource(data, fields, applied);
    expect(left.fields).toEqual(start);
    expect(left.applied).toBeNull();
  });

  it('puts back the height at once and keeps the options to undo when they are not', () => {
    const left = leaveSource(undefined, fields, applied);
    expect(left.fields).toEqual({ generation: fields.generation, height: NO_HEIGHT_CHOICE });
    expect(left.applied).toEqual({ ...applied, source: null });
    if (left.applied === null) throw new Error('expected a record');

    // Not yet: the world options are still being read
    expect(hasApplyToUndo(left.applied, 'third', undefined)).toBe(false);
    // Then they are known, and the options go back
    expect(hasApplyToUndo(left.applied, 'third', data)).toBe(true);
    const later = leaveSource(data, left.fields, left.applied);
    expect(later.fields).toEqual(start);
    expect(later.applied).toBeNull();
  });

  it('keeps no record without the world options when no option was applied', () => {
    const heightOnly = recordApply(data, null, start, 'main', terraPrety());
    expect(leaveSource(undefined, fields, heightOnly).applied).toBeNull();
  });

  it('has an Apply to undo only when its source world was left', () => {
    expect(hasApplyToUndo(null, 'main', data)).toBe(false);
    expect(hasApplyToUndo(applied, 'main', data)).toBe(false);
    expect(hasApplyToUndo(applied, 'third', data)).toBe(true);
    expect(hasApplyToUndo(applied, '', undefined)).toBe(true);
  });
});

describe('closedRecommendationsNote', () => {
  const query = (overrides = {}) => ({
    data: undefined,
    isLoading: false,
    isError: false,
    ...overrides,
  });

  it('says the read failed, and nothing while it loads or when all is well', () => {
    expect(closedRecommendationsNote(query({ isError: true }))).toBe(RECOMMENDATIONS_FAILED);
    expect(closedRecommendationsNote(query({ isLoading: true }))).toBeNull();
    expect(closedRecommendationsNote(query({ data: recommendationsData([]) }))).toBeNull();
  });

  it('names a broken operator file, with no recommendation too', () => {
    const broken = recommendationsData([], {
      overrideError: 'line 3: not JSON',
    });
    expect(closedRecommendationsNote(query({ data: broken }))).toBe(OVERRIDE_ERROR_HINT);
    // Data from an earlier read wins over a later failure
    expect(closedRecommendationsNote(query({ data: broken, isError: true }))).toBe(
      OVERRIDE_ERROR_HINT
    );
  });
});
