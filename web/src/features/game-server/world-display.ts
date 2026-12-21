/**
 * How the Worlds page and the header describe a world (Story 31.4, Epic 31 ADR-7).
 */

import type {
  ApiResponse,
  CreateWorldRequest,
  ResetWorldRequest,
  World,
  WorldsData,
} from '@/api/types';
import { generationFields, type GenerationChoice, type GenerationFields } from './world-generation';

/** The world with `id` in the list, or undefined (also while the list is not read). */
export function findWorld(
  data: ApiResponse<WorldsData> | null | undefined,
  id: string | null | undefined
): World | undefined {
  if (!id) return undefined;
  return data?.data?.worlds?.find((w) => w.id === id);
}

/**
 * The server name without the " - <world name>" a new world's `ServerName` gets (Epic 31
 * ADR-4 decision 5), for the header, where the world badge beside it already names the
 * world (maintainer feedback on 31.4). Unchanged when it does not end so, as after a
 * rename, or when nothing would be left.
 */
export function serverNameWithoutWorld(serverName: string, worldName: string | undefined): string {
  if (!worldName) return serverName;
  const suffix = ` - ${worldName}`;
  if (!serverName.endsWith(suffix)) return serverName;
  const base = serverName.slice(0, -suffix.length);
  return base.trim() ? base : serverName;
}

/**
 * Where a world came from: "Blank", "Mods from Main", "Copy of Main", "Existing world",
 * "From modpack Friends" (Story 34.4).
 */
export function worldSourceText(world: World, worlds: World[]): string {
  const { startFrom, worldId, name } = world.source;
  // A source that was deleted since is named by its id
  const sourceName = worlds.find((w) => w.id === worldId)?.name ?? worldId ?? 'another world';
  switch (startFrom) {
    case 'existing':
      return 'Existing world';
    case 'blank':
      return 'Blank';
    case 'mods':
      return `Mods from ${sourceName}`;
    case 'copy':
      return `Copy of ${sourceName}`;
    case 'modpack':
      return name ? `From modpack ${name}` : 'From a modpack';
  }
}

const WORLD_ERRORS: Record<string, string> = {
  copy_failed: 'Copying failed. Nothing was left behind; delete this entry and try again.',
  no_space: 'The disk filled up while copying. Free some space, delete this entry and try again.',
  source_changed:
    "The source world's mods changed during the copy. Delete this entry and try again.",
  paths_shared: "Its serverconfig.json would have pointed into another world's folder.",
  interrupted: 'The manager stopped while the world was being created.',
  // Story 34.4: a world from a modpack; its message names the mod or the file
  mod_download_failed: 'A mod could not be downloaded. Nothing was left behind.',
  mod_install_failed: 'A mod could not be installed. Nothing was left behind.',
  mod_settings_failed: 'A mod settings file could not be written. Nothing was left behind.',
};

/**
 * Why a world failed, from its `error` code, followed by its `errorMessage` when the API
 * gives one (Story 34.4: the mod a world from a modpack could not download or install).
 */
export function worldErrorText(code: string | null, message?: string | null): string {
  const text =
    code !== null && Object.hasOwn(WORLD_ERRORS, code)
      ? WORLD_ERRORS[code]
      : `Failed (${code ?? 'unknown'}).`;
  return message ? `${text} ${message}` : text;
}

/** A world name's limit, as the API's (Story 31.2). */
export const WORLD_NAME_MAX = 64;

/** What the New world dialog holds. Empty strings are unset. */
export interface NewWorldForm {
  name: string;
  startFrom: 'blank' | 'mods' | 'copy' | 'modpack';
  /** The source world's id (mods, copy) */
  source: string;
  seed: string;
  copyModConfig: boolean;
  /** The world to copy the whitelist, bans and roles from, or '' for none */
  copyPlayersFrom: string;
  /** Story 32.5: the play style and options chosen (blank, mods); none when not shown */
  generation?: GenerationFields;
  /** Story 33.3: the height, only when changed (blank, mods, modpack) */
  mapSizeY?: number;
  /** Story 34.6: the picked file's JSON and the chosen mods and settings (modpack) */
  modpack?: Pick<CreateWorldRequest, 'mods' | 'settings'> & { pack: Record<string, unknown> };
}

/**
 * The create request for the dialog's form: only the chosen kind's fields, since the API
 * refuses a field of another kind (with FastAPI's own 422, which has no message for
 * people). Seed, players, play style, options and height only when set; the name and the seed
 * trimmed. Story 34.6: a modpack world sends the pack and its choices, never players.
 */
export function createRequestFrom(form: NewWorldForm): CreateWorldRequest {
  const request: CreateWorldRequest = { name: form.name.trim(), startFrom: form.startFrom };
  if (form.startFrom === 'mods' || form.startFrom === 'copy') request.source = form.source;
  if (form.startFrom === 'copy') return request;
  const seed = form.seed.trim();
  if (seed) request.seed = seed;
  if (form.startFrom === 'mods') request.copyModConfig = form.copyModConfig;
  // Story 34.4: a world from a modpack takes no players from another world
  if (form.copyPlayersFrom && form.startFrom !== 'modpack') {
    request.copyPlayersFrom = form.copyPlayersFrom;
  }
  if (form.startFrom === 'modpack' && form.modpack) {
    request.modpack = form.modpack.pack;
    request.mods = form.modpack.mods ?? [];
    request.settings = form.modpack.settings ?? [];
  }
  if (form.generation?.playStyle) request.playStyle = form.generation.playStyle;
  if (form.generation?.worldOptions) request.worldOptions = form.generation.worldOptions;
  if (form.mapSizeY !== undefined) request.mapSizeY = form.mapSizeY;
  return request;
}

/** Story 32.5: the Reset dialog's seed: keep it, a new random one, or the one typed. */
export type SeedChoice = 'keep' | 'random' | 'typed';

/**
 * The reset request for the Reset dialog's form: the seed left out to keep it, null for a
 * random one, the typed one trimmed; the play style and options only when chosen, and none
 * when the section was not shown (`generation` null); the height (Story 33.3) only when
 * changed.
 */
export function resetRequestFrom(form: {
  seedChoice: SeedChoice;
  seed: string;
  keepOldSave: boolean;
  generation: GenerationChoice | null;
  mapSizeY?: number;
}): ResetWorldRequest {
  const request: ResetWorldRequest = {
    keepOldSave: form.keepOldSave,
    ...(form.generation ? generationFields(form.generation) : {}),
  };
  if (form.mapSizeY !== undefined) request.mapSizeY = form.mapSizeY;
  if (form.seedChoice === 'random') request.seed = null;
  if (form.seedChoice === 'typed') request.seed = form.seed.trim();
  return request;
}

/** Why a name cannot be used, or null; `except` is the world being renamed. */
export function worldNameProblem(name: string, worlds: World[], except?: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return 'Enter a name.';
  if (trimmed.length > WORLD_NAME_MAX) return `At most ${WORLD_NAME_MAX} characters.`;
  const lower = trimmed.toLowerCase();
  if (worlds.some((w) => w.id !== except && w.name.toLowerCase() === lower)) {
    return 'Another world has this name.';
  }
  return null;
}
