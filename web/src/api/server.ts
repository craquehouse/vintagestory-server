/**
 * Server API functions for lifecycle management.
 *
 * These functions wrap the apiClient to provide typed access to
 * server management endpoints.
 */

import { apiClient } from './client';
import type { ApiResponse, ServerStatus, InstallStatus, ActionMessage, ServerBuild } from './types';

const API_PREFIX = '/api/v1alpha1/server';

/**
 * Fetch the current server status.
 *
 * Accessible to both Admin and Monitor roles.
 */
export async function fetchServerStatus(): Promise<ApiResponse<ServerStatus>> {
  return apiClient<ApiResponse<ServerStatus>>(`${API_PREFIX}/status`);
}

/**
 * Start the VintageStory server.
 *
 * Requires Admin role.
 */
export async function startServer(): Promise<ApiResponse<ActionMessage>> {
  return apiClient<ApiResponse<ActionMessage>>(`${API_PREFIX}/start`, {
    method: 'POST',
  });
}

/**
 * Stop the VintageStory server.
 *
 * Requires Admin role.
 */
export async function stopServer(): Promise<ApiResponse<ActionMessage>> {
  return apiClient<ApiResponse<ActionMessage>>(`${API_PREFIX}/stop`, {
    method: 'POST',
  });
}

/**
 * Restart the VintageStory server.
 *
 * Requires Admin role.
 */
export async function restartServer(): Promise<ApiResponse<ActionMessage>> {
  return apiClient<ApiResponse<ActionMessage>>(`${API_PREFIX}/restart`, {
    method: 'POST',
  });
}

export interface InstallServerOptions {
  /** The version to install (e.g., "1.21.3") */
  version: string;
  /** Force installation even if a server is already installed. */
  force?: boolean;
  /** Story 33.6: the build to install; the API installs Vintage Story when it is left out */
  build?: ServerBuild;
}

/**
 * Install a specific version of the VintageStory server.
 *
 * Requires Admin role.
 *
 * @param options - Installation options including version and optional force flag
 */
export async function installServer(
  options: InstallServerOptions | string
): Promise<ApiResponse<ActionMessage>> {
  // Support both old signature (string) and new signature (options object)
  const body =
    typeof options === 'string'
      ? { version: options }
      : {
          version: options.version,
          force: options.force ?? false,
          ...(options.build ? { build: options.build } : {}),
        };

  return apiClient<ApiResponse<ActionMessage>>(`${API_PREFIX}/install`, {
    method: 'POST',
    body,
  });
}

/**
 * Fetch the current installation status.
 *
 * Requires Admin role.
 */
export async function fetchInstallStatus(): Promise<ApiResponse<InstallStatus>> {
  return apiClient<ApiResponse<InstallStatus>>(`${API_PREFIX}/install/status`);
}

/**
 * Uninstall the VintageStory server.
 *
 * Removes server binaries while preserving configuration, mods, and world data.
 *
 * Requires Admin role.
 *
 * @returns ActionMessage with state: 'not_installed' on success
 * @throws 409 if server is running (code: SERVER_RUNNING)
 * @throws 404 if server is not installed (code: SERVER_NOT_INSTALLED)
 */
export async function uninstallServer(): Promise<ApiResponse<ActionMessage>> {
  return apiClient<ApiResponse<ActionMessage>>(`${API_PREFIX}`, {
    method: 'DELETE',
  });
}
