/**
 * Worldgen mods' recommended settings in the world dialogs (Story 33.3, Epic 33 ADR-5
 * decision 3; API: Story 33.2).
 *
 * A recommendation is shown in words ("Height 448, Landform scale 300%, Upheaval 0%"),
 * with the game's own labels when its options are known. Nothing is applied until the
 * Admin clicks Apply, which fills the height and, when the game's options are known, the
 * options; the fields stay editable. The API has already left out (and listed under
 * `ignored`) what the installed game would not take.
 */

import type {
  WorldgenRecommendation,
  WorldOption,
  WorldOptionValues,
  WorldOptionsData,
  WorldOptionValue,
  WorldgenRecommendationsData,
} from '@/api/types';
import {
  changeOption,
  hasWorldOptions,
  shownValues,
  type GenerationChoice,
} from './world-generation';
import type { HeightChoice } from './world-height';

/** The code the API gives the height in `ignored` and `conflicts`. */
export const HEIGHT_CODE = 'map_size_y';

function findOption(data: WorldOptionsData | undefined, code: string): WorldOption | undefined {
  for (const category of data?.categories ?? []) {
    const option = category.options.find((o) => o.code === code);
    if (option) return option;
  }
  return undefined;
}

/** A setting's name: "Height", the game's label for an option, else the option code. */
export function settingLabel(code: string, data: WorldOptionsData | undefined): string {
  if (code === HEIGHT_CODE) return 'Height';
  return findOption(data, code)?.label ?? code;
}

/** A setting's value in words: the game's label for a dropdown value when known. */
export function settingValueText(
  code: string,
  value: number | WorldOptionValue,
  data: WorldOptionsData | undefined
): string {
  if (code === HEIGHT_CODE) return String(value);
  const option = findOption(data, code);
  if (option?.dataType === 'bool' || typeof value === 'boolean') {
    return value === true || value === 'true' ? 'on' : 'off';
  }
  const label = option?.values?.find((v) => v.value === String(value))?.label;
  return label ?? String(value);
}

/** "Height 448, Landform scale 300%, Upheaval 0%"; empty when it recommends nothing usable. */
export function recommendationInWords(
  recommendation: WorldgenRecommendation,
  data: WorldOptionsData | undefined
): string {
  const parts: string[] = [];
  if (recommendation.mapSizeY !== null) parts.push(`Height ${recommendation.mapSizeY}`);
  for (const [code, value] of Object.entries(recommendation.worldOptions)) {
    parts.push(`${settingLabel(code, data)} ${settingValueText(code, value, data)}`);
  }
  return parts.join(', ');
}

/** Whether a recommendation has anything Apply could fill. */
export function canApplyRecommendation(
  recommendation: WorldgenRecommendation,
  data: WorldOptionsData | undefined
): boolean {
  if (recommendation.mapSizeY !== null) return true;
  return hasWorldOptions(data) && Object.keys(recommendation.worldOptions).length > 0;
}

/**
 * Whether a URL may be a link: http or https only. The API checks the same (Story 33.2);
 * this keeps a `javascript:` URL from ever becoming a link if that check is ever missed.
 */
export function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.host !== '';
  } catch {
    return false;
  }
}

/**
 * Apply a recommendation: its height (marked as set by the mod), and its options when the
 * game's options are known (each as a change, so the request sends it). The other fields
 * are left as they are.
 */
export function applyRecommendation(
  data: WorldOptionsData,
  generation: GenerationChoice,
  height: HeightChoice,
  recommendation: WorldgenRecommendation
): { generation: GenerationChoice; height: HeightChoice } {
  const nextHeight =
    recommendation.mapSizeY === null
      ? height
      : { text: String(recommendation.mapSizeY), recommendedBy: recommendation.name };
  let nextGeneration = generation;
  if (hasWorldOptions(data)) {
    for (const [code, value] of Object.entries(recommendation.worldOptions)) {
      if (findOption(data, code) === undefined) continue;
      nextGeneration = changeOption(data, nextGeneration, code, value);
    }
  }
  return { generation: nextGeneration, height: nextHeight };
}

/** The fields Apply fills: the play style and options, and the height. */
export interface AppliedFields {
  generation: GenerationChoice;
  height: HeightChoice;
}

/**
 * What the Apply clicks since the source world was chosen did: the fields as they were
 * before the first, and each option an Apply set, with the value it set (the last wins).
 */
export interface AppliedRecommendations {
  /** The source world whose mods' recommendations were applied */
  source: string;
  before: AppliedFields;
  options: WorldOptionValues;
}

/**
 * Remember an Apply: the fields before the first Apply for this source, and the options it
 * set (only those the game lists, as `applyRecommendation` sets only those).
 */
export function recordApply(
  data: WorldOptionsData,
  applied: AppliedRecommendations | null,
  current: AppliedFields,
  source: string,
  recommendation: WorldgenRecommendation
): AppliedRecommendations {
  const options: WorldOptionValues = { ...applied?.options };
  if (hasWorldOptions(data)) {
    for (const [code, value] of Object.entries(recommendation.worldOptions)) {
      if (findOption(data, code) !== undefined) options[code] = value;
    }
  }
  return { source, before: applied?.before ?? current, options };
}

/**
 * Undo what Apply set, when the source world it came from is left (Story 33.3 review): a
 * recommendation belongs to that world's mods. Only what the Admin has not edited since
 * goes back to what it was before the first Apply:
 *
 * - the height, while a recommendation still set it ("Recommended by" shows: typing over it
 *   drops that), goes back to the height before the first Apply;
 * - each option an Apply set, while it still shows the applied value and the play style is
 *   still the one it was applied under, goes back to its value before the first Apply. A
 *   play style chosen since has already replaced the applied options, so none is touched.
 *
 * Everything else the Admin chose stays.
 */
export function undoRecommendations(
  data: WorldOptionsData | undefined,
  current: AppliedFields,
  applied: AppliedRecommendations
): AppliedFields {
  const height = current.height.recommendedBy !== null ? applied.before.height : current.height;
  let generation = current.generation;
  if (hasWorldOptions(data) && generation.playStyle === applied.before.generation.playStyle) {
    const shown = shownValues(data, generation);
    const before = shownValues(data, applied.before.generation);
    for (const [code, value] of Object.entries(applied.options)) {
      const previous = before[code];
      if (shown[code] !== value || previous === undefined) continue;
      generation = changeOption(data, generation, code, previous);
    }
  }
  return { generation, height };
}

/** Said while the recommendations are read, in the dialogs. */
export const RECOMMENDATIONS_LOADING = 'Reading the recommended settings…';

/** Said when they could not be read, so a failure does not look like "none". */
export const RECOMMENDATIONS_FAILED = 'Could not read the recommended settings for this world.';

/** Said under the closed section when the operator's file is broken. */
export const OVERRIDE_ERROR_HINT =
  "The operator's recommendations file has a problem; open World generation for details.";

/** The recommendations query as the dialogs pass it on. */
export interface RecommendationsQuery {
  data: WorldgenRecommendationsData | undefined;
  isLoading: boolean;
  isError: boolean;
}

/**
 * The muted line under the closed World generation section, beside the mods it names: the
 * read failed, or the operator's file is broken (shown even when no mod recommends
 * anything); null otherwise. The open section shows the panel, which says the same.
 */
export function closedRecommendationsNote(query: RecommendationsQuery): string | null {
  if (query.data) return query.data.overrideError ? OVERRIDE_ERROR_HINT : null;
  return query.isError ? RECOMMENDATIONS_FAILED : null;
}
