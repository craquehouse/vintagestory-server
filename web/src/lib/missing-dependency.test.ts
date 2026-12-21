/** Story 34.6: a missing dependency in a sentence. */

import { describe, it, expect } from 'vitest';
import { missingDependencyText } from './missing-dependency';

describe('missingDependencyText', () => {
  it.each([
    ['1.0.0', 'missing', 'carryon needs carryonlib 1.0.0, which is not installed.'],
    ['*', 'missing', 'carryon needs carryonlib, which is not installed.'],
    ['', 'disabled', 'carryon needs carryonlib, which is disabled.'],
  ] as const)('version %j, %s', (version, status, text) => {
    expect(
      missingDependencyText({ modid: 'carryonlib', version, requiredBy: 'carryon', status })
    ).toBe(text);
  });
});
