/**
 * Hooks for mod management using TanStack Query.
 *
 * Provides queries for fetching mod data and mutations for mod operations.
 * All mutations include optimistic updates and proper cache invalidation.
 */

import { useQuery, useQueries, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/api/query-keys';
import { ApiError } from '@/api/errors';
import { handleApiError } from '@/api/error-handler';
import {
  fetchMods,
  lookupMod,
  installMod,
  enableMod,
  disableMod,
  removeMod,
  fetchModUpdates,
  checkModUpdates,
  changeModVersion,
  applyAllModUpdates,
  fetchUnusedFiles,
  deleteUnusedFile,
  rescanMods,
  uploadMod,
  installModFromUrl,
} from '@/api/mods';
import type {
  ApiResponse,
  ModsListData,
  CompatibilityStatus,
  ModCompatibility,
  ModSide,
} from '@/api/types';

/**
 * Default polling interval for mods list (10 seconds).
 * Less frequent than server status since mods change less often.
 */
const MODS_POLL_INTERVAL = 10000;

/**
 * Hook to fetch and poll installed mods list.
 *
 * Polls every 10 seconds to keep data fresh.
 * Returns mods array and pending restart status.
 *
 * @example
 * function ModList() {
 *   const { data, isLoading, error } = useMods();
 *
 *   if (isLoading) return <div>Loading...</div>;
 *   if (error) return <div>Error: {error.message}</div>;
 *
 *   return (
 *     <ul>
 *       {data.data.mods.map(mod => (
 *         <li key={mod.slug}>{mod.name}</li>
 *       ))}
 *     </ul>
 *   );
 * }
 */
export function useMods() {
  return useQuery({
    queryKey: queryKeys.mods.all,
    queryFn: fetchMods,
    refetchInterval: MODS_POLL_INTERVAL,
    refetchIntervalInBackground: false,
  });
}

/**
 * Hook to install a mod.
 *
 * Invalidates mods list on success. Errors are not toasted globally; pass `onError`
 * to `mutate` to report them (Story 21.4).
 *
 * @example
 * function InstallButton({ slug }: { slug: string }) {
 *   const { mutate: install, isPending } = useInstallMod();
 *
 *   return (
 *     <button
 *       onClick={() =>
 *         install(
 *           { slug },
 *           { onError: (error) => toast.error('Installation failed', { description: error.message }) }
 *         )
 *       }
 *       disabled={isPending}
 *     >
 *       {isPending ? 'Installing...' : 'Install'}
 *     </button>
 *   );
 * }
 */
export function useInstallMod() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ slug, version }: { slug: string; version?: string }) =>
      installMod(slug, version),
    onSuccess: () => {
      // Refetch mods list to include the new mod
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.all });
    },
    // The caller reports errors; skip the global toast so they are not shown twice.
    onError: () => {},
  });
}

/** Shared by the enable and disable mutations, to know whether another one is running. */
const TOGGLE_MUTATION_KEY = ['mods', 'toggle'] as const;

/** One installed mod's enabled state changed in the cached list. */
function withEnabled(
  list: ApiResponse<ModsListData>,
  slug: string,
  enabled: boolean,
  pendingRestart: boolean
): ApiResponse<ModsListData> {
  return {
    ...list,
    data: {
      ...list.data,
      pendingRestart,
      mods: list.data.mods.map((mod) => (mod.slug === slug ? { ...mod, enabled } : mod)),
    },
  };
}

/**
 * Enable or disable a mod, with an optimistic update of its row.
 *
 * Several mods can be toggled at once: a failure puts back only its own row, and the list
 * is refetched when the last running toggle settles, so an answer from before the others
 * finished does not undo their rows.
 */
function useSetModEnabled(enabled: boolean) {
  const queryClient = useQueryClient();
  // The toggle that is settling still counts as running
  const isLastToggle = () => queryClient.isMutating({ mutationKey: TOGGLE_MUTATION_KEY }) === 1;

  return useMutation({
    mutationKey: TOGGLE_MUTATION_KEY,
    mutationFn: (slug: string) => (enabled ? enableMod(slug) : disableMod(slug)),
    onMutate: async (slug) => {
      // Cancel any outgoing refetches
      await queryClient.cancelQueries({ queryKey: queryKeys.mods.all });

      const list = queryClient.getQueryData<ApiResponse<ModsListData>>(queryKeys.mods.all);
      if (!list) return undefined;

      // Optimistically update to the new value
      queryClient.setQueryData<ApiResponse<ModsListData>>(
        queryKeys.mods.all,
        withEnabled(list, slug, enabled, true)
      );
      return {
        enabled: list.data.mods.find((mod) => mod.slug === slug)?.enabled ?? !enabled,
        pendingRestart: list.data.pendingRestart,
      };
    },
    onError: (error, slug, previous) => {
      const list = queryClient.getQueryData<ApiResponse<ModsListData>>(queryKeys.mods.all);
      if (previous && list) {
        queryClient.setQueryData<ApiResponse<ModsListData>>(
          queryKeys.mods.all,
          withEnabled(
            list,
            slug,
            previous.enabled,
            // Another running toggle may need the restart this one no longer does
            isLastToggle() ? previous.pendingRestart : list.data.pendingRestart
          )
        );
      }
      // This onError replaces the query client's default one, so report the error here
      handleApiError(error);
    },
    onSettled: () => {
      // Always refetch after error or success to ensure server state
      if (isLastToggle()) {
        queryClient.invalidateQueries({ queryKey: queryKeys.mods.all });
      }
    },
  });
}

/**
 * Hook to enable a mod.
 *
 * Includes optimistic updates and proper rollback on error.
 *
 * @example
 * function EnableToggle({ slug, enabled }: { slug: string; enabled: boolean }) {
 *   const { mutate: enable, isPending } = useEnableMod();
 *
 *   return (
 *     <button onClick={() => enable(slug)} disabled={isPending || enabled}>
 *       Enable
 *     </button>
 *   );
 * }
 */
export function useEnableMod() {
  return useSetModEnabled(true);
}

/**
 * Hook to disable a mod.
 *
 * Includes optimistic updates and proper rollback on error.
 */
export function useDisableMod() {
  return useSetModEnabled(false);
}

/**
 * Hook to remove a mod.
 *
 * Includes optimistic updates and proper rollback on error.
 */
export function useRemoveMod() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (slug: string) => removeMod(slug),
    onMutate: async (slug) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.mods.all });

      const previous = queryClient.getQueryData<ApiResponse<ModsListData>>(queryKeys.mods.all);

      if (previous) {
        queryClient.setQueryData<ApiResponse<ModsListData>>(queryKeys.mods.all, {
          ...previous,
          data: {
            ...previous.data,
            pendingRestart: true,
            mods: previous.data.mods.filter((mod) => mod.slug !== slug),
          },
        });
      }

      return { previous };
    },
    onError: (error, _slug, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKeys.mods.all, context.previous);
      }
      // This onError replaces the query client's default one, so report the error here
      handleApiError(error);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.all });
    },
  });
}

/**
 * Utility to get pending restart status from mods query.
 * Useful for components that need to know if a restart is required.
 */
export function useModsPendingRestart() {
  const { data } = useMods();
  return data?.data?.pendingRestart ?? false;
}

/**
 * Hook to fetch compatibility status for multiple installed mods.
 *
 * Uses parallel queries to fetch mod details for each installed mod, extracting
 * compatibility status. Results are cached with a 5-minute stale time.
 *
 * VSS-j3c: Fixes false "not verified" status on installed mods page.
 * Story 16.3: each lookup passes the installed version, so compatibility describes
 * the installed release rather than the newest one.
 *
 * @param mods - Installed mods (slug and installed version) to look up
 * @returns Map of slug -> CompatibilityStatus, slug -> full compatibility details
 *   (message, latest supported game version), plus loading state
 *
 * @example
 * function ModTable() {
 *   const { data: modsData } = useMods();
 *   const mods = modsData?.data?.mods ?? [];
 *
 *   const { compatibilityMap, isLoading } = useModsCompatibility(mods);
 *
 *   return mods.map(mod => (
 *     <CompatibilityBadge
 *       status={compatibilityMap.get(mod.slug) ?? 'not_verified'}
 *       loading={isLoading}
 *     />
 *   ));
 * }
 */
export function useModsCompatibility(mods: readonly { slug: string; version: string }[]) {
  const queries = useQueries({
    queries: mods.map(({ slug, version }) => ({
      queryKey: queryKeys.mods.lookup(slug, version),
      queryFn: () => lookupMod(slug, version),
      // Keep results fresh for 5 minutes
      staleTime: 5 * 60 * 1000,
      // Don't refetch on window focus
      refetchOnWindowFocus: false,
      // Allow individual failures without failing all queries
      retry: 1,
    })),
  });

  // Build maps of slug -> compatibility status/details and slug -> side
  const compatibilityMap = new Map<string, CompatibilityStatus>();
  const compatibilityDetails = new Map<string, ModCompatibility>();
  const sideMap = new Map<string, ModSide>();

  queries.forEach((query, index) => {
    const slug = mods[index].slug;
    const compatibility = query.data?.data?.compatibility;
    if (compatibility?.status) {
      compatibilityMap.set(slug, compatibility.status);
      compatibilityDetails.set(slug, compatibility);
    } else if (query.isError) {
      // Story 24.7 review: a settled failure (a mod the database does not know answers
      // 404) reads as not verified, as its badge shows, so it is no longer "loading"
      compatibilityMap.set(slug, 'not_verified');
    }
    if (query.data?.data?.side) {
      sideMap.set(slug, query.data.data.side);
    }
    // While loading there is no entry (the caller falls back and treats it as unknown)
  });

  // Consider loading if any query is still loading
  const isLoading = queries.some((q) => q.isLoading);

  // Consider all fetched if all queries have either data or error
  const isAllFetched = queries.every((q) => q.isFetched);

  return {
    compatibilityMap,
    compatibilityDetails,
    sideMap,
    isLoading,
    isAllFetched,
    queries, // Expose raw queries for advanced usage
  };
}

/**
 * Polling interval for mod update status (60 seconds).
 * The endpoint reads stored check data; it changes only after a check or version change.
 */
const MOD_UPDATES_POLL_INTERVAL = 60000;

/**
 * Hook to fetch update status for installed mods (Story 14.3).
 */
export function useModUpdates() {
  return useQuery({
    queryKey: queryKeys.mods.updateStatus,
    queryFn: fetchModUpdates,
    refetchInterval: MOD_UPDATES_POLL_INTERVAL,
    refetchIntervalInBackground: false,
  });
}

/**
 * Hook to run an update check against the mod database (Admin).
 *
 * Invalidates the update status when it settles.
 * Errors are not toasted globally; pass `onError` to `mutate` to report them.
 */
export function useCheckModUpdates() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => checkModUpdates(),
    // The caller reports errors; skip the global toast so they are not shown twice.
    onError: () => {},
    // A check changes only the stored update data.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.updateStatus });
    },
  });
}

/**
 * Hook to update, roll back or switch an installed mod's version (Admin).
 *
 * A risky change rejects with ApiError code MOD_CONFIRMATION_REQUIRED and
 * `details.reasons`; call again with `confirm: true` after the user agrees.
 * Errors are not toasted globally; useVersionChangeFlow reports them.
 */
export function useChangeModVersion() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      slug,
      version,
      confirm = false,
    }: {
      slug: string;
      version: string;
      confirm?: boolean;
    }) => changeModVersion(slug, version, confirm),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.all });
    },
    // The caller reports errors, so skip the global toast. A confirmation request
    // (409) changed nothing; after any other failure, refetch to show server state.
    onError: (error) => {
      if (!(error instanceof ApiError && error.code === 'MOD_CONFIRMATION_REQUIRED')) {
        queryClient.invalidateQueries({ queryKey: queryKeys.mods.all });
      }
    },
  });
}

/**
 * Hook to apply every compatible update (Admin, Story 14.4).
 *
 * Refetches all mod queries when it settles: some mods may have changed even if the
 * request failed. Errors are not toasted globally; pass `onError` to `mutate`.
 */
export function useApplyAllModUpdates() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => applyAllModUpdates(),
    onError: () => {},
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.all });
    },
  });
}

/**
 * Hook to list the files in the mods folder the manager does not use (Story 24.6).
 *
 * Admin only: pass `enabled: false` for other keys, which the API refuses.
 */
export function useUnusedFiles({ enabled }: { enabled: boolean }) {
  return useQuery({
    queryKey: queryKeys.mods.unusedFiles,
    queryFn: fetchUnusedFiles,
    enabled,
  });
}

/**
 * Hook to delete one unused file (Admin, Story 24.6).
 *
 * Refetches the mod queries when it settles. Errors are not toasted globally; pass
 * `onError` to `mutate`.
 */
export function useDeleteUnusedFile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (name: string) => deleteUnusedFile(name),
    onError: () => {},
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.all });
    },
  });
}

/**
 * Hook to rescan the mods folder (Admin, Story 24.6).
 *
 * Refetches every mod query (installed list, update status, unused files) when it
 * settles. Errors are not toasted globally; pass `onError` to `mutate`.
 */
export function useRescanMods() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => rescanMods(),
    onError: () => {},
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.all });
    },
  });
}

/**
 * Story 28.4: install a mod from a file or a link (Epic 28 ADR-6). The dialog reports
 * errors itself (an installed mod is offered a replace), so there is no global toast.
 */
export function useAddModFromFileOrLink() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (
      request: { file: File; replace?: boolean } | { url: string; replace?: boolean }
    ) =>
      'file' in request
        ? uploadMod(request.file, request.replace)
        : installModFromUrl(request.url, request.replace),
    onError: () => {},
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.all });
    },
  });
}
