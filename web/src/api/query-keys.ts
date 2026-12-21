/**
 * Centralized query key definitions for TanStack Query.
 *
 * Using a structured object for query keys provides:
 * - Type safety for cache invalidation
 * - Consistent key patterns across the application
 * - Easy refactoring when endpoints change
 */

export const queryKeys = {
  auth: {
    me: ['auth', 'me'] as const,
  },
  mods: {
    all: ['mods'] as const,
    detail: (slug: string) => ['mods', slug] as const,
    // Story 16.3: the Installed list asks about the installed release (`version`); the
    // detail page key (no version) is unchanged
    lookup: (slug: string, version?: string) =>
      version === undefined
        ? (['mods', 'lookup', slug] as const)
        : (['mods', 'lookup', slug, { version }] as const),
    browse: (params: {
      page?: number;
      pageSize?: number;
      sort?: string;
      search?: string;
      version?: string; // VSS-vth: Game version filter
      // VSS-y7u: Server-side filters
      side?: string;
      modType?: string;
      tags?: string[];
    }) => ['mods', 'browse', params] as const,
    // VSS-vth: Game versions for mod filtering
    gameVersions: ['mods', 'gameversions'] as const,
    // VSS-y7u: Mod tags for filtering
    tags: ['mods', 'tags'] as const,
    // Story 14.3: update status. '@' cannot appear in a mod ID, so this key
    // cannot collide with detail(slug).
    updateStatus: ['mods', '@updates'] as const,
    // Story 24.6: Admin only; under 'mods', so a mods invalidation refreshes it
    unusedFiles: ['mods', '@unused-files'] as const,
    // Story 34.6: a picked modpack previewed against the active world or an empty one; `pick`
    // counts the files picked, since the file itself cannot be a key. Four long, so the
    // detail invalidation and invalidateInstalledMods (exact) leave it alone
    modpackImportPreview: (against: string, pick: number) =>
      ['mods', '@modpack-import', against, pick] as const,
    modpackImportPreviews: ['mods', '@modpack-import'] as const,
    // Every comparison with another world (`compare` below), for a change to the active list
    comparisons: ['mods', '@compare'] as const,
    // Story 32.6: the active world's mods compared with another world's. Three long, so the
    // detail invalidation and invalidateInstalledMods (exact) leave it alone
    compare: (from: string) => ['mods', '@compare', from] as const,
    // Story 34.5: what a modpack export would hold. Three long, like compare
    modpackPreview: (variant: string) => ['mods', '@modpack-preview', variant] as const,
    // Every variant's, for a change that alters them all (the public address)
    modpackPreviews: ['mods', '@modpack-preview'] as const,
  },
  server: {
    status: ['server', 'status'] as const,
    installStatus: ['server', 'install', 'status'] as const,
  },
  config: {
    // Directory listing - supports optional directory param for nested browsing (Story 9.7)
    directories: (directory?: string) =>
      directory
        ? (['config', 'directories', directory] as const)
        : (['config', 'directories'] as const),
    // File listing - supports optional directory param (Story 9.7)
    files: (directory?: string) =>
      directory ? (['config', 'files', directory] as const) : (['config', 'files'] as const),
    file: (name: string) => ['config', 'files', 'content', name] as const,
    // Check of an edited text against the file's parser rule (Story 23.5)
    check: (name: string, text: string) => ['config', 'files', 'check', name, text] as const,
    // Earlier versions of a file (Story 23.7). A revision never changes and its key is under
    // the history's, so invalidate the history with `exact: true`
    history: (name: string) => ['config', 'history', name] as const,
    revision: (name: string, revision: string) =>
      ['config', 'history', name, 'revision', revision] as const,
    // Game settings (Story 6.4)
    game: ['config', 'game'] as const,
    // serverconfig.json path check (Story 25.2); under `game`, so invalidating the game
    // settings refetches it too
    gamePaths: ['config', 'game', 'paths'] as const,
    // API settings (Story 6.4)
    api: ['config', 'api'] as const,
  },
  console: {
    logs: ['console', 'logs'] as const,
  },
  // Epic 27: the game's player lists; invalidating `all` refetches every one
  players: {
    all: ['players'] as const,
    known: ['players', 'known'] as const,
    whitelist: ['players', 'whitelist'] as const,
    bans: ['players', 'bans'] as const,
  },
  // Epic 30: the manager's own records. Not under `players`: a whitelist or ban change
  // waits for what it invalidates, and it changes neither of these
  playerRecords: {
    history: ['player-records', 'history'] as const,
    notes: ['player-records', 'notes'] as const,
  },
  jobs: {
    all: ['jobs'] as const,
  },
  // Story 13.2: Version management
  versions: {
    all: (channel?: string) =>
      channel ? (['versions', channel] as const) : (['versions'] as const),
    detail: (version: string) => ['versions', 'detail', version] as const,
    // Story 33.6: Stratum's releases (`?build=stratum`), under the prefix an install invalidates
    stratum: (channel?: string) =>
      channel
        ? (['versions', 'build', 'stratum', channel] as const)
        : (['versions', 'build', 'stratum'] as const),
  },
  // Story 12.4: Dashboard metrics
  metrics: {
    current: ['metrics', 'current'] as const,
    history: (minutes?: number) =>
      minutes !== undefined
        ? (['metrics', 'history', minutes] as const)
        : (['metrics', 'history'] as const),
  },
  // Epic 31: the worlds list; a switch resets every other query (useRefreshOnWorldChange)
  worlds: {
    all: ['worlds'] as const,
  },
  // Story 32.5: the installed game's play styles and world options, and the primary's values;
  // `forWorld` adds one world's own values (`?world=`). Invalidating `all` refetches both
  worldOptions: {
    all: ['world-options'] as const,
    forWorld: (worldId: string) => ['world-options', { world: worldId }] as const,
  },
  // Story 33.3: the settings one world's worldgen mods recommend (`?world=`)
  worldgenRecommendations: {
    all: ['worldgen-recommendations'] as const,
    forWorld: (worldId: string) => ['worldgen-recommendations', { world: worldId }] as const,
  },
  // VSS-c9o: Debug logging toggle
  debug: {
    status: ['debug', 'status'] as const,
  },
};
