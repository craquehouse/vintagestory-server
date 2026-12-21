/**
 * RiftLauncher modpack import (Story 34.6, on Stories 34.2 and 34.3's API; Epic 34 ADR-3).
 *
 * The client sends the pack with every call (ADR-3 decision 1): the preview gets the file's
 * own bytes, as RiftLauncher reads them; the import gets `JSON.parse` of the file as `pack`,
 * with the preview's fingerprint, which ties the two calls together.
 */

import { apiClient } from './client';
import type {
  ApiResponse,
  ModpackImportRequest,
  ModpackImportResultData,
  ModpackPreviewData,
  ModpackPreviewTarget,
} from './types';

const MODPACK_PREFIX = '/api/v1alpha1/mods/modpack';

/**
 * The fields whose value is the modpack file's own JSON: its keys (`gameVersion`,
 * `lastLaunched`) reach the API as the file has them, never turned into snake_case.
 */
export const MODPACK_OPAQUE_KEYS = ['pack', 'modpack'] as const;

/** The largest modpack file RiftLauncher reads, and the API takes (Epic 34 ADR-1). */
export const MAX_MODPACK_BYTES = 8 * 1024 * 1024;

/**
 * Preview a modpack against the active world, or an empty one for a new world (any role).
 * Refusals: 422 `MODPACK_INVALID` (with `details.field`) and `MODPACK_TOO_LARGE`.
 */
export async function previewModpack(
  file: Blob,
  against: ModpackPreviewTarget
): Promise<ApiResponse<ModpackPreviewData>> {
  return apiClient<ApiResponse<ModpackPreviewData>>(
    `${MODPACK_PREFIX}/preview?against=${against}`,
    { method: 'POST', rawBody: file }
  );
}

/**
 * Import the chosen parts of a previewed modpack into the active world (Admin). An error
 * answer means nothing changed; 409 `MODS_CHANGED` when the list changed since the preview.
 */
export async function importModpack(
  request: ModpackImportRequest
): Promise<ApiResponse<ModpackImportResultData>> {
  return apiClient<ApiResponse<ModpackImportResultData>>(`${MODPACK_PREFIX}/import`, {
    method: 'POST',
    body: request,
    opaqueKeys: MODPACK_OPAQUE_KEYS,
  });
}
