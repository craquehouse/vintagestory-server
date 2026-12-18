import type { ApiResponse, WorldsData } from '@/api/types';
import { describe, it, expect } from 'vitest';
import { twoWorlds, world, worldsData } from '../../../tests/worlds';
import { findWorld, worldErrorText, worldSourceText } from './world-display';

describe('worldSourceText', () => {
  const worlds = twoWorlds();

  it.each([
    [world({ id: 'a', source: { startFrom: 'existing', worldId: null } }), 'Existing world'],
    [world({ id: 'a', source: { startFrom: 'blank', worldId: null } }), 'Blank'],
    [world({ id: 'a', source: { startFrom: 'mods', worldId: 'main' } }), 'Mods from Main world'],
    [world({ id: 'a', source: { startFrom: 'copy', worldId: 'test' } }), 'Copy of Test world'],
  ])('describes %#', (w, text) => {
    expect(worldSourceText(w, worlds)).toBe(text);
  });

  it('names a source that is no longer listed by its id', () => {
    const gone = world({ id: 'a', source: { startFrom: 'copy', worldId: 'old-one' } });
    expect(worldSourceText(gone, worlds)).toBe('Copy of old-one');
    const modsGone = world({ id: 'a', source: { startFrom: 'mods', worldId: 'old-one' } });
    expect(worldSourceText(modsGone, worlds)).toBe('Mods from old-one');
  });
});

describe('worldErrorText', () => {
  it.each([
    ['copy_failed', 'Copying failed. Nothing was left behind; delete this entry and try again.'],
    [
      'no_space',
      'The disk filled up while copying. Free some space, delete this entry and try again.',
    ],
    [
      'source_changed',
      "The source world's mods changed during the copy. Delete this entry and try again.",
    ],
    ['paths_shared', "Its serverconfig.json would have pointed into another world's folder."],
    ['interrupted', 'The manager stopped while the world was being created.'],
    ['disk_on_fire', 'Failed (disk_on_fire).'],
    ['toString', 'Failed (toString).'],
  ])('%s', (code, text) => {
    expect(worldErrorText(code)).toBe(text);
  });

  it('copes with a failed world without a code', () => {
    expect(worldErrorText(null)).toBe('Failed (unknown).');
  });
});

describe('findWorld', () => {
  const data: ApiResponse<WorldsData> = { status: 'ok', data: worldsData(twoWorlds()) };

  it('finds a listed world', () => {
    expect(findWorld(data, 'test')?.name).toBe('Test world');
  });

  it('is undefined for another id, no id, no answer and an answer without a list', () => {
    expect(findWorld(data, 'gone')).toBeUndefined();
    expect(findWorld(data, undefined)).toBeUndefined();
    expect(findWorld(undefined, 'main')).toBeUndefined();
    expect(findWorld(null, 'main')).toBeUndefined();
    expect(findWorld({ status: 'ok', data: {} as WorldsData }, 'main')).toBeUndefined();
  });
});
