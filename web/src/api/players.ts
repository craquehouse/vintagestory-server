/**
 * Player access API (Epic 27): the game's whitelist, bans and the players who have joined.
 *
 * Any role reads; changes take an Admin key and a running, ready game server.
 */

import { apiClient } from './client';
import type {
  ApiResponse,
  BanEntry,
  KnownPlayersData,
  PlayerChangeData,
  PlayerListData,
  WhitelistEntry,
} from './types';

const API_PREFIX = '/api/v1alpha1/players';

/** Story 27.5: the players who have joined, newest first. */
export async function fetchKnownPlayers(): Promise<ApiResponse<KnownPlayersData>> {
  return apiClient<ApiResponse<KnownPlayersData>>(API_PREFIX);
}

/** Story 27.2: the whitelist. */
export async function fetchWhitelist(): Promise<ApiResponse<PlayerListData<WhitelistEntry>>> {
  return apiClient<ApiResponse<PlayerListData<WhitelistEntry>>>(`${API_PREFIX}/whitelist`);
}

/** Story 27.2: whitelist a player (Admin). */
export async function addToWhitelist(
  name: string
): Promise<ApiResponse<PlayerChangeData<WhitelistEntry>>> {
  return apiClient<ApiResponse<PlayerChangeData<WhitelistEntry>>>(`${API_PREFIX}/whitelist`, {
    method: 'POST',
    body: { name },
  });
}

/** Story 27.2: remove a player from the whitelist (Admin). */
export async function removeFromWhitelist(
  name: string
): Promise<ApiResponse<PlayerChangeData<WhitelistEntry>>> {
  return apiClient<ApiResponse<PlayerChangeData<WhitelistEntry>>>(
    `${API_PREFIX}/whitelist/${encodeURIComponent(name)}`,
    { method: 'DELETE' }
  );
}

/** Story 27.4: the bans. */
export async function fetchBans(): Promise<ApiResponse<PlayerListData<BanEntry>>> {
  return apiClient<ApiResponse<PlayerListData<BanEntry>>>(`${API_PREFIX}/bans`);
}
