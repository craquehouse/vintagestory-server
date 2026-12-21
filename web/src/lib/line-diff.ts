/**
 * A line diff for the modpack import's settings files (Story 34.6): what the pack's text
 * changes in the file on disk. The longest common subsequence of the two line lists, with
 * the lines both files start and end with taken off first, so the usual small change to a
 * large config file costs little. Above `MAX_DIFF_CELLS` the diff is not computed.
 */

export type DiffLineKind = 'same' | 'removed' | 'added';

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

/** A run of unchanged lines left out of the shown diff. */
export interface DiffGap {
  kind: 'gap';
  count: number;
}

/** The most lines-times-lines of the changed middle the diff compares (4 million). */
export const MAX_DIFF_CELLS = 4_000_000;

/** The text's lines; a final newline does not start another line. */
export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split(/\r\n|\n|\r/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * The lines of `before` and `after`, each `same`, `removed` (only in `before`) or `added`
 * (only in `after`), in order; null when the changed parts are too large to compare.
 */
export function lineDiff(before: string, after: string): DiffLine[] | null {
  const a = splitLines(before);
  const b = splitLines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  if (n * m > MAX_DIFF_CELLS) return null;

  // lengths[i][j]: the common subsequence of a[start+i..endA) and b[start+j..endB)
  const width = m + 1;
  const lengths = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lengths[i * width + j] =
        a[start + i] === b[start + j]
          ? lengths[(i + 1) * width + j + 1] + 1
          : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
  }

  const lines: DiffLine[] = a.slice(0, start).map((text) => ({ kind: 'same', text }));
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      lines.push({ kind: 'same', text: a[start + i] });
      i++;
      j++;
    } else if (i < n && (j === m || lengths[(i + 1) * width + j] >= lengths[i * width + j + 1])) {
      // A removed line before the line that replaces it
      lines.push({ kind: 'removed', text: a[start + i] });
      i++;
    } else {
      lines.push({ kind: 'added', text: b[start + j] });
      j++;
    }
  }
  for (const text of a.slice(endA)) lines.push({ kind: 'same', text });
  return lines;
}

/**
 * The diff as shown: every change with `context` unchanged lines around it; longer runs of
 * unchanged lines become a gap.
 */
export function withContext(lines: DiffLine[], context = 2): (DiffLine | DiffGap)[] {
  const near = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, index) => {
    if (line.kind === 'same') return;
    for (
      let k = Math.max(0, index - context);
      k <= Math.min(lines.length - 1, index + context);
      k++
    ) {
      near[k] = true;
    }
  });
  const shown: (DiffLine | DiffGap)[] = [];
  let gap = 0;
  lines.forEach((line, index) => {
    if (near[index]) {
      if (gap > 0) shown.push({ kind: 'gap', count: gap });
      gap = 0;
      shown.push(line);
    } else {
      gap++;
    }
  });
  if (gap > 0) shown.push({ kind: 'gap', count: gap });
  return shown;
}
