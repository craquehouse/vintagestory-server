/**
 * Story 34.6: hooks for importing a RiftLauncher modpack (Epic 34 ADR-3, ADR-5 decisions 3
 * to 5): the preview of a picked file, and the import into the active world.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isClientError } from '@/api/errors';
import { importModpack, previewModpack } from '@/api/modpack';
import { queryKeys } from '@/api/query-keys';
import type { ModpackImportRequest, ModpackPreviewTarget } from '@/api/types';
import { invalidateInstalledMods, invalidateModDetails } from '@/hooks/use-mods';

/** A picked file and its pick number, which keys its preview. */
export interface ModpackPick {
  file: Blob;
  pick: number;
}

/**
 * The preview of a picked modpack (any role). Read when a file is picked and on demand,
 * never behind the user's back: an import sends this answer's fingerprint, and a new answer
 * resets the choices, as the copy dialog's comparison does (Story 32.6).
 */
export function useModpackPreview(pick: ModpackPick | null, against: ModpackPreviewTarget) {
  return useQuery({
    queryKey: queryKeys.mods.modpackImportPreview(against, pick?.pick ?? 0),
    queryFn: () => {
      if (pick === null) throw new Error('No modpack picked');
      return previewModpack(pick.file, against);
    },
    enabled: pick !== null,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // A refused file answers the same however often it is sent
    retry: (failureCount: number, error: Error) => failureCount < 1 && !isClientError(error),
  });
}

/** The import's mutation key, so the dialog knows whether an import is running. */
export const IMPORT_MODPACK_MUTATION_KEY = ['mods', 'modpack-import'] as const;

/**
 * Import the chosen parts of a previewed modpack into the active world (Admin). Refetches
 * what an import changes when it settles, after a refusal too (a `MODS_CHANGED` previews
 * again): the installed mods and their details, the comparisons with other worlds, the
 * import previews and the export previews (Story 34.5: an import changes what an export
 * would hold), and the config file listings and contents (it writes ModConfig files).
 */
export function useImportModpack() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: IMPORT_MODPACK_MUTATION_KEY,
    mutationFn: (request: ModpackImportRequest) => importModpack(request),
    // The dialog, the only caller, shows every error itself; skip the global toast so
    // nothing is reported twice
    onError: () => {},
    onSettled: () => {
      invalidateInstalledMods(queryClient);
      invalidateModDetails(queryClient);
      void queryClient.invalidateQueries({ queryKey: queryKeys.mods.comparisons });
      void queryClient.invalidateQueries({ queryKey: queryKeys.mods.modpackImportPreviews });
      void queryClient.invalidateQueries({ queryKey: queryKeys.mods.modpackPreviews });
      void queryClient.invalidateQueries({ queryKey: queryKeys.config.files() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.config.directories() });
    },
  });
}
