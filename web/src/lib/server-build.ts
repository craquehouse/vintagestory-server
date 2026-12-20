/**
 * The server build: Vintage Story itself or Stratum, its server-side fork (Epic 33,
 * Story 33.6). Names, the way an installed build and a version are shown, and how two
 * Stratum versions compare.
 */

import type { ServerBuild } from '@/api/types';
import { compareVersionPrecedence } from '@/lib/version-compare';

/** What each build is called in the UI. */
export const BUILD_NAMES: Record<ServerBuild, string> = {
  vanilla: 'Vintage Story',
  stratum: 'Stratum',
};

/** Stratum's own site (ADR-5 decision 4). */
export const STRATUM_SITE_URL = 'https://stratumvs.dev';

/** One line about Stratum, shown beside the choice (ADR-5 decision 4). */
export const STRATUM_DESCRIPTION =
  'A server-side fork of Vintage Story built for performance; players join with the normal game.';

/** A Stratum version as the API takes it: `<x.y.z>-stratum.<rev>[.<n>][-indev.<n>]`. */
const STRATUM_VERSION = /^(\d+\.\d+\.\d+)-stratum\.(\d+)(?:\.(\d+))?(?:-indev\.(\d+))?$/;

/** Whether a version is Stratum's (`1.22.7-stratum.3`), not Vintage Story's. */
export function isStratumVersion(version: string): boolean {
  return STRATUM_VERSION.test(version);
}

/**
 * The build a version belongs to, by its shape. The install status names the version it
 * installed but not the build, so a retry reads the build from the version.
 */
export function buildOfVersion(version: string): ServerBuild {
  return isStratumVersion(version) ? 'stratum' : 'vanilla';
}

/** The installed server as the status gives it. */
export interface InstalledServer {
  build: ServerBuild | null;
  /** The build's own version (Stratum's `1.22.7-stratum.3`, else the game's) */
  buildVersion: string | null;
  /** The base game version */
  version: string | null;
}

/**
 * How the installed server is shown (ADR-5 decision 5): "Stratum 1.22.7-stratum.3
 * (Vintage Story 1.22.7)" for Stratum; the game version alone for Vintage Story, as
 * before. Null when nothing is installed.
 */
export function installedBuildLabel({
  build,
  buildVersion,
  version,
}: InstalledServer): string | null {
  if (build === 'stratum' && buildVersion) {
    return version
      ? `Stratum ${buildVersion} (Vintage Story ${version})`
      : `Stratum ${buildVersion}`;
  }
  return version;
}

/**
 * How a version about to be installed is named in a button or toast: "Stratum
 * 1.22.7-stratum.4" for Stratum, the version alone for Vintage Story.
 */
export function buildVersionLabel(build: ServerBuild, version: string): string {
  return build === 'stratum' ? `Stratum ${version}` : version;
}

/** The GitHub release page of a Stratum version. */
export function stratumReleaseUrl(version: string): string {
  return `https://github.com/StratumServer/Stratum/releases/tag/v${encodeURIComponent(version)}`;
}

function sign(value: number): number {
  return value > 0 ? 1 : value < 0 ? -1 : 0;
}

/**
 * Compare two Stratum versions by their numbers, as the API does for a release its list
 * no longer holds (`server_updates._stratum_key`): base game version, rev, sub-rev, a
 * release above its indev builds, then the indev number.
 */
function compareStratumKeys(a: string, b: string): number {
  const matchA = STRATUM_VERSION.exec(a);
  const matchB = STRATUM_VERSION.exec(b);
  if (!matchA || !matchB) return compareVersionPrecedence(a, b);

  const base = compareVersionPrecedence(matchA[1], matchB[1]);
  if (base !== 0) return base;
  const number = (value: string | undefined) => (value === undefined ? 0 : Number(value));
  for (const index of [2, 3]) {
    const diff = sign(number(matchA[index]) - number(matchB[index]));
    if (diff !== 0) return diff;
  }
  const indevA = matchA[4];
  const indevB = matchB[4];
  if (indevA === undefined || indevB === undefined) {
    // A release is newer than its indev builds
    return indevA === indevB ? 0 : indevA === undefined ? 1 : -1;
  }
  return sign(Number(indevA) - Number(indevB));
}

/**
 * Compare two Stratum versions: newer is greater. When both are in `order` (the API's
 * list, newest first by base game version, then publication date), their places there
 * decide, as they decide the API's update (Story 33.5: an indev build can be published
 * after its release); otherwise their numbers.
 */
export function compareStratumVersions(
  a: string,
  b: string,
  order: readonly string[] = []
): number {
  if (a === b) return 0;
  const indexA = order.indexOf(a);
  const indexB = order.indexOf(b);
  if (indexA !== -1 && indexB !== -1) return sign(indexB - indexA);
  return compareStratumKeys(a, b);
}
