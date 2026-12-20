/**
 * Story 33.3: the World height field's rules (Epic 33 ADR-1 decision 3, ADR-5 decisions 1
 * and 2).
 */

import { describe, it, expect } from 'vitest';
import { worldOptionsData, unavailableWorldOptions } from '../../../tests/world-options';
import {
  ABOVE_CLIENT_WARNING,
  BELOW_CLIENT_WARNING,
  DEFAULT_MAP_SIZE_Y,
  NO_HEIGHT_CHOICE,
  heightField,
  heightProblem,
  heightWarnings,
  shownHeightText,
  startingHeight,
  typeHeight,
} from './world-height';

const SMALL =
  /^The recommended world height for survival is 256 blocks, you've selected \d+\. You might not get the full survival experience at that height\.$/;
const LARGE =
  /^The recommended world height for survival is 256 blocks, you've selected \d+\. This will slow down certain parts of the game\. Also World generation is not well adapted to large heights yet\.$/;
const CREATIVE =
  /^The recommended world height for creative building is 128-1024 blocks, you've selected \d+\. This will slow down certain parts of the game\.$/;

/** Each warning as a name, so a row of ADR-5 decision 2's table reads as one. */
function kinds(height: number, playStyle: string | null): string[] {
  return heightWarnings(height, playStyle).map((warning) => {
    if (SMALL.test(warning)) return 'small';
    if (LARGE.test(warning)) return 'large';
    if (CREATIVE.test(warning)) return 'creative large';
    if (warning === BELOW_CLIENT_WARNING) return 'below 128';
    if (warning === ABOVE_CLIENT_WARNING) return 'above 2048';
    return `unknown: ${warning}`;
  });
}

describe('heightWarnings follows ADR-5 decision 2', () => {
  // Every code but creativebuilding takes the survival rules, a mod's and none included
  describe.each(['surviveandbuild', 'exploration', 'homosapiens', 'somemodstyle', null])(
    'under %s',
    (playStyle) => {
      it.each<[number, string[]]>([
        [32, ['small', 'below 128']],
        [96, ['small', 'below 128']],
        [128, ['small']],
        [224, ['small']],
        [256, []],
        [320, []],
        [384, []],
        [416, ['large']],
        [448, ['large']],
        [2048, ['large']],
        [2080, ['large', 'above 2048']],
        [16384, ['large', 'above 2048']],
      ])('%i warns %j', (height, expected) => {
        expect(kinds(height, playStyle)).toEqual(expected);
      });
    }
  );

  describe('under creativebuilding', () => {
    it.each<[number, string[]]>([
      [32, ['below 128']],
      [96, ['below 128']],
      [128, []],
      [256, []],
      [1024, []],
      [1056, ['creative large']],
      [2048, ['creative large']],
      [2080, ['creative large', 'above 2048']],
    ])('%i warns %j', (height, expected) => {
      expect(kinds(height, 'creativebuilding')).toEqual(expected);
    });
  });

  it("fills the game's {0} with the height", () => {
    expect(heightWarnings(448, 'surviveandbuild')[0]).toContain("you've selected 448.");
    expect(heightWarnings(1056, 'creativebuilding')[0]).toContain("you've selected 1056.");
  });
});

describe('heightProblem', () => {
  it.each(['32', '256', '448', '16384', ' 448 '])('takes %j', (text) => {
    expect(heightProblem(text)).toBeNull();
  });

  it.each<[string, string]>([
    ['', 'Enter a world height.'],
    ['  ', 'Enter a world height.'],
    ['abc', 'The world height must be a whole number of blocks.'],
    ['448.5', 'The world height must be a whole number of blocks.'],
    ['-32', 'The world height must be a whole number of blocks.'],
    ['0', 'The world height must be from 32 to 16384 blocks.'],
    ['16', 'The world height must be from 32 to 16384 blocks.'],
    ['16416', 'The world height must be from 32 to 16384 blocks.'],
    [
      '300',
      'The world height must be a multiple of 32; the game cannot make a world 300 blocks high.',
    ],
    [
      '1000',
      'The world height must be a multiple of 32; the game cannot make a world 1000 blocks high.',
    ],
  ])('refuses %j', (text, problem) => {
    expect(heightProblem(text)).toBe(problem);
  });
});

describe('startingHeight', () => {
  it("is the primary's height for a new world", () => {
    expect(startingHeight(worldOptionsData())).toBe(256);
  });

  it("is the asked world's own height over the primary's", () => {
    const data = worldOptionsData({
      world: { ...worldOptionsData().primary, worldId: 'tall', mapSizeY: 448 },
    });
    expect(startingHeight(data)).toBe(448);
  });

  it('is 256 when the config holds none (a primary that never started)', () => {
    const data = worldOptionsData({ primary: { ...worldOptionsData().primary, mapSizeY: null } });
    expect(startingHeight(data)).toBe(DEFAULT_MAP_SIZE_Y);
  });

  it('is read without the game installed', () => {
    expect(startingHeight(unavailableWorldOptions())).toBe(256);
  });

  it('shows a non-standard height as it is', () => {
    const data = worldOptionsData({ primary: { ...worldOptionsData().primary, mapSizeY: 300 } });
    expect(shownHeightText(data, NO_HEIGHT_CHOICE)).toBe('300');
  });
});

describe('heightField', () => {
  const data = worldOptionsData();

  it('sends nothing while untouched', () => {
    expect(heightField(data, NO_HEIGHT_CHOICE)).toBeUndefined();
  });

  it('sends a changed height', () => {
    expect(heightField(data, typeHeight('448'))).toBe(448);
    expect(heightField(data, { text: '448', recommendedBy: 'Terra Prety' })).toBe(448);
  });

  it('sends nothing for the start typed again, or a height with a problem', () => {
    expect(heightField(data, typeHeight('256'))).toBeUndefined();
    expect(heightField(data, typeHeight('300'))).toBeUndefined();
  });

  it('typing drops the recommendation that set it', () => {
    expect(typeHeight('480')).toEqual({ text: '480', recommendedBy: null });
  });
});
