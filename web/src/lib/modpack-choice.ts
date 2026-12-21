/**
 * The choice of what to take from a previewed modpack (Story 34.6): the preview's starting
 * choice, and the chosen mods and settings keys as the import and a new world take them.
 */

import type { ModpackChosenMod, ModpackPreviewData } from '@/api/types';

/** What is chosen: mod IDs as the preview spells them, and settings keys. */
export interface ModpackChoice {
  mods: ReadonlySet<string>;
  settings: ReadonlySet<string>;
}

/** The preview's own starting choice (Epic 34 ADR-3 decision 3). */
export function initialChoice(preview: ModpackPreviewData): ModpackChoice {
  return {
    mods: new Set(preview.mods.filter((m) => m.choosable && m.chosen).map((m) => m.modid)),
    settings: new Set(preview.settings.filter((s) => s.choosable && s.chosen).map((s) => s.key)),
  };
}

/**
 * The chosen mods and keys as the import and the new world take them: a substitute's
 * version when the preview offered one, else none (the pack's release).
 */
export function chosenRequest(
  preview: ModpackPreviewData,
  choice: ModpackChoice
): { mods: ModpackChosenMod[]; settings: string[] } {
  const mods = preview.mods
    .filter((m) => m.choosable && choice.mods.has(m.modid))
    .map((m): ModpackChosenMod => {
      const substitute = m.moddb?.status === 'unavailable' ? m.moddb.substitute : null;
      return substitute ? { modid: m.modid, version: substitute.version } : { modid: m.modid };
    });
  const settings = preview.settings
    .filter((s) => s.choosable && choice.settings.has(s.key))
    .map((s) => s.key);
  return { mods, settings };
}

/** How many changes a choice makes: mods and settings files. */
export function chosenCount(preview: ModpackPreviewData, choice: ModpackChoice): number {
  const { mods, settings } = chosenRequest(preview, choice);
  return mods.length + settings.length;
}
