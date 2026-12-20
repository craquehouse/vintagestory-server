/**
 * Story 33.3: worldgen recommendations in words, and what Apply fills (Epic 33 ADR-5
 * decision 3).
 */

import { describe, it, expect } from 'vitest';
import { unavailableWorldOptions, worldOptionsData } from '../../../tests/world-options';
import { stormlessMod, terraPrety } from '../../../tests/worldgen-recommendations';
import { NO_CHOICE, choosePlayStyle, generationFields } from './world-generation';
import { NO_HEIGHT_CHOICE, typeHeight } from './world-height';
import {
  applyRecommendation,
  canApplyRecommendation,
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
    const chosen = { ...choosePlayStyle('exploration'), changed: { allowFallingBlocks: true } };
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
