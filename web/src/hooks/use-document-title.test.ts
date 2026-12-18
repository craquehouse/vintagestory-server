import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { documentTitle, useDocumentTitle } from './use-document-title';

describe('useDocumentTitle', () => {
  it.each([
    ['/', 'Dashboard'],
    ['/game-server/version', 'Version'],
    ['/game-server/worlds', 'Worlds'],
    ['/game-server/settings', 'Game Settings'],
    ['/game-server/files', 'Config Files'],
    ['/game-server/mods', 'Mods'],
    ['/game-server/mods/installed', 'Mods'],
    ['/game-server/mods/browse', 'Mods'],
    ['/game-server/mods/browse/some-mod', 'Mod Details'],
    ['/game-server/players', 'Players'],
    ['/game-server/console', 'Console'],
    ['/game-server/console/', 'Console'],
    ['/config', 'VSManager'],
  ])('names %s "%s"', (pathname, page) => {
    expect(documentTitle(pathname)).toBe(`${page} — VintageStory Server Manager`);
  });

  it('uses the app name alone for an unknown route', () => {
    expect(documentTitle('/nowhere')).toBe('VintageStory Server Manager');
  });

  it('follows the route', () => {
    const { rerender } = renderHook(({ path }) => useDocumentTitle(path), {
      initialProps: { path: '/' },
    });
    expect(document.title).toBe('Dashboard — VintageStory Server Manager');

    rerender({ path: '/game-server/mods/installed' });
    expect(document.title).toBe('Mods — VintageStory Server Manager');
  });
});
