import { describe, it, expect } from 'vitest';
import {
  fileLocationParams,
  parseFileLocation,
  rememberedFileLocation,
  rememberFileLocation,
} from './file-location';

describe('file-location', () => {
  it.each([
    [{ directory: [], file: null }, ''],
    [{ directory: [], file: 'x.json' }, 'file=x.json'],
    [
      { directory: ['ModConfig', 'sub dir'], file: 'x.json' },
      'dir=ModConfig%2Fsub+dir&file=x.json',
    ],
    [{ directory: ['a/b', '50%', '%2F'], file: 'c/d' }, null],
  ])('reads back what it writes: %j', (location, query) => {
    const params = fileLocationParams(location);

    if (query !== null) expect(params.toString()).toBe(query);
    expect(parseFileLocation(new URLSearchParams(params.toString()))).toEqual(location);
  });

  it('ignores empty parts', () => {
    expect(parseFileLocation(new URLSearchParams('dir=/a//b/&file='))).toEqual({
      directory: ['a', 'b'],
      file: null,
    });
  });

  it('remembers the last place', () => {
    expect(rememberedFileLocation().toString()).toBe('');

    rememberFileLocation({ directory: ['ModConfig'], file: 'x.json' });

    expect(rememberedFileLocation().toString()).toBe('dir=ModConfig&file=x.json');
  });
});
