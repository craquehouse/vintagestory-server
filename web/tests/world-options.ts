/**
 * World options for tests (Story 32.5): a small catalogue in the shape of the game's, as the
 * client gives it (camelCase, for seeding the cache) and as the API sends it (snake_case,
 * for fetch stubs). Option codes stay as the game writes them in both.
 */

import type { WorldOptionsData, WorldValues } from '@/api/types';

/**
 * Two play styles and three options in two categories. The primary runs `surviveandbuild`
 * and its config sets `daysPerMonth` to "12"; `surviveandbuild` sets `temporalStorms` to
 * "sometimes", `exploration` sets it to "off" and turns `allowFallingBlocks` off.
 */
export function worldOptionsData(overrides: Partial<WorldOptionsData> = {}): WorldOptionsData {
  return {
    available: true,
    reason: null,
    gameVersion: '1.22.7',
    playStyles: [
      {
        code: 'surviveandbuild',
        label: 'Standard',
        description: 'The default experience',
        langCode: 'preset-surviveandbuild',
        worldType: 'standard',
        playListCode: null,
        mods: [],
        listOrder: 1,
        worldConfig: { temporalStorms: 'sometimes' },
      },
      {
        code: 'exploration',
        label: 'Exploration',
        description: null,
        langCode: 'preset-exploration',
        worldType: 'standard',
        playListCode: null,
        mods: [],
        listOrder: 2,
        worldConfig: { temporalStorms: 'off', allowFallingBlocks: false },
      },
    ],
    categories: [
      {
        code: 'worldgen',
        label: 'World generation',
        options: [
          {
            code: 'daysPerMonth',
            label: 'Days per month',
            description: 'How long a month lasts',
            category: 'worldgen',
            dataType: 'dropdown',
            default: '9',
            values: [
              { value: '3', label: '3 days' },
              { value: '9', label: '9 days' },
              { value: '12', label: '12 days' },
            ],
            onlyDuringWorldCreate: false,
          },
          {
            code: 'allowFallingBlocks',
            label: 'Gravity',
            description: null,
            category: 'worldgen',
            dataType: 'bool',
            default: 'true',
            values: null,
            onlyDuringWorldCreate: false,
          },
        ],
      },
      {
        code: 'temporalstability',
        label: 'Temporal stability',
        options: [
          {
            code: 'temporalStorms',
            label: 'Temporal storms',
            description: null,
            category: 'temporalstability',
            dataType: 'dropdown',
            default: 'sometimes',
            values: [
              { value: 'off', label: 'Off' },
              { value: 'sometimes', label: 'Every few days' },
            ],
            onlyDuringWorldCreate: false,
          },
        ],
      },
    ],
    primary: {
      worldId: 'main',
      playStyle: 'surviveandbuild',
      playStyleLangCode: 'preset-surviveandbuild',
      worldType: 'standard',
      worldConfiguration: { daysPerMonth: '12' },
      mapSizeY: 256,
    },
    world: null,
    ...overrides,
  };
}

/** The answer when no game is installed. */
export function unavailableWorldOptions(): WorldOptionsData {
  return worldOptionsData({
    available: false,
    reason: 'The game is not installed',
    gameVersion: null,
    playStyles: [],
    categories: [],
  });
}

/** The same catalogue as the API sends it, in snake_case with the game's keys kept. */
export function rawWorldOptions(data: WorldOptionsData) {
  return {
    available: data.available,
    reason: data.reason,
    game_version: data.gameVersion,
    play_styles: data.playStyles.map((style) => ({
      code: style.code,
      label: style.label,
      description: style.description,
      lang_code: style.langCode,
      world_type: style.worldType,
      play_list_code: style.playListCode,
      mods: style.mods,
      list_order: style.listOrder,
      world_config: style.worldConfig,
    })),
    categories: data.categories.map((category) => ({
      code: category.code,
      label: category.label,
      options: category.options.map((option) => ({
        code: option.code,
        label: option.label,
        description: option.description,
        category: option.category,
        data_type: option.dataType,
        default: option.default,
        values: option.values,
        only_during_world_create: option.onlyDuringWorldCreate,
      })),
    })),
    primary: rawWorldValues(data.primary),
    world: data.world ? rawWorldValues(data.world) : null,
  };
}

function rawWorldValues(values: WorldValues) {
  return {
    world_id: values.worldId,
    play_style: values.playStyle,
    play_style_lang_code: values.playStyleLangCode,
    world_type: values.worldType,
    world_configuration: values.worldConfiguration,
    map_size_y: values.mapSizeY,
  };
}
