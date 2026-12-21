/**
 * Worlds API (Epic 31): the worlds, which is active and which is primary.
 *
 * Any role reads; every change takes an Admin key. Every answer, a change's too, is the
 * full list as `fetchWorlds` gives it.
 */

import { apiClient } from './client';
import { MODPACK_OPAQUE_KEYS } from './modpack';
import type {
  ApiResponse,
  CreateWorldRequest,
  ResetWorldRequest,
  WorldCreatedData,
  WorldOptionsData,
  WorldgenRecommendationsData,
  WorldResetData,
  WorldsData,
} from './types';

const API_PREFIX = '/api/v1alpha1/worlds';
const WORLD_OPTIONS_PATH = '/api/v1alpha1/world-options';
const WORLDGEN_RECOMMENDATIONS_PATH = '/api/v1alpha1/worldgen-recommendations';

/**
 * Maps keyed by the game's own names (option codes such as `worldClimate`, a mod's
 * `some_option`): the client passes them on as they are, both ways (Story 32.5).
 */
const GAME_KEYED = ['world_options', 'world_config', 'world_configuration'] as const;

function worldPath(id: string): string {
  return `${API_PREFIX}/${encodeURIComponent(id)}`;
}

/** Story 31.2: the worlds. */
export async function fetchWorlds(): Promise<ApiResponse<WorldsData>> {
  return apiClient<ApiResponse<WorldsData>>(API_PREFIX);
}

/**
 * Story 31.3: start creating a world in the background (Admin); answers 202. Story 34.6: a
 * world from a modpack carries the file's JSON as `modpack`, passed on as it is.
 */
export async function createWorld(
  body: CreateWorldRequest
): Promise<ApiResponse<WorldCreatedData>> {
  return apiClient<ApiResponse<WorldCreatedData>>(API_PREFIX, {
    method: 'POST',
    body,
    opaqueKeys: [...GAME_KEYED, ...MODPACK_OPAQUE_KEYS],
  });
}

/** Story 31.2: switch to a world (Admin); the game server must be stopped. */
export async function activateWorld(id: string): Promise<ApiResponse<WorldsData>> {
  return apiClient<ApiResponse<WorldsData>>(`${worldPath(id)}/activate`, { method: 'POST' });
}

/** Story 31.3: rename a world and/or make it primary (Admin). */
export async function updateWorld(
  id: string,
  change: { name?: string; primary?: true }
): Promise<ApiResponse<WorldsData>> {
  return apiClient<ApiResponse<WorldsData>>(worldPath(id), { method: 'PATCH', body: change });
}

/** Story 31.3: delete a world (Admin); its id goes again as `confirm`. */
export async function deleteWorld(id: string): Promise<ApiResponse<WorldsData>> {
  return apiClient<ApiResponse<WorldsData>>(`${worldPath(id)}?confirm=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/**
 * Story 32.5 (API: Story 32.1): the installed game's play styles and world options, and the
 * primary world's current values; with `worldId`, that world's own values too (`world`).
 * Any role; `available: false` when they are not known.
 */
export async function fetchWorldOptions(worldId?: string): Promise<ApiResponse<WorldOptionsData>> {
  const path =
    worldId === undefined
      ? WORLD_OPTIONS_PATH
      : `${WORLD_OPTIONS_PATH}?world=${encodeURIComponent(worldId)}`;
  return apiClient<ApiResponse<WorldOptionsData>>(path, { opaqueKeys: GAME_KEYED });
}

/**
 * Story 33.2: the world settings worldgen mods recommend, checked against the installed
 * game; with `worldId`, only that world's installed mods' and where they disagree
 * (`conflicts`). Any role; nothing is applied.
 */
export async function fetchWorldgenRecommendations(
  worldId?: string
): Promise<ApiResponse<WorldgenRecommendationsData>> {
  const path =
    worldId === undefined
      ? WORLDGEN_RECOMMENDATIONS_PATH
      : `${WORLDGEN_RECOMMENDATIONS_PATH}?world=${encodeURIComponent(worldId)}`;
  return apiClient<ApiResponse<WorldgenRecommendationsData>>(path, { opaqueKeys: GAME_KEYED });
}

/**
 * Story 32.5 (API: Story 32.3): reset a world (Admin): its save is taken away, so the game
 * makes a new one at its next start. Its id goes again as `confirm`; leave `seed` out to
 * keep the world's seed.
 */
export async function resetWorld(
  id: string,
  request: ResetWorldRequest
): Promise<ApiResponse<WorldResetData>> {
  return apiClient<ApiResponse<WorldResetData>>(`${worldPath(id)}/reset`, {
    method: 'POST',
    body: { confirm: id, ...request },
    opaqueKeys: GAME_KEYED,
  });
}
