/**
 * Read a modpack file the Admin picked (Story 34.6): its JSON object, for the import's
 * `pack` and for the settings diffs (the pack's own texts). The preview gets the file's own
 * bytes and checks it as RiftLauncher's reader does; this only refuses what cannot be a
 * modpack at all, with a sentence for people.
 */

import { ApiError } from '@/api/errors';
import { MAX_MODPACK_BYTES } from '@/api/modpack';
import { formatFileSize } from '@/lib/file-size';

/** A picked file that cannot be a modpack; its message says why. */
export class ModpackFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModpackFileError';
  }
}

/** A picked modpack file and the JSON object it holds. */
export interface PickedModpack {
  file: File;
  pack: Record<string, unknown>;
}

/** Read `file` as a modpack: at most 8 MiB, one JSON object. */
export async function readModpackFile(file: File): Promise<PickedModpack> {
  if (file.size > MAX_MODPACK_BYTES) {
    throw new ModpackFileError(
      `${file.name} is ${formatFileSize(file.size)}; a modpack is at most ${formatFileSize(MAX_MODPACK_BYTES)}.`
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(await file.text());
  } catch {
    throw new ModpackFileError(
      `${file.name} is not a JSON file, so it is not a RiftLauncher modpack.`
    );
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ModpackFileError(
      `${file.name} is JSON but not a RiftLauncher modpack, which is one JSON object.`
    );
  }
  return { file, pack: value as Record<string, unknown> };
}

/**
 * The pack's text for a settings key, as the file has it (`settings[key].text`), or null
 * when it has none (the preview reads the same file, so this is only for the diff).
 */
export function packSettingText(pack: Record<string, unknown>, key: string): string | null {
  const settings = pack.settings;
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) return null;
  const entry = (settings as Record<string, unknown>)[key];
  if (entry === null || typeof entry !== 'object') return null;
  const text = (entry as Record<string, unknown>).text;
  return typeof text === 'string' ? text : null;
}

/**
 * What a refused preview says (FR443): a file RiftLauncher would refuse (`MODPACK_INVALID`,
 * naming the field), one too large (`MODPACK_TOO_LARGE`), or any other error's message.
 */
export function previewErrorText(error: Error): string {
  if (error instanceof ApiError && error.code === 'MODPACK_INVALID') {
    const field = typeof error.details?.field === 'string' ? error.details.field : null;
    const where = field && !error.message.includes(field) ? ` (${field})` : '';
    return `RiftLauncher would refuse this file: ${error.message}${where}`;
  }
  if (error instanceof ApiError && error.code === 'MODPACK_TOO_LARGE') {
    return `This file is too large for a modpack: ${error.message}`;
  }
  return error.message;
}

/**
 * Story 34.6 review: how previewing again went after a `MODS_CHANGED`, by the preview's
 * state, so a dialog never says the pack was previewed again while it is still reading or
 * after it failed. `next` is what to do once it was: "check the changes and import again".
 */
export function previewedAgainText(
  preview: { isFetching: boolean; isError: boolean },
  next: string
): string {
  if (preview.isFetching) return 'Previewing again…';
  if (preview.isError) return 'Previewing again failed.';
  return `It was previewed again: ${next}.`;
}
