/**
 * Hooks for server status and lifecycle management.
 *
 * Uses TanStack Query for data fetching with polling support.
 */

import { useEffect, useRef } from 'react';
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import { pollUnlessDenied } from '@/api/polling';
import { queryKeys } from '@/api/query-keys';
import {
  fetchServerStatus,
  startServer,
  stopServer,
  restartServer,
  installServer,
  fetchInstallStatus,
  uninstallServer,
} from '@/api/server';
import type { ActionMessage, ApiResponse, InstallStatus, ServerState } from '@/api/types';

/**
 * Default polling interval for server status (5 seconds).
 */
const STATUS_POLL_INTERVAL = 5000;

/**
 * Hook to fetch and poll server status.
 *
 * Polls every 5 seconds to keep status up-to-date.
 * Status is automatically refetched after mutations.
 *
 * @example
 * function Dashboard() {
 *   const { data, isLoading, error } = useServerStatus();
 *
 *   if (isLoading) return <div>Loading...</div>;
 *   if (error) return <div>Error: {error.message}</div>;
 *
 *   return <ServerStatusBadge state={data.data.state} />;
 * }
 */
export function useServerStatus() {
  return useQuery({
    queryKey: queryKeys.server.status,
    queryFn: fetchServerStatus,
    // Poll every 5 seconds to keep status current
    refetchInterval: pollUnlessDenied(STATUS_POLL_INTERVAL),
    // Continue polling even when window is not focused
    refetchIntervalInBackground: false,
  });
}

/** Set the state in the cached server status; does nothing until a status has loaded. */
function setCachedServerState(queryClient: QueryClient, state: ServerState): void {
  queryClient.setQueryData(queryKeys.server.status, (old: unknown) => {
    if (old && typeof old === 'object' && 'data' in old) {
      const oldData = old as { data: { state: string } };
      return { ...old, data: { ...oldData.data, state } };
    }
    return old;
  });
}

/** Marks start, stop and restart requests, so useServerStateToasts can tell them apart. */
const LIFECYCLE_MUTATION_KEY = ['server', 'lifecycle'] as const;

interface LifecycleMutationOptions {
  mutationFn: () => Promise<ApiResponse<ActionMessage>>;
  /** State shown while the request runs */
  pendingState: ServerState;
  success: { title: string; description: string };
  errorTitle: string;
}

/**
 * Shared start/stop/restart mutation: an optimistic transitional state, rolled back on
 * an error, and a refetch of the status and of the pending restart at the end.
 *
 * The API answers once the action is done, so the answer is the one place that reports
 * it. The toasts are here and not in the callers, so they also show after the user has
 * left the page.
 */
function useLifecycleMutation({
  mutationFn,
  pendingState,
  success,
  errorTitle,
}: LifecycleMutationOptions) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: LIFECYCLE_MUTATION_KEY,
    mutationFn,
    onMutate: async () => {
      // Cancel any outgoing refetches
      await queryClient.cancelQueries({ queryKey: queryKeys.server.status });

      // Snapshot the previous value
      const previousStatus = queryClient.getQueryData(queryKeys.server.status);
      setCachedServerState(queryClient, pendingState);

      return { previousStatus };
    },
    onSuccess: () => {
      toast.success(success.title, { description: success.description });
    },
    onError: (error, _variables, context) => {
      // Roll back on error
      if (context?.previousStatus) {
        queryClient.setQueryData(queryKeys.server.status, context.previousStatus);
      }
      toast.error(errorTitle, { description: error.message });
    },
    onSettled: () => {
      // Refetch after mutation settles
      queryClient.invalidateQueries({ queryKey: queryKeys.server.status });
      // The mods list says whether a restart is pending, which each of these can change;
      // exact, as the other queries under ['mods'] do not depend on the server's state
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.all, exact: true });
    },
  });
}

/**
 * Hook to start the server.
 *
 * Shows 'starting' at once, and reports the result with a toast; callers add none.
 *
 * @example
 * function StartButton() {
 *   const { mutate: start, isPending } = useStartServer();
 *
 *   return (
 *     <button onClick={() => start()} disabled={isPending}>
 *       {isPending ? 'Starting...' : 'Start Server'}
 *     </button>
 *   );
 * }
 */
export function useStartServer() {
  return useLifecycleMutation({
    mutationFn: startServer,
    pendingState: 'starting',
    success: { title: 'Server started', description: 'The server is now running.' },
    errorTitle: 'Failed to start server',
  });
}

/**
 * Hook to stop the server.
 *
 * Shows 'stopping' at once, and reports the result with a toast; callers add none.
 */
export function useStopServer() {
  return useLifecycleMutation({
    mutationFn: stopServer,
    pendingState: 'stopping',
    success: { title: 'Server stopped', description: 'The server has stopped.' },
    errorTitle: 'Failed to stop server',
  });
}

/**
 * Hook to restart the server.
 *
 * Shows 'stopping' at once, and reports the result with a toast; callers add none.
 */
export function useRestartServer() {
  return useLifecycleMutation({
    mutationFn: restartServer,
    pendingState: 'stopping',
    success: { title: 'Server restarted', description: 'The server is running again.' },
    errorTitle: 'Failed to restart server',
  });
}

/**
 * Hook to install a specific server version.
 *
 * Story 13.4: Per ADR-4, invalidates both server status and versions queries
 * on success to ensure UI updates reflect the new installed version.
 * Errors are not toasted globally; pass `onError` to `mutate` to report them (Story 21.4).
 *
 * @param options.onSuccess - Callback when installation starts successfully
 *
 * @example
 * function InstallForm() {
 *   const { mutate: install, isPending } = useInstallServer();
 *
 *   return (
 *     <button onClick={() => install('1.21.3')} disabled={isPending}>
 *       Install
 *     </button>
 *   );
 * }
 */
export function useInstallServer() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: installServer,
    onSuccess: () => {
      // Show 'installing' at once, so an installation that ends before the next poll is
      // still seen to start, and its result is reported
      setCachedServerState(queryClient, 'installing');
      // Invalidate server status to show new installed version
      queryClient.invalidateQueries({ queryKey: queryKeys.server.status });
      // Story 13.4: Also invalidate versions list to update "Installed" badges
      queryClient.invalidateQueries({ queryKey: ['versions'] });
    },
    // The caller reports errors; skip the global toast so they are not shown twice.
    onError: () => {},
  });
}

/**
 * Hook to fetch installation status.
 *
 * Polls every 2 seconds while enabled, unless `poll` is false: then it is fetched once,
 * to read why an installation failed.
 *
 * @param enabled - Whether to enable the query (typically when state === 'installing')
 */
export function useInstallStatus(enabled: boolean, { poll = true }: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.server.installStatus,
    queryFn: fetchInstallStatus,
    enabled,
    refetchOnMount: poll ? true : 'always',
    // Poll more frequently during installation
    refetchInterval: enabled && poll ? 2000 : false,
  });
}

/**
 * Report how an installation ended.
 *
 * The server status alone cannot tell: after a failed upgrade it is 'installed', with
 * the earlier version. Only the install status has the result and the error.
 */
async function reportInstallResult(queryClient: QueryClient, state: ServerState): Promise<void> {
  let result: InstallStatus | undefined;
  try {
    const response = await fetchInstallStatus();
    queryClient.setQueryData(queryKeys.server.installStatus, response);
    result = response.data;
  } catch {
    // Reported below as far as the server status tells
  }

  if (state === 'error' || result?.state === 'error') {
    toast.error('Installation failed', {
      description: result?.error || result?.message || 'The server could not be installed.',
    });
  } else if (result?.state === 'installed') {
    toast.success('Installation complete', {
      description: 'The server has been installed successfully.',
    });
  } else if (result === undefined && state !== 'not_installed') {
    // The install status could not be read (it needs the Admin role)
    toast.info('Installation finished', {
      description: 'The result could not be read. Check the installed version.',
    });
  }
}

/**
 * Hook to show toast notifications when server state transitions complete.
 *
 * - `starting` → `running`: "Server started"
 * - `stopping` → `installed`: "Server stopped"
 * - `installing` → anything else, or a new `error`: the result from the install status
 *
 * A start, stop or restart requested in this tab is reported by its mutation, so the
 * first two are for changes made elsewhere: those seen while such a request runs, and
 * until the state has settled after it, are skipped.
 *
 * Call it once, in the layout.
 *
 * @param currentState - Current server state from useServerStatus
 */
export function useServerStateToasts(currentState: ServerState | undefined) {
  const queryClient = useQueryClient();
  const ownRequestRunning = useIsMutating({ mutationKey: LIFECYCLE_MUTATION_KEY }) > 0;
  const previousStateRef = useRef<ServerState | undefined>(undefined);
  const ownChangeRef = useRef(false);

  useEffect(() => {
    const previousState = previousStateRef.current;
    previousStateRef.current = currentState;

    const isOwnChange = ownRequestRunning || ownChangeRef.current;
    const isSettled = currentState !== 'starting' && currentState !== 'stopping';
    ownChangeRef.current = ownRequestRunning || (ownChangeRef.current && !isSettled);

    // Only check for transitions after we have a previous state
    if (!previousState || !currentState || previousState === currentState) return;

    if (!isOwnChange && previousState === 'starting' && currentState === 'running') {
      toast.success('Server started', { description: 'The server is now running.' });
    }
    if (!isOwnChange && previousState === 'stopping' && currentState === 'installed') {
      toast.success('Server stopped', { description: 'The server has stopped.' });
    }
    // 'error' without 'installing' before it: the installation failed between two polls
    if (previousState === 'installing' || currentState === 'error') {
      void reportInstallResult(queryClient, currentState);
    }
  }, [currentState, ownRequestRunning, queryClient]);
}

/**
 * Hook to fetch mod data again when the installed game version changes (Story 21.4).
 *
 * Watches the version the polled server status reports. When it differs from the last
 * one seen (another version, an uninstall, or an install where none was), it
 * invalidates every mod query, so the browse cards, the installed list and the mod
 * detail pages describe the new version. The trigger is the status, not the install
 * request, which answers when the installation has only started.
 *
 * - Until the status has loaded, nothing is remembered; the first loaded value, a
 *   version or `null` (no server), is remembered and invalidates nothing.
 * - A failed poll keeps the last data, so the version does not change.
 * - `['mods']` does not cover the status query, so an invalidation cannot change this
 *   hook's input and cause another one.
 *
 * Call it once, in the layout.
 */
export function useRefreshModDataOnGameVersionChange(): void {
  const queryClient = useQueryClient();
  const { data } = useServerStatus();
  const isLoaded = data?.data !== undefined;
  const version = data?.data?.version ?? null;
  // null until the first status has loaded; then the version seen last
  const lastVersionRef = useRef<{ version: string | null } | null>(null);

  useEffect(() => {
    if (!isLoaded) return;
    const last = lastVersionRef.current;
    lastVersionRef.current = { version };
    if (last !== null && last.version !== version) {
      queryClient.invalidateQueries({ queryKey: queryKeys.mods.all });
    }
  }, [isLoaded, version, queryClient]);
}

/**
 * Hook to uninstall the server.
 *
 * Story 13.7: Removes server binaries while preserving config/mods/worlds.
 * Per ADR-4, invalidates both server status and versions queries on success
 * to ensure UI updates reflect the uninstalled state. Errors are not toasted globally;
 * pass `onError` to `mutate` to report them (Story 21.4).
 *
 * @example
 * function RemoveButton() {
 *   const { mutate: uninstall, isPending } = useUninstallServer();
 *
 *   return (
 *     <button onClick={() => uninstall()} disabled={isPending}>
 *       {isPending ? 'Removing...' : 'Remove Server'}
 *     </button>
 *   );
 * }
 */
export function useUninstallServer() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: uninstallServer,
    onSuccess: () => {
      // Invalidate server status to show not_installed state
      queryClient.invalidateQueries({ queryKey: queryKeys.server.status });
      // Story 13.7: Also invalidate versions list to update "Installed" badges
      queryClient.invalidateQueries({ queryKey: ['versions'] });
    },
    // The caller reports errors; skip the global toast so they are not shown twice.
    onError: () => {},
  });
}
