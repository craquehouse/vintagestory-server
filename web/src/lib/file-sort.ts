/**
 * The file manager's order (Story 29.1, Epic 29 ADR-2).
 *
 * Name (case-insensitive, numbers in number order) or last modified, ascending or
 * descending; folders stay above files, each group sorted by the same rule. The choice is
 * remembered in this browser only.
 */

export type FileSortColumn = 'name' | 'modified';
export type FileSortDirection = 'asc' | 'desc';

export interface FileSort {
  column: FileSortColumn;
  direction: FileSortDirection;
}

export const DEFAULT_FILE_SORT: FileSort = { column: 'name', direction: 'asc' };

/** What `sortFileItems` needs of an item. */
export interface SortableFileItem {
  name: string;
  type: 'file' | 'directory';
  /** ISO 8601; missing when the API could not read the time */
  modified?: string;
}

const STORAGE_KEY = 'vsm.fileManagerSort';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function byName(a: SortableFileItem, b: SortableFileItem): number {
  // Equal but for case: a fixed order, so the list never shuffles
  return collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

function time(item: SortableFileItem): number | null {
  if (!item.modified) return null;
  const value = Date.parse(item.modified);
  return Number.isNaN(value) ? null : value;
}

/** The items in the chosen order, folders first; a new array. */
export function sortFileItems<T extends SortableFileItem>(items: T[], sort: FileSort): T[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  const compare = (a: T, b: T): number => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    if (sort.column === 'modified') {
      const ta = time(a);
      const tb = time(b);
      // An item without a time goes after the others, in either direction
      if (ta === null || tb === null) {
        if (ta !== tb) return ta === null ? 1 : -1;
      } else if (ta !== tb) {
        return (ta - tb) * sign;
      }
      return byName(a, b);
    }
    return byName(a, b) * sign;
  };
  return [...items].sort(compare);
}

function isFileSort(value: unknown): value is FileSort {
  if (typeof value !== 'object' || value === null) return false;
  const { column, direction } = value as Record<string, unknown>;
  return (
    (column === 'name' || column === 'modified') && (direction === 'asc' || direction === 'desc')
  );
}

/** The sort remembered in this browser, or the default. */
export function loadFileSort(): FileSort {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === null) return DEFAULT_FILE_SORT;
    const parsed: unknown = JSON.parse(stored);
    return isFileSort(parsed) ? parsed : DEFAULT_FILE_SORT;
  } catch {
    return DEFAULT_FILE_SORT;
  }
}

/** Remember the sort in this browser; storage that cannot be written is ignored. */
export function saveFileSort(sort: FileSort): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sort));
  } catch {
    // Private windows and blocked storage: the sort still applies until the page closes
  }
}
