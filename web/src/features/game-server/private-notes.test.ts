import { describe, it, expect } from 'vitest';
import type { PlayerNote } from '@/api/types';
import { changesNote, noteLength, normalizeNote } from './private-notes';

// Story 30.3: the note limit counts as the API does (Story 30.2)

const note = (text: string): PlayerNote => ({
  uid: 'u1',
  name: 'Ann',
  text,
  updatedAt: '2026-12-01T10:00:00Z',
});

describe('noteLength', () => {
  it.each([
    ['', 0],
    ['abc', 3],
    ['a\r\nb', 3],
    ['a\nb', 3],
    // One code point, two UTF-16 units
    ['🙂🙂', 2],
    // A family is five code points: three people and two joiners
    ['👨‍👩‍👧', 5],
  ])('%j has %i characters', (text, length) => {
    expect(noteLength(text)).toBe(length);
  });
});

describe('changesNote', () => {
  it('knows a new, a changed and a removed note', () => {
    expect(changesNote('a', undefined)).toBe(true);
    expect(changesNote('b', note('a'))).toBe(true);
    expect(changesNote(' \n', note('a'))).toBe(true);
  });

  it('knows when nothing changes', () => {
    expect(changesNote('a', note('a'))).toBe(false);
    expect(changesNote('a\r\nb', note('a\nb'))).toBe(false);
    expect(changesNote(' ', undefined)).toBe(false);
  });

  it('normalizes only Windows line endings', () => {
    expect(normalizeNote('a\r\n\tb\n ')).toBe('a\n\tb\n ');
  });
});
