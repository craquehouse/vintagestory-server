import type { ApiResponse, WorldsData } from '@/api/types';
import { describe, it, expect } from 'vitest';
import { twoWorlds, world, worldsData } from '../../../tests/worlds';
import {
  createRequestFrom,
  findWorld,
  resetRequestFrom,
  serverNameWithoutWorld,
  worldErrorText,
  worldNameProblem,
  worldSourceText,
  type NewWorldForm,
} from './world-display';

describe('worldSourceText', () => {
  const worlds = twoWorlds();

  it.each([
    [
      world({ id: 'a', source: { startFrom: 'existing', worldId: null, name: null } }),
      'Existing world',
    ],
    [world({ id: 'a', source: { startFrom: 'blank', worldId: null, name: null } }), 'Blank'],
    [
      world({ id: 'a', source: { startFrom: 'mods', worldId: 'main', name: null } }),
      'Mods from Main world',
    ],
    [
      world({ id: 'a', source: { startFrom: 'copy', worldId: 'test', name: null } }),
      'Copy of Test world',
    ],
    [
      world({ id: 'a', source: { startFrom: 'modpack', worldId: null, name: 'Friends' } }),
      'From modpack Friends',
    ],
    [
      world({ id: 'a', source: { startFrom: 'modpack', worldId: null, name: null } }),
      'From a modpack',
    ],
  ])('describes %#', (w, text) => {
    expect(worldSourceText(w, worlds)).toBe(text);
  });

  it('names a source that is no longer listed by its id', () => {
    const gone = world({ id: 'a', source: { startFrom: 'copy', worldId: 'old-one', name: null } });
    expect(worldSourceText(gone, worlds)).toBe('Copy of old-one');
    const modsGone = world({
      id: 'a',
      source: { startFrom: 'mods', worldId: 'old-one', name: null },
    });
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

  it.each([
    ['mod_download_failed', 'A mod could not be downloaded. Nothing was left behind.'],
    ['mod_install_failed', 'A mod could not be installed. Nothing was left behind.'],
    ['mod_settings_failed', 'A mod settings file could not be written. Nothing was left behind.'],
  ])('Story 34.4: %s is followed by the message naming the mod', (code, text) => {
    const message = 'Could not download carryon 2.0.0 from the mod database: HTTP 500';
    expect(worldErrorText(code, message)).toBe(`${text} ${message}`);
    expect(worldErrorText(code, null)).toBe(text);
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

describe('createRequestFrom', () => {
  const form: NewWorldForm = {
    name: '  Test  ',
    startFrom: 'blank',
    source: 'main',
    seed: '',
    copyModConfig: true,
    copyPlayersFrom: '',
  };

  it('sends a blank world its name alone', () => {
    expect(createRequestFrom(form)).toEqual({ name: 'Test', startFrom: 'blank' });
  });

  // Story 32.5
  it('sends blank and mods worlds the play style and options, and a copy neither', () => {
    const generation = { playStyle: 'exploration', worldOptions: { worldClimate: 'hot' } };
    expect(createRequestFrom({ ...form, generation })).toEqual({
      name: 'Test',
      startFrom: 'blank',
      playStyle: 'exploration',
      worldOptions: { worldClimate: 'hot' },
    });
    expect(createRequestFrom({ ...form, startFrom: 'mods', generation: {} })).toEqual({
      name: 'Test',
      startFrom: 'mods',
      source: 'main',
      copyModConfig: true,
    });
    expect(createRequestFrom({ ...form, startFrom: 'copy', generation })).toEqual({
      name: 'Test',
      startFrom: 'copy',
      source: 'main',
    });
  });

  // Story 33.3
  it('sends blank and mods worlds a changed height, and a copy none', () => {
    expect(createRequestFrom({ ...form, mapSizeY: 448 })).toEqual({
      name: 'Test',
      startFrom: 'blank',
      mapSizeY: 448,
    });
    expect(createRequestFrom({ ...form, startFrom: 'mods', mapSizeY: 448 })).toMatchObject({
      startFrom: 'mods',
      mapSizeY: 448,
    });
    expect(createRequestFrom({ ...form, startFrom: 'copy', mapSizeY: 448 })).toEqual({
      name: 'Test',
      startFrom: 'copy',
      source: 'main',
    });
  });

  it('sends a blank world its seed, trimmed, and the players source when set', () => {
    expect(createRequestFrom({ ...form, seed: ' 42 ', copyPlayersFrom: 'main' })).toEqual({
      name: 'Test',
      startFrom: 'blank',
      seed: '42',
      copyPlayersFrom: 'main',
    });
  });

  // Story 34.6
  it('sends a modpack world the pack, its choices, seed, generation and height, never players or a source', () => {
    const pack = { name: 'Friends', gameVersion: '1.22.7', mods: [] };
    expect(
      createRequestFrom({
        ...form,
        startFrom: 'modpack',
        seed: ' 7 ',
        copyPlayersFrom: 'main',
        generation: { playStyle: 'exploration' },
        mapSizeY: 384,
        modpack: { pack, mods: [{ modid: 'a', version: '1.0.0' }], settings: ['a.json'] },
      })
    ).toEqual({
      name: 'Test',
      startFrom: 'modpack',
      seed: '7',
      playStyle: 'exploration',
      mapSizeY: 384,
      modpack: pack,
      mods: [{ modid: 'a', version: '1.0.0' }],
      settings: ['a.json'],
    });
  });

  it('sends a modpack world empty choices when none were made', () => {
    expect(
      createRequestFrom({ ...form, startFrom: 'modpack', modpack: { pack: { name: 'p' } } })
    ).toEqual({
      name: 'Test',
      startFrom: 'modpack',
      modpack: { name: 'p' },
      mods: [],
      settings: [],
    });
  });

  it('leaves out a seed of spaces', () => {
    expect(createRequestFrom({ ...form, seed: '   ' })).toEqual({
      name: 'Test',
      startFrom: 'blank',
    });
  });

  it('sends a mods world its source and the ModConfig choice', () => {
    expect(createRequestFrom({ ...form, startFrom: 'mods' })).toEqual({
      name: 'Test',
      startFrom: 'mods',
      source: 'main',
      copyModConfig: true,
    });
    expect(createRequestFrom({ ...form, startFrom: 'mods', copyModConfig: false })).toEqual({
      name: 'Test',
      startFrom: 'mods',
      source: 'main',
      copyModConfig: false,
    });
  });

  it('sends a mods world its seed and players source when set', () => {
    expect(
      createRequestFrom({ ...form, startFrom: 'mods', seed: 'abc', copyPlayersFrom: 'test' })
    ).toEqual({
      name: 'Test',
      startFrom: 'mods',
      source: 'main',
      seed: 'abc',
      copyModConfig: true,
      copyPlayersFrom: 'test',
    });
  });

  it('sends a copy its source alone, whatever else the form holds', () => {
    expect(
      createRequestFrom({
        ...form,
        startFrom: 'copy',
        seed: 'abc',
        copyModConfig: false,
        copyPlayersFrom: 'test',
      })
    ).toEqual({ name: 'Test', startFrom: 'copy', source: 'main' });
  });
});

describe('worldNameProblem', () => {
  const worlds = twoWorlds();

  it.each([
    ['', 'Enter a name.'],
    ['   ', 'Enter a name.'],
    ['A'.repeat(65), 'At most 64 characters.'],
    ['main WORLD', 'Another world has this name.'],
    [' Test world ', 'Another world has this name.'],
  ])('refuses %j', (name, problem) => {
    expect(worldNameProblem(name, worlds)).toBe(problem);
  });

  it.each(['New', 'A'.repeat(64), `  ${'B'.repeat(64)}  `])('accepts %j', (name) => {
    expect(worldNameProblem(name, worlds)).toBeNull();
  });

  it("does not count the renamed world's own name", () => {
    expect(worldNameProblem('TEST WORLD', worlds, 'test')).toBeNull();
    expect(worldNameProblem('Main world', worlds, 'test')).toBe('Another world has this name.');
  });
});

describe('serverNameWithoutWorld', () => {
  it('drops the " - <world>" a new world\'s server name carries', () => {
    expect(serverNameWithoutWorld('Craque VS - Test world', 'Test world')).toBe('Craque VS');
  });

  it('keeps a name that does not end with the world, as after a rename', () => {
    expect(serverNameWithoutWorld('Craque VS - Old name', 'New name')).toBe('Craque VS - Old name');
    expect(serverNameWithoutWorld('Craque VS', 'Main world')).toBe('Craque VS');
  });

  it('drops only the world at the end', () => {
    expect(serverNameWithoutWorld('Test world - Test world', 'Test world')).toBe('Test world');
    expect(serverNameWithoutWorld('Craque VS-Test world', 'Test world')).toBe(
      'Craque VS-Test world'
    );
  });

  it('keeps the name when nothing would be left, or no world is known', () => {
    expect(serverNameWithoutWorld(' - Test world', 'Test world')).toBe(' - Test world');
    expect(serverNameWithoutWorld('Craque VS - Test world', undefined)).toBe(
      'Craque VS - Test world'
    );
  });
});

// Story 32.5
describe('resetRequestFrom', () => {
  const form = { seedChoice: 'keep' as const, seed: '', keepOldSave: true, generation: null };

  it('leaves the seed out to keep it', () => {
    expect(resetRequestFrom(form)).toEqual({ keepOldSave: true });
  });

  // Story 33.3
  it('sends a changed height, with or without the play style and options', () => {
    expect(resetRequestFrom({ ...form, mapSizeY: 448 })).toEqual({
      keepOldSave: true,
      mapSizeY: 448,
    });
    expect(
      resetRequestFrom({
        ...form,
        generation: { playStyle: null, changed: { daysPerMonth: '3' } },
        mapSizeY: 448,
      })
    ).toEqual({ keepOldSave: true, worldOptions: { daysPerMonth: '3' }, mapSizeY: 448 });
  });

  it('sends null for a random seed and the typed seed trimmed', () => {
    expect(resetRequestFrom({ ...form, seedChoice: 'random', seed: '7' })).toEqual({
      keepOldSave: true,
      seed: null,
    });
    expect(resetRequestFrom({ ...form, seedChoice: 'typed', seed: ' 42 ' })).toEqual({
      keepOldSave: true,
      seed: '42',
    });
  });

  it('sends the play style and options chosen, and whether to keep the old save', () => {
    expect(
      resetRequestFrom({
        ...form,
        keepOldSave: false,
        generation: { playStyle: 'exploration', changed: { daysPerMonth: '3' } },
      })
    ).toEqual({
      keepOldSave: false,
      playStyle: 'exploration',
      worldOptions: { daysPerMonth: '3' },
    });
    expect(resetRequestFrom({ ...form, generation: { playStyle: null, changed: {} } })).toEqual({
      keepOldSave: true,
    });
  });
});
