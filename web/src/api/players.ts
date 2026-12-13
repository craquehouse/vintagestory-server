/**
 * Player access API (Epic 27): the game's whitelist, bans and the players who have joined.
 * Player records API (Epic 30): the recorded sessions and the private notes.
 *
 * Any role reads; changes take an Admin key and a running, ready game server. The notes
 * are for Admin keys only, for reading too, and work whether or not the game runs.
 */

import { apiClient } from './client';
import type {
  ApiResponse,
  BanEntry,
  KnownPlayersData,
  PlayerChangeData,
  PlayerHistoryData,
  PlayerListData,
  PlayerNoteData,
  PlayerNotesData,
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

/** Story 27.4: ban a player (Admin); without `days` the ban is permanent. */
export async function banPlayer(ban: {
  name: string;
  reason?: string;
  days?: number;
}): Promise<ApiResponse<PlayerChangeData<BanEntry>>> {
  return apiClient<ApiResponse<PlayerChangeData<BanEntry>>>(`${API_PREFIX}/bans`, {
    method: 'POST',
    body: ban,
  });
}

/** Story 27.4: unban a player (Admin). */
export async function unbanPlayer(name: string): Promise<ApiResponse<PlayerChangeData<BanEntry>>> {
  return apiClient<ApiResponse<PlayerChangeData<BanEntry>>>(
    `${API_PREFIX}/bans/${encodeURIComponent(name)}`,
    { method: 'DELETE' }
  );
}

/** Story 30.1: who played, when and for how long. */
export async function fetchPlayerHistory(): Promise<ApiResponse<PlayerHistoryData>> {
  return apiClient<ApiResponse<PlayerHistoryData>>(`${API_PREFIX}/history`);
}

/** Story 30.2: the private notes (Admin). */
export async function fetchPlayerNotes(): Promise<ApiResponse<PlayerNotesData>> {
  return apiClient<ApiResponse<PlayerNotesData>>(`${API_PREFIX}/notes`);
}

/** Story 30.2: save a player's note (Admin); a blank text removes it. */
export async function savePlayerNote(note: {
  uid: string;
  name: string;
  text: string;
}): Promise<ApiResponse<PlayerNoteData>> {
  return apiClient<ApiResponse<PlayerNoteData>>(`${API_PREFIX}/notes`, {
    method: 'PUT',
    body: note,
  });
}
