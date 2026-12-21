/**
 * Hooks for mod management using TanStack Query.
 *
 * Provides queries for fetching mod data and mutations for mod operations.
 * All mutations include optimistic updates and proper cache invalidation.
 */

import { useMemo } from 'react';
import {
  useQuery,
  useQueries,
  useMutation,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { pollUnlessDenied } from '@/api/polling';
import { queryKeys } from '@/api/query-keys';
import { ApiError, isClientError } from '@/api/errors';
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
  compareMods,
  copyModsFrom,
  downloadModpack,
  fetchModpackExportPreview,
} from '@/api/mods';
import type {
  ApiResponse,
  ModsListData,
  CompatibilityStatus,
  ModCompatibility,
  ModLookupData,
  ModSide,
  ModCopyRequest,
  ModpackExportRequest,
  ModpackVariant,
} from '@/api/types';
import { saveFile } from '@/lib/save-file';

/**
 * Default polling interval for mods list (10 seconds).
 * Less frequent than server status since mods change less often.
 */
const MODS_POLL_INTERVAL = 10000;

/**
 * Refetch what a change to the installed mods affects: the list, the update status and the
 * unused files.
 *
 * The other queries under `['mods']` (browse, tags, game versions and one lookup per
 * installed mod) come from the mod database and do not change with the installed mods, so a
 * prefix invalidation would only repeat a lookup for every mod. A new game version does
 * change them; see `useRefreshModDataOnGameVersionChange`.
 */
export function invalidateInstalledMods(queryClient: QueryClient): void {
  queryClient.invalidateQueries({ queryKey: queryKeys.mods.all, exact: true });
  queryClient.invalidateQueries({ queryKey: queryKeys.mods.updateStatus });
  queryClient.invalidateQueries({ queryKey: queryKeys.mods.unusedFiles });
}

/** Keys as short as a detail key (`['mods', slug]`) that are not a mod's details. */
const NON_DETAIL_KEYS: ReadonlySet<unknown> = new Set([
  queryKeys.mods.gameVersions[1],
  queryKeys.mods.tags[1],
  queryKeys.mods.updateStatus[1],
  queryKeys.mods.unusedFiles[1],
]);

/**
 * Refetch the open mod detail page, if any, and mark the cached ones stale.
 *
 * For changes to which mods are installed: an entry can hold several mod IDs, and the API
 * judges the compatibility of the installed one (Epic 16 ADR-2).
 */
export function invalidateModDetails(queryClient: QueryClient): void {
  queryClient.invalidateQueries({
    queryKey: queryKeys.mods.all,
    predicate: ({ queryKey }) => queryKey.length === 2 && !NON_DETAIL_KEYS.has(queryKey[1]),
  });
}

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
    refetchInterval: pollUnlessDenied(MODS_POLL_INTERVAL),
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
      invalidateInstalledMods(queryClient);
      invalidateModDetails(queryClient);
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
  enabled: boolean
): ApiResponse<ModsListData> {
  return {
    ...list,
    data: {
      ...list.data,
      mods: list.data.mods.map((mod) => (mod.slug === slug ? { ...mod, enabled } : mod)),
    },
  };
}

/**
 * Story 32.6 (VSS-hnt1, Epic 32 ADR-5 decision 4): the restart notice comes from the API's
 * answer, never from a guess. A change's `pendingRestart` says whether that change needs a
 * restart (only while the game runs), so a true answer shows the notice at once and a false
 * one leaves the cached value: an earlier change may still need the restart. The refetch
 * after it has the last word.
 */
function notePendingRestart(queryClient: QueryClient, pendingRestart: boolean): void {
  if (!pendingRestart) return;
  queryClient.setQueryData<ApiResponse<ModsListData>>(queryKeys.mods.all, (list) =>
    list ? { ...list, data: { ...list.data, pendingRestart: true } } : list
  );
}

/**
 * Enable or disable a mod, with an optimistic update of its row.
 *
 * Several mods can be toggled at once: a failure puts back only its own row, and the list
 * is refetched when the last running toggle settles, so an answer from before the others
 * finished does not undo their rows. The restart notice is not guessed: it follows the
 * answer (Story 32.6).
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
      await queryClient.cancelQueries({ queryKey: queryKeys.mods.all, exact: true });

      const list = queryClient.getQueryData<ApiResponse<ModsListData>>(queryKeys.mods.all);
      if (!list) return undefined;

      // Optimistically update the row; the restart notice waits for the answer
      queryClient.setQueryData<ApiResponse<ModsListData>>(
        queryKeys.mods.all,
        withEnabled(list, slug, enabled)
      );
      return {
        enabled: list.data.mods.find((mod) => mod.slug === slug)?.enabled ?? !enabled,
      };
    },
    onSuccess: (response) => {
      notePendingRestart(queryClient, response.data.pendingRestart);
    },
    onError: (error, slug, previous) => {
      const list = queryClient.getQueryData<ApiResponse<ModsListData>>(queryKeys.mods.all);
      if (previous && list) {
        queryClient.setQueryData<ApiResponse<ModsListData>>(
          queryKeys.mods.all,
          withEnabled(list, slug, previous.enabled)
        );
      }
      // This onError replaces the query client's default one, so report the error here
      handleApiError(error);
    },
    onSettled: () => {
      // Always refetch after error or success to ensure server state
      if (isLastToggle()) {
        invalidateInstalledMods(queryClient);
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
 * Removes the row at once and puts it back on error. The restart notice follows the
 * answer (Story 32.6).
 */
export function useRemoveMod() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (slug: string) => removeMod(slug),
    onMutate: async (slug) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.mods.all, exact: true });

      const previous = queryClient.getQueryData<ApiResponse<ModsListData>>(queryKeys.mods.all);

      if (previous) {
        queryClient.setQueryData<ApiResponse<ModsListData>>(queryKeys.mods.all, {
          ...previous,
          data: {
            ...previous.data,
            mods: previous.data.mods.filter((mod) => mod.slug !== slug),
          },
        });
      }

      return { previous };
    },
    onSuccess: (response) => {
      notePendingRestart(queryClient, response.data.pendingRestart);
    },
    onError: (error, _slug, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKeys.mods.all, context.previous);
      }
      // This onError replaces the query client's default one, so report the error here
      handleApiError(error);
    },
    onSettled: () => {
      invalidateInstalledMods(queryClient);
      invalidateModDetails(queryClient);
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
 * What `useModsCompatibility` needs from its lookups, as plain data: TanStack Query then
 * keeps `lookups` the same object until an answer really changes. Module level, since an
 * inline `combine` runs on every render.
 */
function combineLookups(results: UseQueryResult<ApiResponse<ModLookupData>>[]) {
  return {
    lookups: results.map(({ data, isError }) => ({
      compatibility: data?.data?.compatibility,
      side: data?.data?.side,
      isError,
    })),
    // Loading while any query is; fetched once every query has data or an error
    isLoading: results.some((result) => result.isLoading),
    isAllFetched: results.every((result) => result.isFetched),
  };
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
  const { lookups, isLoading, isAllFetched } = useQueries({
    queries: mods.map(({ slug, version }) => ({
      queryKey: queryKeys.mods.lookup(slug, version),
      queryFn: () => lookupMod(slug, version),
      // Keep results fresh for 5 minutes
      staleTime: 5 * 60 * 1000,
      // Don't refetch on window focus
      refetchOnWindowFocus: false,
      // Allow individual failures without failing all queries. One retry, and none for a
      // 4xx: a mod the database does not know answers 404 every time
      retry: (failureCount: number, error: Error) => failureCount < 1 && !isClientError(error),
    })),
    combine: combineLookups,
  });

  // Maps of slug -> compatibility status/details and slug -> side, rebuilt only when the
  // mods or an answer changed
  const maps = useMemo(() => {
    const compatibilityMap = new Map<string, CompatibilityStatus>();
    const compatibilityDetails = new Map<string, ModCompatibility>();
    const sideMap = new Map<string, ModSide>();

    mods.forEach(({ slug }, index) => {
      const { compatibility, side, isError } = lookups[index];
      if (compatibility?.status) {
        compatibilityMap.set(slug, compatibility.status);
        compatibilityDetails.set(slug, compatibility);
      } else if (isError) {
        // Story 24.7 review: a settled failure (a mod the database does not know answers
        // 404) reads as not verified, as its badge shows, so it is no longer "loading"
        compatibilityMap.set(slug, 'not_verified');
      }
      if (side) {
        sideMap.set(slug, side);
      }
      // While loading there is no entry (the caller falls back and treats it as unknown)
    });

    return { compatibilityMap, compatibilityDetails, sideMap };
  }, [mods, lookups]);

  return { ...maps, isLoading, isAllFetched };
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
    refetchInterval: pollUnlessDenied(MOD_UPDATES_POLL_INTERVAL),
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
      invalidateInstalledMods(queryClient);
    },
    // The caller reports errors, so skip the global toast. A confirmation request
    // (409) changed nothing; after any other failure, refetch to show server state.
    onError: (error) => {
      if (!(error instanceof ApiError && error.code === 'MOD_CONFIRMATION_REQUIRED')) {
        invalidateInstalledMods(queryClient);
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
      invalidateInstalledMods(queryClient);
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
      invalidateInstalledMods(queryClient);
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
      invalidateInstalledMods(queryClient);
      invalidateModDetails(queryClient);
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
      invalidateInstalledMods(queryClient);
      invalidateModDetails(queryClient);
    },
  });
}

/**
 * Story 32.6: the active world's mods compared with another world's (Epic 32 ADR-4
 * decision 2; any role). Read when a world is chosen and on demand, never polled: a copy
 * sends this answer's fingerprint, so the answer shown is the one a copy is checked against.
 */
export function useModComparison(from: string | null) {
  return useQuery({
    queryKey: queryKeys.mods.compare(from ?? ''),
    queryFn: () => compareMods(from ?? ''),
    enabled: from !== null,
    staleTime: 0,
    // Never refetched behind the user's back: a new answer checks every difference again
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // A refusal (another world busy, unreadable) answers the same until something changes
    retry: (failureCount: number, error: Error) => failureCount < 1 && !isClientError(error),
  });
}

/**
 * Story 32.6: copy the chosen differences from another world onto the active world (Admin,
 * Epic 32 ADR-4 decision 3). Refetches the installed mods, the details and the comparison
 * when it settles: a copy that stopped part way changed some mods.
 */
/** The copy's mutation key, so the dialog knows whether a copy is running. */
export const COPY_MODS_MUTATION_KEY = ['mods', 'copy-from'] as const;

export function useCopyModsFrom() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: COPY_MODS_MUTATION_KEY,
    mutationFn: (request: ModCopyRequest) => copyModsFrom(request),
    // The dialog, the only caller, shows every error itself (MODS_CHANGED compares again);
    // skip the global toast so nothing is reported twice
    onError: () => {},
    onSettled: (_data, _error, request) => {
      invalidateInstalledMods(queryClient);
      invalidateModDetails(queryClient);
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.compare(request.from) });
    },
  });
}

/**
 * Story 34.5: what a modpack export of `variant` would hold (Epic 34 ADR-2 decision 3; any
 * role). Read when the export dialog opens and when the variant changes; never refetched
 * behind the user's back, so the lists do not move while the user chooses.
 */
export function useModpackExportPreview(variant: ModpackVariant) {
  return useQuery({
    queryKey: queryKeys.mods.modpackPreview(variant),
    queryFn: () => fetchModpackExportPreview(variant),
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // A refusal (a mod the export would refuse) answers the same until something changes
    retry: (failureCount: number, error: Error) => failureCount < 1 && !isClientError(error),
  });
}

/**
 * Story 34.5: download the active world's mods as a RiftLauncher modpack and save the file
 * under the name the server gives (any role; config files Admin only). Changes nothing on
 * the server, so nothing is refetched.
 */
export function useExportModpack() {
  return useMutation({
    mutationFn: async ({
      request,
      fallbackName,
    }: {
      request: ModpackExportRequest;
      fallbackName?: string;
    }) => {
      const download = await downloadModpack(request, fallbackName);
      saveFile(download.blob, download.fileName);
      return download;
    },
    // The dialog, the only caller, shows every refusal itself, next to the choices it
    // concerns; skip the global toast so nothing is reported twice
    onError: () => {},
  });
}
