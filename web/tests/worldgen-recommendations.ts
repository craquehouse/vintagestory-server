/**
 * Worldgen recommendations for tests (Story 33.3): as the client gives them (camelCase, for
 * seeding the cache and pure functions) and as the API sends them (snake_case, for fetch
 * stubs). Option codes stay as the game writes them in both.
 */

import type {
  RecommendationConflict,
  WorldgenRecommendation,
  WorldgenRecommendationsData,
} from '@/api/types';

/**
 * Terra Prety as a world with it installed gets it from an API with no game installed:
 * the height stands and its options are listed as ignored (Story 33.2).
 */
export function terraPrety(
  overrides: Partial<WorldgenRecommendation> = {}
): WorldgenRecommendation {
  return {
    modid: 'terraprety',
    name: 'Terra Prety',
    sourceUrl: 'https://mods.vintagestory.at/terraprety',
    checkedVersion: '7.11.2-pre.1',
    mapSizeY: 448,
    worldOptions: {},
    note: 'The game warns that this height is not optimized; the mod says to ignore it.',
    origin: 'shipped',
    installedVersion: '7.11.2-pre.1',
    enabled: true,
    ignored: [
      { code: 'landformScale', reason: 'The game is not installed, so no option can be set' },
      { code: 'upheavelCommonness', reason: 'The game is not installed, so no option can be set' },
    ],
    ...overrides,
  };
}

/**
 * A mod recommending options the test catalogue (`tests/world-options.ts`) offers:
 * 384 high, 3 days per month and no temporal storms.
 */
export function stormlessMod(
  overrides: Partial<WorldgenRecommendation> = {}
): WorldgenRecommendation {
  return {
    modid: 'stormless',
    name: 'Stormless',
    sourceUrl: 'https://example.com/stormless',
    checkedVersion: '1.0.0',
    mapSizeY: 384,
    worldOptions: { daysPerMonth: '3', temporalStorms: 'off' },
    note: null,
    origin: 'operator',
    installedVersion: '1.0.0',
    enabled: true,
    ignored: [],
    ...overrides,
  };
}

export function recommendationsData(
  recommendations: WorldgenRecommendation[],
  overrides: Partial<WorldgenRecommendationsData> = {}
): WorldgenRecommendationsData {
  return {
    world: 'source',
    gameVersion: null,
    recommendations,
    conflicts: [],
    overrideError: null,
    ...overrides,
  };
}

/** The height conflict between Terra Prety (448) and Stormless (384). */
export function heightConflict(): RecommendationConflict {
  return {
    code: 'map_size_y',
    values: [
      { modid: 'terraprety', name: 'Terra Prety', value: 448 },
      { modid: 'stormless', name: 'Stormless', value: 384 },
    ],
  };
}

/** The same answer as the API sends it, in snake_case with the game's keys kept. */
export function rawRecommendations(data: WorldgenRecommendationsData) {
  return {
    world: data.world,
    game_version: data.gameVersion,
    override_error: data.overrideError,
    recommendations: data.recommendations.map((rec) => ({
      modid: rec.modid,
      name: rec.name,
      source_url: rec.sourceUrl,
      checked_version: rec.checkedVersion,
      map_size_y: rec.mapSizeY,
      world_options: rec.worldOptions,
      note: rec.note,
      origin: rec.origin,
      installed_version: rec.installedVersion,
      enabled: rec.enabled,
      ignored: rec.ignored,
    })),
    conflicts: data.conflicts,
  };
}
