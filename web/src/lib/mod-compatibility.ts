/**
 * Compatibility of one release with the server's game version, and display of the game
 * versions a release is tagged for.
 *
 * The lookup API gives a verdict for one release only. When another one is picked on the
 * mod detail page, its verdict is derived here with the same rules as the API's
 * `check_compatibility` (api/src/vintagestory_api/services/mod_api.py).
 */

import type { CompatibilityStatus, ModCompatibility, ModRelease } from '@/api/types';
import { compareVersions } from '@/lib/version-compare';

/** Compatibility as the badge and the install dialog show it. */
export interface ReleaseCompatibility {
  status: CompatibilityStatus;
  message: string;
}

/**
 * The game versions as text, oldest first: all of them up to three, otherwise the lowest
 * and the highest. The mod database lists them in no particular order.
 */
export function formatGameVersions(gameVersions: readonly string[]): string {
  const sorted = [...gameVersions].sort(compareVersions);
  return sorted.length > 3 ? `${sorted[0]} - ${sorted[sorted.length - 1]}` : sorted.join(', ');
}

function releaseStatus(gameVersions: readonly string[], game: string): CompatibilityStatus {
  if (gameVersions.length === 0) return 'not_verified';
  if (gameVersions.includes(game)) return 'compatible';
  const series = /^\d+\.\d+(?=\.|$)/.exec(game)?.[0];
  if (!series) return 'not_verified';
  return gameVersions.some((tag) => tag === series || tag.startsWith(`${series}.`))
    ? 'not_verified'
    : 'incompatible';
}

/** What the lookup reports as the game version while no server is installed. */
const UNKNOWN_GAME_VERSION = 'unknown';

/** Whether a release runs on `gameVersion`, judged by the game versions it is tagged for. */
export function releaseCompatibility(
  release: Pick<ModRelease, 'version' | 'gameVersions'>,
  gameVersion: string | null
): ReleaseCompatibility {
  if (!gameVersion || gameVersion === UNKNOWN_GAME_VERSION) {
    return {
      status: 'not_verified',
      message: 'Game server version unknown - cannot verify compatibility',
    };
  }
  const game = gameVersion.replace(/^v+/i, '');
  const status = releaseStatus(release.gameVersions, game);
  if (status === 'compatible') {
    return { status, message: `Version ${release.version} is tagged for ${game}.` };
  }
  if (release.gameVersions.length === 0) {
    return { status, message: `Version ${release.version} is not tagged for any game version.` };
  }
  const tagged = `Version ${release.version} is tagged for ${formatGameVersions(release.gameVersions)}, not ${game}.`;
  return { status, message: status === 'not_verified' ? `${tagged} May still work.` : tagged };
}

/**
 * Compatibility of the version picked for install: the API's verdict when it evaluated
 * that version, otherwise derived from the release's own tags.
 *
 * @param version - The picked version; null when nothing can be picked
 * @param release - The picked version's release, if the entry lists it
 * @param evaluated - The lookup's compatibility, for its `modVersion`
 */
export function selectedReleaseCompatibility(
  version: string | null,
  release: Pick<ModRelease, 'version' | 'gameVersions'> | undefined,
  evaluated: ModCompatibility
): ReleaseCompatibility {
  if (!release || version === evaluated.modVersion) {
    return { status: evaluated.status, message: evaluated.message };
  }
  return releaseCompatibility(release, evaluated.gameVersion);
}
