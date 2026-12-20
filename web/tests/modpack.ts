/**
 * Modpack previews and import answers as the API sends them (snake_case), for the Story 34.6
 * dialog tests.
 */

const side = (version: string, enabled = true, source = 'moddb') => ({
  filename: `x-${version}.zip`,
  version,
  enabled,
  source,
  source_url: null,
  asset_id: 1,
});

const lookup = (overrides: Record<string, unknown> = {}) => ({
  status: 'available',
  name: null,
  asset_id: 1,
  mod_id: null,
  compatibility: 'compatible',
  substitute: null,
  message: null,
  ...overrides,
});

/** A row as the API sends it; the tests change any field. */
type Raw = Record<string, unknown>;

const mod = (overrides: Raw): Raw => ({
  installed: null,
  direction: null,
  moddb: null,
  choosable: true,
  chosen: true,
  blocked_reason: null,
  ...overrides,
});

/** The file the tests pick: its settings texts are the diffs' pack side. */
export const PACK = {
  name: 'Friends',
  gameVersion: '1.21.6',
  mods: [
    { modid: 'alpha', version: '1.0.0' },
    { modid: 'gamma', version: '1.1.0' },
    { modid: 'delta', version: '3.0.0' },
    { modid: 'epsilon', version: '0.5.0' },
    { modid: 'zeta', version: '2.0.0' },
    { modid: 'eta', version: '1.0.0' },
  ],
  servers: [{ id: 's1', name: 'Home', host: 'play.example.org', port: 42420, lastLaunched: -1 }],
  settings: {
    'alpha/config.json': { sha256: 'a'.repeat(64), text: '{\n  "a": 1,\n  "b": 3\n}' },
    'new.json': { sha256: 'b'.repeat(64), text: '{"x": true}' },
  },
};

/** A preview against the active world with one row of every group. */
export function activePreview(overrides: Record<string, unknown> = {}) {
  return {
    against: 'active',
    world: 'main',
    pack: {
      name: 'Friends',
      game_version: '1.21.6',
      mod_count: 6,
      server_count: 1,
      setting_count: 2,
    },
    game_version: { pack: '1.21.6', installed: '1.22.7', comparison: 'older' },
    mods: [
      mod({
        modid: 'alpha',
        name: 'Alpha',
        change: 'added',
        pack_version: '1.0.0',
        moddb: lookup(),
      }),
      mod({
        modid: 'beta',
        name: 'Beta',
        change: 'removed',
        pack_version: null,
        installed: side('2.0.0'),
        chosen: false,
      }),
      mod({
        modid: 'delta',
        name: 'Delta',
        change: 'enabled',
        pack_version: '3.0.0',
        installed: side('3.0.0', false),
      }),
      mod({
        modid: 'epsilon',
        name: 'Epsilon',
        change: 'added',
        pack_version: '0.5.0',
        moddb: lookup({
          status: 'unavailable',
          substitute: { version: '0.6.4', compatibility: 'compatible', direction: 'upgrade' },
          message: "The mod database does not publish version 0.5.0 of 'epsilon'",
        }),
      }),
      mod({
        modid: 'eta',
        name: 'Eta',
        change: 'same',
        pack_version: '1.0.0',
        installed: side('1.0.0'),
        choosable: false,
        chosen: false,
      }),
      mod({
        modid: 'gamma',
        name: 'Gamma',
        change: 'version',
        pack_version: '1.1.0',
        installed: side('1.2.0'),
        direction: 'downgrade',
        moddb: lookup(),
      }),
      mod({
        modid: 'zeta',
        name: 'Zeta',
        change: 'added',
        pack_version: '2.0.0',
        moddb: lookup({ status: 'not-on-moddb', message: "No mod 'zeta' on the mod database" }),
        choosable: false,
        chosen: false,
        blocked_reason: "No mod 'zeta' on the mod database",
      }),
    ],
    duplicate_mods: [{ index: 6, modid: 'Alpha', version: '9.9.9' }],
    settings: [
      {
        key: 'alpha/config.json',
        status: 'differs',
        sha256: 'a'.repeat(64),
        digest_matches: true,
        size: 22,
        disk: {
          sha256: 'c'.repeat(64),
          size: 20,
          text: '{\n  "a": 1,\n  "b": 2\n}',
          text_omitted: null,
        },
        choosable: true,
        chosen: false,
        blocked_reason: null,
      },
      {
        key: 'new.json',
        status: 'new',
        sha256: 'b'.repeat(64),
        digest_matches: true,
        size: 11,
        disk: null,
        choosable: true,
        chosen: false,
        blocked_reason: null,
      },
    ] as Raw[],
    servers: [{ id: 's1', name: 'Home', host: 'play.example.org', port: 42420, last_launched: -1 }],
    dropped: {
      servers_ignored: false,
      dropped_servers: [
        {
          index: 1,
          id: 'bad',
          reason: 'invalid-port',
          message: 'Row 1: the port is not 1 to 65535.',
        },
      ],
      dropped_server_count: 1,
      servers_past_limit: 0,
      settings_refused: null,
    },
    fingerprint: 'fp-1',
    ...overrides,
  };
}

/** The same pack against an empty world: every mod to add, every setting new. */
export function emptyPreview() {
  const active = activePreview();
  return {
    ...active,
    against: 'empty',
    world: null,
    mods: active.mods
      .filter((m) => m.change !== 'removed')
      .map((m) =>
        m.change === 'added'
          ? m
          : {
              ...m,
              change: 'added',
              installed: null,
              direction: null,
              moddb: lookup(),
              choosable: true,
              chosen: true,
            }
      ),
    settings: active.settings.map((s) => ({ ...s, status: 'new', disk: null })),
    fingerprint: 'fp-empty',
  };
}

/** An import that made every change, with the game running. */
export const IMPORTED = {
  done: [
    { modid: 'alpha', change: 'added', version: '1.0.0' },
    { modid: 'beta', change: 'removed', version: null },
    { modid: 'delta', change: 'enabled', version: null },
    { modid: 'epsilon', change: 'added', version: '0.6.4' },
    { modid: 'gamma', change: 'version', version: '1.1.0' },
  ],
  failed: null,
  not_tried: [],
  settings: {
    written: ['alpha/config.json'],
    unchanged: [],
    failed: null,
    not_tried: [],
    backup_folder: 'ModConfig/.modpack-backup-20261220T220230Z',
  },
  pending_restart: true,
  missing_dependencies: [
    { modid: 'alphalib', version: '1.0.0', required_by: 'alpha', status: 'missing' },
    { modid: 'helper', version: '*', required_by: 'gamma', status: 'disabled' },
  ],
};

/** An import that stopped at a download. */
export const STOPPED = {
  done: [{ modid: 'alpha', change: 'added', version: '1.0.0' }],
  failed: {
    modid: 'delta',
    change: 'enabled',
    version: null,
    code: 'MOD_NOT_INSTALLED',
    message: 'delta is no longer installed',
  },
  not_tried: [{ modid: 'gamma', change: 'version', version: '1.1.0' }],
  settings: {
    written: [],
    unchanged: [],
    failed: null,
    not_tried: ['alpha/config.json'],
    backup_folder: null,
  },
  pending_restart: false,
  missing_dependencies: [],
};

export const ok = (data: unknown) => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve({ status: 'ok', data }),
});

/** The pack as a picked file. */
export function packFile(pack: unknown = PACK, name = 'friends.json') {
  return new File([JSON.stringify(pack)], name, { type: 'application/json' });
}

/**
 * Story 34.6 review: a picked file whose text the test hands over when it chooses, so its
 * read finishes after a later pick's.
 */
export function heldFile(name = 'slow.json') {
  let open: (text: string) => void = () => {};
  const text = new Promise<string>((resolve) => {
    open = resolve;
  });
  const file = new File(['{}'], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => text });
  return { file, open };
}

/** A promise the test resolves: holds an answer back until the test lets it go. */
export function gate<T>(): { promise: Promise<T>; open: (value: T) => void } {
  let open: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}
