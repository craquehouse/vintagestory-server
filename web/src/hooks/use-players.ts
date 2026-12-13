/**
 * Hooks for the game's player lists (Epic 27, Stories 27.6 and 27.7) and for the manager's
 * records of the players (Epic 30, Story 30.3).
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
  fetchPlayerHistory,
  fetchPlayerNotes,
  fetchWhitelist,
  removeFromWhitelist,
  savePlayerNote,
  unbanPlayer,
} from '@/api/players';
import type { ApiResponse, PlayerNotesData } from '@/api/types';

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

/** Story 30.3: the recorded sessions and totals (any role). */
export function usePlayerHistory() {
  return useQuery({
    queryKey: queryKeys.playerRecords.history,
    queryFn: fetchPlayerHistory,
    refetchInterval: pollUnlessDenied(PLAYERS_POLL_INTERVAL),
  });
}

/**
 * Story 30.3: the private notes.
 *
 * @param enabled - True only for a key known to be Admin: no other key may ask at all
 */
export function usePlayerNotes({ enabled }: { enabled: boolean }) {
  return useQuery({
    queryKey: queryKeys.playerRecords.notes,
    queryFn: fetchPlayerNotes,
    refetchInterval: pollUnlessDenied(PLAYERS_POLL_INTERVAL),
    enabled,
  });
}

export function useSavePlayerNote() {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.playerRecords.notes;
  return useMutation({
    mutationFn: savePlayerNote,
    onSuccess: async (response, { uid }) => {
      // A read that started before the change would bring the old note back
      await queryClient.cancelQueries({ queryKey });
      const { note } = response.data;
      queryClient.setQueryData<ApiResponse<PlayerNotesData>>(
        queryKey,
        (old) =>
          old && {
            ...old,
            data: {
              notes: [...old.data.notes.filter((n) => n.uid !== uid), ...(note ? [note] : [])],
            },
          }
      );
      // Not awaited: the note is saved, whatever the next read does
      void queryClient.invalidateQueries({ queryKey });
    },
    // The dialogs show the error and keep the text; skip the global toast
    onError: () => {},
  });
}
