import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  clearAllDrafts,
  clearDraft,
  getDraft,
  getDraftPaths,
  getStaleDraft,
  setDraft,
  subscribeToDrafts,
} from './config-drafts';

describe('config-drafts (Story 23.5)', () => {
  beforeEach(() => clearAllDrafts());

  it('returns a draft only for its version, without dropping it (review L-6)', () => {
    setDraft('x.json', { version: 'v1', text: 'draft' });

    expect(getDraft('x.json', 'v2')).toBeUndefined();
    expect(getDraft('x.json', 'v1')?.text).toBe('draft');
  });

  it('returns a stale draft only for another known version', () => {
    setDraft('x.json', { version: 'v1', text: 'draft' });

    expect(getStaleDraft('x.json', 'v2')?.text).toBe('draft');
    expect(getStaleDraft('x.json', 'v1')).toBeUndefined();
    expect(getStaleDraft('x.json', undefined)).toBeUndefined();
  });

  it('clears a draft of one version only when asked', () => {
    setDraft('x.json', { version: 'v1', text: 'draft' });

    clearDraft('x.json', 'v2');
    expect(getDraft('x.json', 'v1')).toBeDefined();

    clearDraft('x.json', 'v1');
    expect(getDraft('x.json', 'v1')).toBeUndefined();
  });

  it('lists the paths with a draft and tells subscribers when they change', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToDrafts(listener);

    setDraft('x.json', { version: 'v1', text: 'a' });
    const paths = getDraftPaths();
    expect([...paths]).toEqual(['x.json']);
    expect(listener).toHaveBeenCalledTimes(1);

    // Another keystroke in the same file is not a change of the paths
    setDraft('x.json', { version: 'v1', text: 'ab' });
    expect(getDraftPaths()).toBe(paths);
    expect(listener).toHaveBeenCalledTimes(1);

    clearDraft('x.json');
    expect(getDraftPaths().size).toBe(0);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });
});
