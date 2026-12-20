/**
 * Hooks for the worlds (Epic 31, Story 31.4).
 *
 * The list polls on every page: the header shows the active world, and polling is how a
 * switch made elsewhere is noticed. Every change answers with the full list, which is
 * written into the cache at once.
 */

import { useEffect, useRef } from 'react';
import {
  hashKey,
  useMutation,
  useQuery,
  useQueryClient,
  type InvalidateQueryFilters,
} from '@tanstack/react-query';
import { ApiError, ForbiddenError, UnauthorizedError } from '@/api/errors';
import { queryKeys } from '@/api/query-keys';
import {
  activateWorld,
  createWorld,
  deleteWorld,
  fetchWorldOptions,
  fetchWorldgenRecommendations,
  fetchWorlds,
  resetWorld,
  updateWorld,
} from '@/api/worlds';
import type { ApiResponse, ResetWorldRequest, World, WorldsData } from '@/api/types';
import { findWorld } from '@/features/game-server/world-display';

/** How often the list is read again. */
export const WORLDS_POLL_INTERVAL = 15_000;
/** How often while a world is being created, to show it ready or failed soon. */
export const WORLDS_CREATING_POLL_INTERVAL = 2_000;

/**
 * The worlds list's `refetchInterval`: none after a 401 or 403 (as `pollUnlessDenied`),
 * fast while a world is being created, else the normal interval. Tolerates an answer
 * without a list.
 */
export function worldsPollInterval(query: {
  state: { data?: ApiResponse<WorldsData> | null; error: Error | null };
}): number | false {
  const { data, error } = query.state;
  if (error instanceof ForbiddenError || error instanceof UnauthorizedError) return false;
  const worlds = data?.data?.worlds ?? [];
  return worlds.some((w) => w.state === 'creating')
    ? WORLDS_CREATING_POLL_INTERVAL
    : WORLDS_POLL_INTERVAL;
}

export function useWorlds() {
  return useQuery({
    queryKey: queryKeys.worlds.all,
    queryFn: fetchWorlds,
    refetchInterval: worldsPollInterval,
  });
}

/**
 * A world change: the answer is the full list, so it goes into the cache at once; the
 * list is read again after it, and after a refusal, not awaited. `invalidate` names the
 * other queries the change made stale, refetched after a success (not awaited).
 */
function useWorldChange<A, D extends WorldsData = WorldsData>(
  change: (arg: A) => Promise<ApiResponse<D>>,
  invalidate?: (arg: A) => InvalidateQueryFilters[]
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: (response, arg) => {
      const { active, primary, worlds } = response.data;
      queryClient.setQueryData<ApiResponse<WorldsData>>(queryKeys.worlds.all, {
        ...response,
        data: { active, primary, worlds },
      });
      for (const filters of invalidate?.(arg) ?? []) {
        void queryClient.invalidateQueries(filters);
      }
    },
    // After a refusal too: a world deleted or switched elsewhere shows at once
    onSettled: () => void queryClient.invalidateQueries({ queryKey: queryKeys.worlds.all }),
    // The dialogs show the error themselves; skip the global toast so it is not shown
    // twice. Every caller passes onError to mutate
    onError: () => {},
  });
}

/**
 * The active world as the header shows it, and whether it is the last one known (the
 * latest poll failed). Undefined before the first answer, and when the API says the list
 * is damaged (`WORLDS_INVALID`): the manager then runs `main` whatever the list said, so
 * the last world could be wrong, not just old.
 */
export function useHeaderWorld(): { active: World | undefined; isStale: boolean } {
  const { data, error } = useWorlds();
  const isInvalid = error instanceof ApiError && error.code === 'WORLDS_INVALID';
  const active = isInvalid ? undefined : findWorld(data, data?.data?.active);
  return { active, isStale: error !== null };
}

export function useCreateWorld() {
  return useWorldChange(createWorld);
}

export function useActivateWorld() {
  return useWorldChange(activateWorld);
}

export function useUpdateWorld() {
  return useWorldChange(
    ({ id, change }: { id: string; change: { name?: string; primary?: true } }) =>
      updateWorld(id, change),
    // Story 32.5: the world options answer the primary's values, which a new primary changes
    ({ change }) => (change.primary ? [{ queryKey: queryKeys.worldOptions.all }] : [])
  );
}

export function useDeleteWorld() {
  return useWorldChange(deleteWorld);
}

/**
 * Story 32.5: reset a world; the answer also says where the old save went.
 *
 * A seed, play style, options or height (Story 33.3) are written to the world's serverconfig.json, so every
 * world-options answer (the world's own values, and the primary's) is refetched; for the
 * active world, the config pages' reads of serverconfig.json too (its text, its history
 * and the game settings). `active` is whether the world reset is the active one.
 */
export function useResetWorld() {
  return useWorldChange(
    ({ id, request }: { id: string; request: ResetWorldRequest; active: boolean }) =>
      resetWorld(id, request),
    ({ request, active }) => {
      const configWritten =
        'seed' in request ||
        request.playStyle !== undefined ||
        request.worldOptions !== undefined ||
        request.mapSizeY !== undefined;
      if (!configWritten) return [];
      const stale: InvalidateQueryFilters[] = [{ queryKey: queryKeys.worldOptions.all }];
      if (active) {
        stale.push(
          { queryKey: queryKeys.config.file(SERVER_CONFIG) },
          // Its revisions never change and sit under its key: the history alone
          { queryKey: queryKeys.config.history(SERVER_CONFIG), exact: true },
          { queryKey: queryKeys.config.game }
        );
      }
      return stale;
    }
  );
}

/** The config file a reset writes, as the config pages' query keys name it. */
const SERVER_CONFIG = 'serverconfig.json';

/**
 * Story 32.5: the installed game's play styles and world options, and the primary's values
 * (any role); with `worldId`, that world's own values too (`world`). They change only with
 * a game install or an edit of a world's config, so they are not polled; an answer counts
 * as fresh for a minute. A reset that writes a config, and a new primary, refetch them.
 */
export function useWorldOptions({
  enabled = true,
  worldId,
}: { enabled?: boolean; worldId?: string } = {}) {
  return useQuery({
    queryKey:
      worldId === undefined ? queryKeys.worldOptions.all : queryKeys.worldOptions.forWorld(worldId),
    queryFn: () => fetchWorldOptions(worldId),
    enabled,
    staleTime: 60_000,
  });
}

/**
 * Story 33.3: the settings a world's worldgen mods recommend (any role), checked against
 * the installed game. Not polled; read again whenever a dialog or row that shows them
 * mounts (no `staleTime`), so a mod installed meanwhile shows. Disabled without a world: a
 * blank world has no mods, so it has no recommendations.
 */
export function useWorldgenRecommendations({
  worldId,
  enabled = true,
}: {
  worldId: string | undefined;
  enabled?: boolean;
}) {
  return useQuery({
    queryKey: queryKeys.worldgenRecommendations.forWorld(worldId ?? ''),
    queryFn: () => fetchWorldgenRecommendations(worldId),
    enabled: enabled && worldId !== undefined && worldId !== '',
  });
}

/** The queries a switch keeps: the key's role and the worlds list itself. */
const KEPT_ON_WORLD_CHANGE = new Set([hashKey(queryKeys.auth.me), hashKey(queryKeys.worlds.all)]);

/**
 * Reset every query when the active world changes (Epic 31 ADR-7 decision 6).
 *
 * Watches the active world's id in the worlds list. When it differs from the last one
 * seen, every query but the role and the worlds list is reset: its data is dropped, so
 * no page shows the old world's, and the queries on screen are fetched again. Whoever
 * switched: a switch from the Worlds page writes the answer into the cache, and a switch
 * made elsewhere is seen at the next poll.
 *
 * - The first loaded id is remembered and resets nothing.
 * - A failed read keeps the last data, so the id does not change.
 *
 * Call it once, in the layout.
 */
export function useRefreshOnWorldChange(): void {
  const queryClient = useQueryClient();
  const { data } = useWorlds();
  const active = data?.data?.active;
  // undefined until the first list has loaded; then the id seen last
  const lastActiveRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (active === undefined) return;
    const last = lastActiveRef.current;
    lastActiveRef.current = active;
    if (last !== undefined && last !== active) {
      void queryClient.resetQueries({
        predicate: (query) => !KEPT_ON_WORLD_CHANGE.has(query.queryHash),
      });
    }
  }, [active, queryClient]);
}
