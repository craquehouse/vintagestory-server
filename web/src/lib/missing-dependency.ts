/**
 * A dependency a modpack's mods declare and a world lacks, in a sentence (Story 34.6): the
 * import's answer and a world made from a modpack report them, as information only.
 */

import type { ModpackMissingDependency } from '@/api/types';

/** "carryon needs carryonlib 1.0.0, which is not installed." ('' or '*': any version) */
export function missingDependencyText(dependency: ModpackMissingDependency): string {
  const { modid, version, requiredBy, status } = dependency;
  const wanted = version && version !== '*' ? ` ${version}` : '';
  return `${requiredBy} needs ${modid}${wanted}, which is ${status === 'disabled' ? 'disabled' : 'not installed'}.`;
}
