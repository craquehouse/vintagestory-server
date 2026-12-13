import { describe, it, expect } from 'vitest';
import { adminOnlyNote } from './admin-only-note';

describe('adminOnlyNote', () => {
  it('says nothing to an Admin key', () => {
    expect(
      adminOnlyNote({ isAdmin: true, isKnown: true, isError: false }, 'change mods')
    ).toBeNull();
  });

  it('keeps quiet for an Admin whose role refetch failed', () => {
    expect(
      adminOnlyNote({ isAdmin: true, isKnown: true, isError: true }, 'change mods')
    ).toBeNull();
  });

  it('says nothing while the role loads', () => {
    expect(
      adminOnlyNote({ isAdmin: false, isKnown: false, isError: false }, 'change mods')
    ).toBeNull();
  });

  it('names what only an Admin key can do', () => {
    expect(adminOnlyNote({ isAdmin: false, isKnown: true, isError: false }, 'change mods')).toBe(
      'Only an Admin key can change mods.'
    );
  });

  it('says the role could not be checked when it failed to load', () => {
    expect(adminOnlyNote({ isAdmin: false, isKnown: false, isError: true }, 'change mods')).toBe(
      "Could not check this key's role; only an Admin key can change mods."
    );
  });
});
