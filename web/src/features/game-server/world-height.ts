/**
 * The rules of the "World height" field (Story 33.3, Epic 33 ADR-5 decisions 1 and 2).
 *
 * The API takes a whole multiple of 32 from 32 to 16384 (ADR-1 decision 3, Story 33.0's
 * bounds). The field starts at the world's current height (`GET /world-options`): the
 * world being reset, or the primary for a new world; 256 when the config holds none (a
 * primary that never started). The height is sent only when it differs from that start,
 * as the other generation fields are sent only when changed; left out, the API keeps the
 * config's height, which is the same.
 *
 * The warnings follow the game's client (Story 33.0): it tells play styles apart by code
 * alone, `creativebuilding` against every other code, and warns below 256 or above 384
 * outside `creativebuilding`, above 1024 in it. The web adds a warning at each end of the
 * client's widest range (128 to 2048), since the API accepts heights the client never
 * offers. They are warnings only: the API accepts every height within its bounds.
 */

import type { WorldOptionsData } from '@/api/types';
import { startingWorld } from './world-generation';

export const MAP_SIZE_Y_MIN = 32;
export const MAP_SIZE_Y_MAX = 16384;
export const MAP_SIZE_Y_STEP = 32;
/** The game's default height, the start when the config names none. */
export const DEFAULT_MAP_SIZE_Y = 256;

/** The play style the client gives its creative height rules (Story 33.0). */
export const CREATIVE_PLAY_STYLE = 'creativebuilding';

/** The least and the most height the game's own client offers, for any play style. */
export const CLIENT_MIN_HEIGHT = 128;
export const CLIENT_MAX_HEIGHT = 2048;

/** What the person did with the height. */
export interface HeightChoice {
  /** The text in the field, typed or applied; null while untouched (the start shows) */
  text: string | null;
  /** The mod whose recommendation set the height; dropped when the field is edited */
  recommendedBy: string | null;
}

export const NO_HEIGHT_CHOICE: HeightChoice = { text: null, recommendedBy: null };

/** The height the field starts from: the asked world's, else the primary's, else 256. */
export function startingHeight(data: WorldOptionsData): number {
  return startingWorld(data).mapSizeY ?? DEFAULT_MAP_SIZE_Y;
}

/** The field's text: the person's, else the start. */
export function shownHeightText(data: WorldOptionsData, choice: HeightChoice): string {
  return choice.text ?? String(startingHeight(data));
}

/** The height a text holds, or null when it is not a whole number. */
export function parseHeight(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}

/** Why the API would refuse the height, in words; null when it is fine. */
export function heightProblem(text: string): string | null {
  if (text.trim() === '') return 'Enter a world height.';
  const height = parseHeight(text);
  if (height === null) return 'The world height must be a whole number of blocks.';
  if (height < MAP_SIZE_Y_MIN || height > MAP_SIZE_Y_MAX) {
    return `The world height must be from ${MAP_SIZE_Y_MIN} to ${MAP_SIZE_Y_MAX} blocks.`;
  }
  if (height % MAP_SIZE_Y_STEP !== 0) {
    return `The world height must be a multiple of ${MAP_SIZE_Y_STEP}; the game cannot make a world ${height} blocks high.`;
  }
  return null;
}

/**
 * The game's own texts (`assets/game/lang/en.json`, game 1.22.7), with `{0}` filled in.
 * The game ends each with "Continue?" in its confirmation; the web asks nothing, so the
 * question is left out.
 */
function survivalSmall(height: number): string {
  return `The recommended world height for survival is 256 blocks, you've selected ${height}. You might not get the full survival experience at that height.`;
}

function survivalLarge(height: number): string {
  return `The recommended world height for survival is 256 blocks, you've selected ${height}. This will slow down certain parts of the game. Also World generation is not well adapted to large heights yet.`;
}

function creativeLarge(height: number): string {
  return `The recommended world height for creative building is 128-1024 blocks, you've selected ${height}. This will slow down certain parts of the game.`;
}

/** The web's own warnings outside the client's range. */
export const BELOW_CLIENT_WARNING = `The game's own client offers no world height below ${CLIENT_MIN_HEIGHT}.`;
export const ABOVE_CLIENT_WARNING = `The game's own client offers no world height above ${CLIENT_MAX_HEIGHT}, and the game may take very long to start a world this high.`;

/**
 * The warnings for a height under a play style, as ADR-5 decision 2's table lists them:
 * the game's warning first, then the web's. `creativebuilding` takes the creative rules;
 * every other code, and none, the survival rules.
 */
export function heightWarnings(height: number, playStyle: string | null): string[] {
  const warnings: string[] = [];
  if (playStyle === CREATIVE_PLAY_STYLE) {
    if (height > 1024) warnings.push(creativeLarge(height));
  } else if (height < 256) {
    warnings.push(survivalSmall(height));
  } else if (height > 384) {
    warnings.push(survivalLarge(height));
  }
  if (height < CLIENT_MIN_HEIGHT) warnings.push(BELOW_CLIENT_WARNING);
  if (height > CLIENT_MAX_HEIGHT) warnings.push(ABOVE_CLIENT_WARNING);
  return warnings;
}

/**
 * The request's `mapSizeY`: the shown height when it is valid and differs from the start;
 * undefined otherwise (a problem blocks the submit before this is asked).
 */
export function heightField(data: WorldOptionsData, choice: HeightChoice): number | undefined {
  if (choice.text === null || heightProblem(choice.text) !== null) return undefined;
  const height = parseHeight(choice.text);
  return height === null || height === startingHeight(data) ? undefined : height;
}

/** The field edited by hand: a recommendation no longer set it. */
export function typeHeight(text: string): HeightChoice {
  return { text, recommendedBy: null };
}
