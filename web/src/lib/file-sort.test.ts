import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  DEFAULT_FILE_SORT,
  loadFileSort,
  saveFileSort,
  sortFileItems,
  type SortableFileItem,
} from './file-sort';

// Story 29.1: the file manager's order (Epic 29 ADR-2)

const ITEMS: SortableFileItem[] = [
  { name: 'zeta.json', type: 'file', modified: '2026-11-01T10:00:00+00:00' },
  { name: 'Alpha.json', type: 'file', modified: '2026-11-20T10:00:00+00:00' },
  { name: 'mods', type: 'directory', modified: '2026-10-01T00:00:00+00:00' },
  { name: 'beta10.json', type: 'file', modified: '2026-11-10T10:00:00+00:00' },
  { name: 'beta2.json', type: 'file' },
  { name: 'Logs', type: 'directory', modified: '2026-11-25T00:00:00+00:00' },
];

const names = (items: SortableFileItem[]) => items.map((i) => i.name);

describe('sortFileItems', () => {
  it('sorts by name A to Z by default, folders first, ignoring case, numbers in order', () => {
    expect(names(sortFileItems(ITEMS, DEFAULT_FILE_SORT))).toEqual([
      'Logs',
      'mods',
      'Alpha.json',
      'beta2.json',
      'beta10.json',
      'zeta.json',
    ]);
  });

  it('sorts by name Z to A, folders still first', () => {
    expect(names(sortFileItems(ITEMS, { column: 'name', direction: 'desc' }))).toEqual([
      'mods',
      'Logs',
      'zeta.json',
      'beta10.json',
      'beta2.json',
      'Alpha.json',
    ]);
  });

  it('sorts by last modified, newest first, an item without a time last', () => {
    expect(names(sortFileItems(ITEMS, { column: 'modified', direction: 'desc' }))).toEqual([
      'Logs',
      'mods',
      'Alpha.json',
      'beta10.json',
      'zeta.json',
      'beta2.json',
    ]);
  });

  it('sorts by last modified, oldest first, an item without a time still last', () => {
    expect(names(sortFileItems(ITEMS, { column: 'modified', direction: 'asc' }))).toEqual([
      'mods',
      'Logs',
      'zeta.json',
      'beta10.json',
      'Alpha.json',
      'beta2.json',
    ]);
  });

  it('breaks equal times and names equal but for case by name, always the same way', () => {
    const same = '2026-11-01T10:00:00+00:00';
    const items: SortableFileItem[] = [
      { name: 'b.json', type: 'file', modified: same },
      { name: 'A.json', type: 'file', modified: same },
      { name: 'a.json', type: 'file', modified: same },
    ];

    expect(names(sortFileItems(items, { column: 'modified', direction: 'asc' }))).toEqual([
      'A.json',
      'a.json',
      'b.json',
    ]);
    expect(names(sortFileItems(items, { column: 'name', direction: 'asc' }))).toEqual([
      'A.json',
      'a.json',
      'b.json',
    ]);
  });

  it('does not change the list it is given', () => {
    const before = names(ITEMS);
    sortFileItems(ITEMS, { column: 'name', direction: 'desc' });
    expect(names(ITEMS)).toEqual(before);
  });
});

describe('the remembered sort', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('is the default until one is saved', () => {
    expect(loadFileSort()).toEqual(DEFAULT_FILE_SORT);
  });

  it('comes back as saved', () => {
    saveFileSort({ column: 'modified', direction: 'desc' });
    expect(loadFileSort()).toEqual({ column: 'modified', direction: 'desc' });
  });

  it('falls back to the default for something else stored', () => {
    window.localStorage.setItem('vsm.fileManagerSort', '{"column":"size","direction":"up"}');
    expect(loadFileSort()).toEqual(DEFAULT_FILE_SORT);
    window.localStorage.setItem('vsm.fileManagerSort', 'not json');
    expect(loadFileSort()).toEqual(DEFAULT_FILE_SORT);
  });

  it('works without storage', () => {
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    expect(() => saveFileSort({ column: 'modified', direction: 'asc' })).not.toThrow();
    expect(loadFileSort()).toEqual(DEFAULT_FILE_SORT);
  });
});
