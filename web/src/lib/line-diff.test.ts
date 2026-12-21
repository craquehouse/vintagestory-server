/** Story 34.6: the settings files' line diff. */

import { describe, it, expect } from 'vitest';
import { MAX_DIFF_CELLS, lineDiff, splitLines, withContext } from './line-diff';

describe('splitLines', () => {
  it.each([
    ['', []],
    ['a', ['a']],
    ['a\n', ['a']],
    ['a\nb', ['a', 'b']],
    ['a\r\nb\r\n', ['a', 'b']],
    ['a\n\nb', ['a', '', 'b']],
  ])('%j', (text, lines) => {
    expect(splitLines(text)).toEqual(lines);
  });
});

describe('lineDiff', () => {
  it('marks nothing in equal texts', () => {
    expect(lineDiff('a\nb\n', 'a\nb')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'same', text: 'b' },
    ]);
  });

  it('shows a changed line as removed then added', () => {
    expect(lineDiff('{\n  "a": 1,\n  "b": 2\n}', '{\n  "a": 1,\n  "b": 3\n}')).toEqual([
      { kind: 'same', text: '{' },
      { kind: 'same', text: '  "a": 1,' },
      { kind: 'removed', text: '  "b": 2' },
      { kind: 'added', text: '  "b": 3' },
      { kind: 'same', text: '}' },
    ]);
  });

  it('finds lines added and removed in the middle', () => {
    expect(lineDiff('a\nb\nc\nd', 'a\nx\nc\nd\ne')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'removed', text: 'b' },
      { kind: 'added', text: 'x' },
      { kind: 'same', text: 'c' },
      { kind: 'same', text: 'd' },
      { kind: 'added', text: 'e' },
    ]);
  });

  it('adds every line to an empty file', () => {
    expect(lineDiff('', 'a\nb')).toEqual([
      { kind: 'added', text: 'a' },
      { kind: 'added', text: 'b' },
    ]);
  });

  it('keeps the longest common lines', () => {
    const diff = lineDiff('a\nb\nc\na\nb\nb\na', 'c\nb\na\nb\na\nc') ?? [];
    expect(diff.filter((l) => l.kind === 'same')).toHaveLength(4);
    expect(diff.filter((l) => l.kind !== 'added').map((l) => l.text)).toEqual(
      'a\nb\nc\na\nb\nb\na'.split('\n')
    );
    expect(diff.filter((l) => l.kind !== 'removed').map((l) => l.text)).toEqual(
      'c\nb\na\nb\na\nc'.split('\n')
    );
  });

  it('gives up on changed parts too large to compare', () => {
    const side = Math.ceil(Math.sqrt(MAX_DIFF_CELLS)) + 1;
    const before = Array.from({ length: side }, (_, i) => `a${i}`).join('\n');
    const after = Array.from({ length: side }, (_, i) => `b${i}`).join('\n');
    expect(lineDiff(before, after)).toBeNull();
  });

  it('compares a large file with a small change, past the common start and end', () => {
    const lines = Array.from({ length: 50_000 }, (_, i) => `line ${i}`);
    const changed = [...lines];
    changed[25_000] = 'changed';
    const diff = lineDiff(lines.join('\n'), changed.join('\n'));
    expect(diff?.filter((l) => l.kind !== 'same')).toEqual([
      { kind: 'removed', text: 'line 25000' },
      { kind: 'added', text: 'changed' },
    ]);
  });
});

describe('withContext', () => {
  it('keeps the changes with two lines around them and gaps for the rest', () => {
    const before = Array.from({ length: 12 }, (_, i) => `l${i}`).join('\n');
    const after = before.replace('l6', 'six');
    expect(withContext(lineDiff(before, after) ?? [])).toEqual([
      { kind: 'gap', count: 4 },
      { kind: 'same', text: 'l4' },
      { kind: 'same', text: 'l5' },
      { kind: 'removed', text: 'l6' },
      { kind: 'added', text: 'six' },
      { kind: 'same', text: 'l7' },
      { kind: 'same', text: 'l8' },
      { kind: 'gap', count: 3 },
    ]);
  });

  it('is one gap when nothing changed', () => {
    expect(withContext(lineDiff('a\nb', 'a\nb') ?? [])).toEqual([{ kind: 'gap', count: 2 }]);
  });
});
