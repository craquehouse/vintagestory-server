/**
 * The browser tab's title, per route: "Mods — VintageStory Server Manager".
 */

import { useEffect } from 'react';
import { matchPath } from 'react-router';

/** The title of a route with no name of its own; the same as in index.html. */
export const APP_TITLE = 'VintageStory Server Manager';

/** Route patterns and their page names; the first match wins. */
const PAGE_TITLES: readonly (readonly [pattern: string, title: string])[] = [
  ['/', 'Dashboard'],
  ['/game-server/version', 'Version'],
  ['/game-server/worlds', 'Worlds'],
  ['/game-server/settings', 'Game Settings'],
  ['/game-server/files', 'Config Files'],
  ['/game-server/mods/browse/:slug', 'Mod Details'],
  ['/game-server/mods/*', 'Mods'],
  ['/game-server/players', 'Players'],
  ['/game-server/console', 'Console'],
  ['/config', 'VSManager'],
];

export function documentTitle(pathname: string): string {
  const page = PAGE_TITLES.find(([pattern]) => matchPath(pattern, pathname) !== null);
  return page ? `${page[1]} — ${APP_TITLE}` : APP_TITLE;
}

/** Keep `document.title` on the page at `pathname`. Call it once, in the layout. */
export function useDocumentTitle(pathname: string): void {
  useEffect(() => {
    document.title = documentTitle(pathname);
  }, [pathname]);
}
