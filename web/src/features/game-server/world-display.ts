/**
 * How the Worlds page and the header describe a world (Story 31.4, Epic 31 ADR-7).
 */

import type { ApiResponse, World, WorldsData } from '@/api/types';

/** The world with `id` in the list, or undefined (also while the list is not read). */
export function findWorld(
  data: ApiResponse<WorldsData> | null | undefined,
  id: string | null | undefined
): World | undefined {
  if (!id) return undefined;
  return data?.data?.worlds?.find((w) => w.id === id);
}

/** Where a world came from: "Blank", "Mods from Main", "Copy of Main", "Existing world". */
export function worldSourceText(world: World, worlds: World[]): string {
  const { startFrom, worldId } = world.source;
  // A source that was deleted since is named by its id
  const sourceName = worlds.find((w) => w.id === worldId)?.name ?? worldId ?? 'another world';
  switch (startFrom) {
    case 'existing':
      return 'Existing world';
    case 'blank':
      return 'Blank';
    case 'mods':
      return `Mods from ${sourceName}`;
    case 'copy':
      return `Copy of ${sourceName}`;
  }
}

const WORLD_ERRORS: Record<string, string> = {
  copy_failed: 'Copying failed. Nothing was left behind; delete this entry and try again.',
  no_space: 'The disk filled up while copying. Free some space, delete this entry and try again.',
  source_changed:
    "The source world's mods changed during the copy. Delete this entry and try again.",
  paths_shared: "Its serverconfig.json would have pointed into another world's folder.",
  interrupted: 'The manager stopped while the world was being created.',
};

/** Why a world failed, from its `error` code. */
export function worldErrorText(code: string | null): string {
  if (code !== null && Object.hasOwn(WORLD_ERRORS, code)) return WORLD_ERRORS[code];
  return `Failed (${code ?? 'unknown'}).`;
}
