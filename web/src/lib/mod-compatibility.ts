/**
 * Compatibility of the release an install picks, and display of the game versions a
 * release is tagged for.
 *
 * The API judges every release (`check_compatibility` in
 * api/src/vintagestory_api/services/mod_api.py); nothing here repeats its rules.
 */

import type { CompatibilityStatus, ModLookupData, ModRelease } from '@/api/types';
import { compareVersions } from '@/lib/version-compare';

/** Compatibility as the badge and the install dialog show it. */
export interface ShownCompatibility {
  status: CompatibilityStatus;
  message?: string;
}

/**
 * The game versions as text, oldest first: all of them up to three, otherwise the lowest
 * and the highest. The mod database lists them in no particular order.
 */
export function formatGameVersions(gameVersions: readonly string[]): string {
  const sorted = [...gameVersions].sort(compareVersions);
  return sorted.length > 3 ? `${sorted[0]} - ${sorted[sorted.length - 1]}` : sorted.join(', ');
}

/**
 * The release an install of `version` of the entry's install mod ID downloads: the newest
 * one with a file, as a version can be uploaded again (the API's `select_install_release`).
 */
function installRelease(
  { installModId, releases }: Partial<ModLookupData>,
  version: string
): ModRelease | undefined {
  return releases?.find(
    (release) =>
      release.modidstr === installModId && release.version === version && (release.fileId ?? 0) > 0
  );
}

/**
 * Compatibility of the release an install of `version` downloads.
 *
 * The lookup's own `compatibility` describes one release, often another one: the newest,
 * even when that is a pre-release an install does not pick. It is used only when the entry
 * lists no verdict for `version` and it describes that version. Otherwise the release is
 * "not verified".
 *
 * @param entry - The lookup's answer; undefined while it is loading. A malformed one that
 *   lacks fields is "not verified" and must not crash the page.
 * @param version - The version to install; null when nothing can be installed
 */
export function installCompatibility(
  entry: Partial<ModLookupData> | undefined,
  version: string | null | undefined
): ShownCompatibility {
  if (!entry || !version) return { status: 'not_verified' };
  const verdict =
    installRelease(entry, version)?.compatibility ??
    (entry.compatibility?.modVersion === version ? entry.compatibility : undefined);
  if (!verdict) return { status: 'not_verified' };
  return { status: verdict.status, message: verdict.message ?? undefined };
}
