/**
 * Story 33.6: the server build's names, labels and Stratum's version order.
 */

import { describe, expect, it } from 'vitest';
import {
  BUILD_NAMES,
  buildOfVersion,
  buildVersionLabel,
  compareStratumVersions,
  installedBuildLabel,
  isStratumVersion,
  stratumReleaseUrl,
} from './server-build';

describe('isStratumVersion', () => {
  it.each(['1.22.7-stratum.3', '1.22.7-stratum.3.1', '1.22.7-stratum.4-indev.2'])(
    'reads %s as Stratum',
    (version) => {
      expect(isStratumVersion(version)).toBe(true);
      expect(buildOfVersion(version)).toBe('stratum');
    }
  );

  it.each(['1.22.7', '1.22.8-rc.1', '1.22.0-pre.1', 'stable', 'v1.22.7-stratum.3', ''])(
    'reads %j as Vintage Story',
    (version) => {
      expect(isStratumVersion(version)).toBe(false);
      expect(buildOfVersion(version)).toBe('vanilla');
    }
  );
});

describe('installedBuildLabel', () => {
  it('names Stratum with its base game version (ADR-5 decision 5)', () => {
    expect(
      installedBuildLabel({ build: 'stratum', buildVersion: '1.22.7-stratum.3', version: '1.22.7' })
    ).toBe('Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)');
  });

  it('shows the game version alone for Vintage Story, as before', () => {
    expect(
      installedBuildLabel({ build: 'vanilla', buildVersion: '1.22.7', version: '1.22.7' })
    ).toBe('1.22.7');
  });

  it('shows the version when the build is not known', () => {
    expect(installedBuildLabel({ build: null, buildVersion: null, version: '1.22.7' })).toBe(
      '1.22.7'
    );
    expect(installedBuildLabel({ build: null, buildVersion: null, version: null })).toBeNull();
  });
});

describe('buildVersionLabel and names', () => {
  it('names a version to install', () => {
    expect(buildVersionLabel('stratum', '1.22.7-stratum.4')).toBe('Stratum 1.22.7-stratum.4');
    expect(buildVersionLabel('vanilla', '1.22.8')).toBe('1.22.8');
    expect(BUILD_NAMES).toEqual({ vanilla: 'Vintage Story', stratum: 'Stratum' });
  });

  it('links a Stratum release on GitHub', () => {
    expect(stratumReleaseUrl('1.22.7-stratum.3')).toBe(
      'https://github.com/StratumServer/Stratum/releases/tag/v1.22.7-stratum.3'
    );
  });
});

describe('compareStratumVersions', () => {
  it.each([
    ['1.22.7-stratum.4', '1.22.7-stratum.3', 1],
    ['1.22.7-stratum.10', '1.22.7-stratum.9', 1],
    ['1.22.7-stratum.3.1', '1.22.7-stratum.3', 1],
    ['1.22.7-stratum.3', '1.22.7-stratum.3-indev.5', 1],
    ['1.22.7-stratum.3-indev.2', '1.22.7-stratum.3-indev.1', 1],
    ['1.22.1-stratum.9', '1.22.7-stratum.1', -1],
    ['1.22.7-stratum.3', '1.22.7-stratum.3', 0],
  ])('by numbers, %s against %s is %i', (a, b, expected) => {
    expect(compareStratumVersions(a, b)).toBe(expected);
  });

  it('follows the API list when both are in it (an indev published after its release)', () => {
    // Newest first, as GET /versions?build=stratum answers (Story 33.5)
    const order = ['1.22.7-stratum.2-indev.2', '1.22.7-stratum.2', '1.22.7-stratum.1'];
    expect(compareStratumVersions('1.22.7-stratum.2-indev.2', '1.22.7-stratum.2', order)).toBe(1);
    expect(compareStratumVersions('1.22.7-stratum.1', '1.22.7-stratum.2', order)).toBe(-1);
  });

  it('falls back to the numbers when one is not in the list', () => {
    const order = ['1.22.7-stratum.2'];
    expect(compareStratumVersions('1.22.7-stratum.3', '1.22.7-stratum.2', order)).toBe(1);
  });
});
