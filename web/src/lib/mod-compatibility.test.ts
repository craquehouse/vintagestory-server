import { describe, it, expect } from 'vitest';
import {
  formatGameVersions,
  releaseCompatibility,
  selectedReleaseCompatibility,
} from './mod-compatibility';
import type { ModCompatibility } from '@/api/types';

const release = (version: string, gameVersions: string[]) => ({ version, gameVersions });

describe('formatGameVersions', () => {
  it('lists up to three versions, oldest first', () => {
    expect(formatGameVersions([])).toBe('');
    expect(formatGameVersions(['1.21.1', '1.21.0'])).toBe('1.21.0, 1.21.1');
  });

  it('shows the lowest and the highest of more than three, whatever their order', () => {
    expect(formatGameVersions(['1.21.3', '1.9.0', '1.21.10', '1.20.4'])).toBe('1.9.0 - 1.21.10');
  });
});

// The same cases as check_compatibility in api/src/vintagestory_api/services/mod_api.py
describe('releaseCompatibility', () => {
  it.each([
    ['an exact tag', ['1.21.0', '1.21.3'], '1.21.3', 'compatible'],
    ['an exact tag, with a v prefix on the server version', ['1.21.3'], 'v1.21.3', 'compatible'],
    ['a tag of the same minor version', ['1.21.0'], '1.21.3', 'not_verified'],
    ['a major.minor tag', ['1.21'], '1.21.3', 'not_verified'],
    ['only other minor versions', ['1.20.4', '1.2.1'], '1.21.3', 'incompatible'],
    ['a minor version that only starts the same', ['1.210.0'], '1.21.3', 'incompatible'],
    ['no tags', [], '1.21.3', 'not_verified'],
    ['a server version without a major.minor', ['1.21.3'], 'nightly', 'not_verified'],
    ['no server installed', ['1.21.3'], 'unknown', 'not_verified'],
    ['no server version', ['1.21.3'], null, 'not_verified'],
  ])('%s', (_label, tags, game, status) => {
    expect(releaseCompatibility(release('1.0.0', tags), game).status).toBe(status);
  });

  it('names the release, its game versions and the server version', () => {
    expect(releaseCompatibility(release('1.0.0', ['1.19.8', '1.19.0']), '1.21.3').message).toBe(
      'Version 1.0.0 is tagged for 1.19.0, 1.19.8, not 1.21.3.'
    );
  });
});

describe('selectedReleaseCompatibility', () => {
  const evaluated: ModCompatibility = {
    status: 'compatible',
    gameVersion: '1.21.3',
    modVersion: '2.0.0',
    message: 'From the API',
    latestSupportedGameVersion: '1.21.3',
  };

  it('uses the verdict of the API for the version it evaluated', () => {
    expect(selectedReleaseCompatibility('2.0.0', release('2.0.0', []), evaluated)).toEqual({
      status: 'compatible',
      message: 'From the API',
    });
  });

  it('judges any other version by its own tags', () => {
    expect(
      selectedReleaseCompatibility('1.0.0', release('1.0.0', ['1.19.0']), evaluated).status
    ).toBe('incompatible');
  });
});
