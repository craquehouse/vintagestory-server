/**
 * Hooks for version management using TanStack Query.
 *
 * Provides queries for fetching available VintageStory server versions, and Stratum's
 * releases (Story 33.6).
 */

import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/api/client';
import { queryKeys } from '@/api/query-keys';
import type {
  ApiResponse,
  StratumVersionListResponse,
  VersionListResponse,
  VersionChannel,
} from '@/api/types';

/** Options for the useVersions hook. */
export interface UseVersionsOptions {
  channel?: VersionChannel;
  enabled?: boolean;
}

/** How long a version list is fresh: it changes a few times a month. */
const VERSIONS_STALE_TIME = 5 * 60 * 1000;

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
    staleTime: VERSIONS_STALE_TIME,
  });
}

/**
 * Hook to fetch Stratum's releases (`GET /versions?build=stratum`, Story 33.5), newest
 * first. The API serves them from its cache of GitHub's list; a prerelease is on the
 * unstable channel.
 */
export function useStratumVersions(options: UseVersionsOptions = {}) {
  const { channel, enabled = true } = options;
  const params = channel ? `&channel=${channel}` : '';

  return useQuery({
    queryKey: queryKeys.versions.stratum(channel),
    queryFn: () =>
      apiClient<ApiResponse<StratumVersionListResponse>>(
        `/api/v1alpha1/versions?build=stratum${params}`
      ),
    enabled,
    staleTime: VERSIONS_STALE_TIME,
  });
}
