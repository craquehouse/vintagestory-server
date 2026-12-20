/**
 * The rules of the "World generation" section (Story 32.5, Epic 32 ADR-5 decisions 1 and 2).
 *
 * The section starts from a world's config (ADR-1 decision 6): the world the answer was
 * asked for with `?world=` (the world being reset), else the primary (a new world starts
 * from the primary's config). Its play style, and each option as the game would make it,
 * its `WorldConfiguration` value over its play style's value over the option's default.
 * The form remembers only what the person chose: a play style, and the options they
 * changed. The request carries only those, and the API writes them as Story 32.2 says: a
 * chosen play style replaces the options the game lists with its own values (so the
 * world's other listed options go back to that play style's), then the changed options go
 * on top; without a play style the changed options go on top of the config's own. So a
 * form with no choice sends nothing, and the world's config stays as it is; an option set
 * back to the world's own value is no change and is not sent, since the config keeps it.
 */

import type {
  WorldOption,
  WorldOptionCategory,
  WorldOptionsData,
  WorldOptionValue,
  WorldOptionValues,
  WorldPlayStyle,
  WorldValues,
} from '@/api/types';

/** What the person chose in the section. */
export interface GenerationChoice {
  /** The play style chosen, or null: the config keeps its own */
  playStyle: string | null;
  /** The options changed, code to value; a value that matches the start is left out */
  changed: WorldOptionValues;
}

export const NO_CHOICE: GenerationChoice = { playStyle: null, changed: {} };

/**
 * What the person did in the section to change the play style and options: chose a play
 * style, used the play style's defaults, or changed one option. The section says it with
 * each change, so a dialog need not guess it from the choice (Story 33.3 fourth review).
 */
export type GenerationChange = 'play-style' | 'defaults' | 'option';

/** The fields of a create or reset request; empty when nothing was chosen. */
export interface GenerationFields {
  playStyle?: string;
  worldOptions?: WorldOptionValues;
}

/** Whether the form can show the option: a dropdown with values, or a bool. */
export function isShownOption(option: WorldOption): boolean {
  if (option.dataType === 'bool') return true;
  return option.dataType === 'dropdown' && (option.values?.length ?? 0) > 0;
}

/** The categories with the options the form can show, in the game's order; empty ones go. */
export function shownCategories(data: WorldOptionsData): WorldOptionCategory[] {
  return data.categories
    .map((category) => ({ ...category, options: category.options.filter(isShownOption) }))
    .filter((category) => category.options.length > 0);
}

/** Whether the section has anything to offer. */
export function hasWorldOptions(data: WorldOptionsData | undefined): data is WorldOptionsData {
  return (
    data !== undefined &&
    data.available &&
    data.playStyles.length > 0 &&
    shownCategories(data).length > 0
  );
}

/**
 * A config value as the option's form: a bool from `true` or `"true"` (the game reads
 * both), a dropdown's as a string (a number as its text). Undefined for anything else.
 */
export function optionValue(option: WorldOption, value: unknown): WorldOptionValue | undefined {
  if (option.dataType === 'bool') {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return undefined;
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

export function findPlayStyle(
  data: WorldOptionsData,
  code: string | null | undefined
): WorldPlayStyle | undefined {
  if (!code) return undefined;
  return data.playStyles.find((style) => style.code === code);
}

/** The config the section starts from: the world asked for, else the primary. */
export function startingWorld(data: WorldOptionsData): WorldValues {
  return data.world ?? data.primary;
}

/** The play style the section shows: the chosen one, else the world's (maybe unknown). */
export function shownPlayStyle(data: WorldOptionsData, choice: GenerationChoice): string | null {
  return choice.playStyle ?? startingWorld(data).playStyle;
}

/**
 * Each option's value before any change: the chosen play style's value or the default; with
 * no play style chosen, the starting world's `WorldConfiguration`, then its play style's,
 * then the default. An option with none of these is left out.
 */
export function startingValues(
  data: WorldOptionsData,
  playStyle: string | null
): WorldOptionValues {
  const chosen = findPlayStyle(data, playStyle);
  const world = startingWorld(data);
  const worldStyle = findPlayStyle(data, world.playStyle);
  const configured = world.worldConfiguration ?? {};
  const values: WorldOptionValues = {};
  for (const category of data.categories) {
    for (const option of category.options) {
      const layers: unknown[] =
        playStyle !== null
          ? [chosen?.worldConfig[option.code]]
          : [
              Object.hasOwn(configured, option.code) ? configured[option.code] : undefined,
              worldStyle?.worldConfig[option.code],
            ];
      layers.push(option.default);
      for (const layer of layers) {
        const value = optionValue(option, layer);
        if (value !== undefined) {
          values[option.code] = value;
          break;
        }
      }
    }
  }
  return values;
}

/** Every option's value as the section shows it: the changes over the starting values. */
export function shownValues(data: WorldOptionsData, choice: GenerationChoice): WorldOptionValues {
  return { ...startingValues(data, choice.playStyle), ...choice.changed };
}

/** Choose a play style: the options start again from its own values. */
export function choosePlayStyle(code: string): GenerationChoice {
  return { playStyle: code, changed: {} };
}

/**
 * "Use the play style's defaults": the shown play style is chosen and every change is
 * dropped, so each option takes the play style's value or the game's default. Null when the
 * shown play style is not one the game offers.
 */
export function styleDefaults(
  data: WorldOptionsData,
  choice: GenerationChoice
): GenerationChoice | null {
  const style = findPlayStyle(data, shownPlayStyle(data, choice));
  return style ? choosePlayStyle(style.code) : null;
}

/** Change one option; a value back at its start is no longer a change. */
export function changeOption(
  data: WorldOptionsData,
  choice: GenerationChoice,
  code: string,
  value: WorldOptionValue
): GenerationChoice {
  const changed = { ...choice.changed };
  if (startingValues(data, choice.playStyle)[code] === value) delete changed[code];
  else changed[code] = value;
  return { ...choice, changed };
}

/** The request fields: only what was chosen. */
export function generationFields(choice: GenerationChoice): GenerationFields {
  const fields: GenerationFields = {};
  if (choice.playStyle !== null) fields.playStyle = choice.playStyle;
  if (Object.keys(choice.changed).length > 0) fields.worldOptions = { ...choice.changed };
  return fields;
}

/** Whether anything was chosen. */
export function hasChoice(choice: GenerationChoice): boolean {
  return choice.playStyle !== null || Object.keys(choice.changed).length > 0;
}
