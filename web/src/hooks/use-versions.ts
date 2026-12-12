/**
 * Hooks for version management using TanStack Query.
 *
 * Provides queries for fetching available VintageStory server versions.
 */

import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/api/client';
import { queryKeys } from '@/api/query-keys';
import type { ApiResponse, VersionListResponse, VersionChannel } from '@/api/types';

/** Options for the useVersions hook. */
export interface UseVersionsOptions {
  channel?: VersionChannel;
  enabled?: boolean;
}

/**
 * Hook to fetch available server versions.
 *
 * @param options - Query options including optional channel filter
 * @returns TanStack Query result with versions list
 */
export function useVersions(options: UseVersionsOptions = {}) {
  const { channel, enabled = true } = options;
  const params = channel ? `?channel=${channel}` : '';

  return useQuery({
    queryKey: queryKeys.versions.all(channel),
    queryFn: () => apiClient<ApiResponse<VersionListResponse>>(`/api/v1alpha1/versions${params}`),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}
