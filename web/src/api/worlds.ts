/**
 * Worlds API (Epic 31): the worlds, which is active and which is primary.
 *
 * Any role reads; every change takes an Admin key. Every answer, a change's too, is the
 * full list as `fetchWorlds` gives it.
 */

import { apiClient } from './client';
import type { ApiResponse, CreateWorldRequest, WorldCreatedData, WorldsData } from './types';

const API_PREFIX = '/api/v1alpha1/worlds';

function worldPath(id: string): string {
  return `${API_PREFIX}/${encodeURIComponent(id)}`;
}

/** Story 31.2: the worlds. */
export async function fetchWorlds(): Promise<ApiResponse<WorldsData>> {
  return apiClient<ApiResponse<WorldsData>>(API_PREFIX);
}

/** Story 31.3: start creating a world in the background (Admin); answers 202. */
export async function createWorld(
  body: CreateWorldRequest
): Promise<ApiResponse<WorldCreatedData>> {
  return apiClient<ApiResponse<WorldCreatedData>>(API_PREFIX, { method: 'POST', body });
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
