/** Story 34.6: reading a picked modpack file. */

import { describe, it, expect } from 'vitest';
import {
  ModpackFileError,
  packSettingText,
  previewedAgainText,
  readModpackFile,
} from './modpack-file';

describe('readModpackFile', () => {
  it('reads one JSON object', async () => {
    const file = new File(['{"name":"Friends","mods":[]}'], 'friends.json');
    const picked = await readModpackFile(file);
    expect(picked.file).toBe(file);
    expect(picked.pack).toEqual({ name: 'Friends', mods: [] });
  });

  it('refuses a file that is not JSON', async () => {
    const error = await readModpackFile(new File(['name: x'], 'pack.yaml')).catch((e) => e);
    expect(error).toBeInstanceOf(ModpackFileError);
    expect(error.message).toBe(
      'pack.yaml is not a JSON file, so it is not a RiftLauncher modpack.'
    );
  });

  it.each([['[1]'], ['"text"'], ['null'], ['3']])(
    'refuses JSON that is not an object: %s',
    async (text) => {
      const error = await readModpackFile(new File([text], 'p.json')).catch((e) => e);
      expect(error).toBeInstanceOf(ModpackFileError);
      expect(error.message).toBe(
        'p.json is JSON but not a RiftLauncher modpack, which is one JSON object.'
      );
    }
  );

  it('refuses a file over 8 MiB before reading it', async () => {
    const big = new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'big.json');
    const error = await readModpackFile(big).catch((e) => e);
    expect(error).toBeInstanceOf(ModpackFileError);
    expect(error.message).toBe('big.json is 8.0 MiB; a modpack is at most 8.0 MiB.');
  });
});

describe('packSettingText', () => {
  const pack = {
    settings: { 'a.json': { sha256: 'x', text: '{"a":1}' }, 'b.json': { text: 3 }, 'c.json': null },
  };

  it('gives the text of a key', () => {
    expect(packSettingText(pack, 'a.json')).toBe('{"a":1}');
  });

  it.each(['b.json', 'c.json', 'missing.json'])('gives null without a text: %s', (key) => {
    expect(packSettingText(pack, key)).toBeNull();
  });

  it.each([{}, { settings: [] }, { settings: 'x' }, { settings: null }])(
    'gives null without a settings object: %j',
    (odd) => {
      expect(packSettingText(odd, 'a.json')).toBeNull();
    }
  );
});

describe('previewedAgainText', () => {
  const next = 'check the changes and import again';

  it('says it is previewing again while the preview reads', () => {
    expect(previewedAgainText({ isFetching: true, isError: false }, next)).toBe(
      'Previewing again…'
    );
  });

  it('says previewing again failed after a failure', () => {
    expect(previewedAgainText({ isFetching: false, isError: true }, next)).toBe(
      'Previewing again failed.'
    );
  });

  it('says what to do once the preview answered again', () => {
    expect(previewedAgainText({ isFetching: false, isError: false }, next)).toBe(
      'It was previewed again: check the changes and import again.'
    );
  });
});
