/**
 * Hooks for the game's player lists (Epic 27, Stories 27.6 and 27.7).
 *
 * The lists change when the game changes them (a change from here, or a command typed in
 * the console), so they poll; a change invalidates every list, since the known players
 * carry whitelisted and banned flags.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { pollUnlessDenied } from '@/api/polling';
import { queryKeys } from '@/api/query-keys';
import {
  addToWhitelist,
  banPlayer,
  fetchBans,
  fetchKnownPlayers,
  fetchWhitelist,
  removeFromWhitelist,
  unbanPlayer,
} from '@/api/players';

/** How often the lists are read again while the page is open. */
export const PLAYERS_POLL_INTERVAL = 15_000;

export function useKnownPlayers() {
  return useQuery({
    queryKey: queryKeys.players.known,
    queryFn: fetchKnownPlayers,
    refetchInterval: pollUnlessDenied(PLAYERS_POLL_INTERVAL),
  });
}

export function useWhitelist() {
  return useQuery({
    queryKey: queryKeys.players.whitelist,
    queryFn: fetchWhitelist,
    refetchInterval: pollUnlessDenied(PLAYERS_POLL_INTERVAL),
  });
}

export function useBans() {
  return useQuery({
    queryKey: queryKeys.players.bans,
    queryFn: fetchBans,
    refetchInterval: pollUnlessDenied(PLAYERS_POLL_INTERVAL),
  });
}

function usePlayerChange<A, T>(change: (arg: A) => Promise<T>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.players.all }),
    // The callers report errors; skip the global toast so they are not shown twice
    // (Story 27.6 review M1)
    onError: () => {},
  });
}

export function useAddToWhitelist() {
  return usePlayerChange(addToWhitelist);
}

export function useRemoveFromWhitelist() {
  return usePlayerChange(removeFromWhitelist);
}

export function useBanPlayer() {
  return usePlayerChange(banPlayer);
}

export function useUnbanPlayer() {
  return usePlayerChange(unbanPlayer);
}
