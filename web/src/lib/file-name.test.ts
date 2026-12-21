import { describe, expect, it } from 'vitest';
import { safeFileName } from './file-name';

describe('safeFileName (Story 34.5 review)', () => {
  it('keeps an ordinary name, spaces and Unicode included', () => {
    expect(safeFileName('Café (Server).json')).toBe('Café (Server).json');
  });

  it('replaces path separators, so the name cannot name a folder', () => {
    expect(safeFileName('a/b\\c.json')).toBe('a_b_c.json');
    expect(safeFileName('../../etc/passwd')).toBe('_.._etc_passwd');
  });

  it('replaces control characters, C0, DEL and C1', () => {
    expect(safeFileName('a\u0000b\nc\u007fd\u0085e.json')).toBe('a_b_c_d_e.json');
  });

  it('trims leading and trailing dots and spaces', () => {
    expect(safeFileName(' .hidden.json. ')).toBe('hidden.json');
  });

  it('gives null when nothing is left', () => {
    expect(safeFileName('')).toBeNull();
    expect(safeFileName('..')).toBeNull();
    expect(safeFileName(' . ')).toBeNull();
  });
});
