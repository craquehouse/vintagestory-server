import { describe, it, expect } from 'vitest';
import { formatGameVersions, installCompatibility } from './mod-compatibility';
import type { ModCompatibility, ModRelease, ReleaseCompatibility } from '@/api/types';

describe('formatGameVersions', () => {
  it('lists up to three versions, oldest first', () => {
    expect(formatGameVersions([])).toBe('');
    expect(formatGameVersions(['1.21.1', '1.21.0'])).toBe('1.21.0, 1.21.1');
  });

  it('shows the lowest and the highest of more than three, whatever their order', () => {
    expect(formatGameVersions(['1.21.3', '1.9.0', '1.21.10', '1.20.4'])).toBe('1.9.0 - 1.21.10');
  });
});

describe('installCompatibility', () => {
  const COMPATIBLE: ReleaseCompatibility = { status: 'compatible', message: null };
  const INCOMPATIBLE: ReleaseCompatibility = { status: 'incompatible', message: 'Too old' };

  const release = (
    version: string,
    compatibility: ReleaseCompatibility,
    fields: Partial<ModRelease> = {}
  ): ModRelease => ({
    version,
    filename: `mymod_${version}.zip`,
    fileId: 1,
    downloads: 1,
    gameVersions: [],
    created: '2026-01-01 00:00:00',
    changelog: null,
    modidstr: 'mymod',
    compatibility,
    ...fields,
  });

  /** The lookup's answer; its own verdict describes 2.0.0. */
  const entry = (releases: ModRelease[]) => {
    const compatibility: ModCompatibility = {
      status: 'compatible',
      gameVersion: '1.21.3',
      modVersion: '2.0.0',
      message: 'From the lookup',
      latestSupportedGameVersion: '1.21.3',
    };
    return { installModId: 'mymod', releases, compatibility };
  };

  it('is the verdict of the release that is installed', () => {
    const mod = entry([release('2.0.0', COMPATIBLE), release('1.0.0', INCOMPATIBLE)]);
    expect(installCompatibility(mod, '1.0.0')).toEqual(INCOMPATIBLE);
    expect(installCompatibility(mod, '2.0.0')).toEqual({ status: 'compatible' });
  });

  it('skips the same version of another mod ID, and an upload without a file', () => {
    const mod = entry([
      release('1.0.0', COMPATIBLE, { modidstr: 'othermod' }),
      release('1.0.0', COMPATIBLE, { fileId: null }),
      release('1.0.0', INCOMPATIBLE),
    ]);
    expect(installCompatibility(mod, '1.0.0')).toEqual(INCOMPATIBLE);
  });

  it("uses the lookup's verdict for an unlisted release only when it describes that version", () => {
    expect(installCompatibility(entry([]), '2.0.0')).toEqual({
      status: 'compatible',
      message: 'From the lookup',
    });
    expect(installCompatibility(entry([]), '1.0.0')).toEqual({ status: 'not_verified' });
  });

  it('is not verified, without an error, for an answer that lacks fields', () => {
    expect(installCompatibility({}, '1.0.0')).toEqual({ status: 'not_verified' });
    const { installModId, releases } = entry([release('2.0.0', COMPATIBLE)]);
    expect(installCompatibility({ installModId, releases }, '1.0.0')).toEqual({
      status: 'not_verified',
    });
  });

  it('is not verified while nothing is loaded or nothing can be installed', () => {
    expect(installCompatibility(undefined, undefined)).toEqual({ status: 'not_verified' });
    expect(installCompatibility(entry([]), null)).toEqual({ status: 'not_verified' });
  });
});
