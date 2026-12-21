# RiftLauncher modpack fixtures

Modpacks for Story 34.1 (Epic 34 ADR-1 decision 3), with RiftLauncher's own reading of each. RiftLauncher is github.com/StratumServer/RiftLauncher, MIT licensed; its copyright and licence notice is in `NOTICE` beside this file. Everything here was checked against **RiftLauncher commit `0938cdb701ac14b9630621cd29e04dc5ebe2f0b0`** (`0938cdb7`, "Promote 1.7.0-beta.16 to main (#815)", 2026-12-17), which is the `v1.7.0-beta.16` tag. Source paths below are in that repository at that commit.

`tests/test_modpack_read.py` and `tests/test_modpack_write.py` use them.

## What is here

- `packs/<name>.json`: the bytes of a modpack file. For a pack from RiftLauncher's tests, the bytes the test wrote (`JSON.stringify(document)` of the test's own document); the generated ones are raw JSON text, so spellings such as `1e400` or a repeated key survive.
- `expected/<name>.json`: RiftLauncher's reading of those bytes: `{"accepted": true, "manifest": ..., "settingsRefused"?: ...}`, which is what its `IMPORT_MODPACK` handler returns, or `{"accepted": false, "error": ...}` when it refuses the file.
- `packs.json`: each pack's source file and line, the test's title, whether the test's settings block was wrapped in a manifest, and, for a refused pack, the code the manager answers (`MODPACK_INVALID` or `MODPACK_TOO_LARGE`; RiftLauncher itself has one generic error).
- `cases/setting-keys.json`: settings keys with `isValidModConfigKey`'s answer (`riftlauncherAccepts`).
- `cases/server-lists.json`: `servers` lists with what `normalizeServerBookmarks` keeps (`riftlauncherKeeps`).
- `harness/`: how all of this was made (below).

Packs too large to keep as files (2000 and 2001 mods, and the 2001-key settings block of `tests/ipc/modConfigs.test.ts:294`) are built by the Python tests the way RiftLauncher's tests build them.

## How the answers were recorded

The answers were not written by hand. RiftLauncher's reader and writer were run on each input in a scratch folder outside this repository, with nothing installed: `harness/make-harness.sh` copies RiftLauncher's pure functions out of a checkout at `0938cdb7` by line range, unchanged (`assertString` and `assertBoundedString`, `parseModConfigEntry`, `parseModpackSettings`, `parseModpackManifestWithReport`, `clampModpackModName`, `toModpackManifest`, and the whole of `src/domain/servers/bookmarks.ts`, `src/domain/mods/modConfigs.ts` and `src/domain/records.ts`). `harness/glue.ts` replays the two IPC handlers around them without Electron or the file system (the import's size check, `readFile(path, "utf-8")` and `JSON.parse`; the export's read, settings append, entry and byte checks and `JSON.stringify(manifest, undefined, 2)`). `harness/generate.ts` defines every input and writes the files here. Node 22.18 or later runs the TypeScript as it is; this was run with Node 26.14.0 on 2026-12-20.

```bash
git clone https://github.com/StratumServer/RiftLauncher.git rift && git -C rift checkout 0938cdb7
api/tests/fixtures/riftlauncher/harness/make-harness.sh rift /tmp/harness
(cd /tmp/harness && node generate.ts /tmp/out)   # then compare /tmp/out with this folder
```

`harness/` is not run by the test suite and nothing imports it.

## Packs

| Pack | Source | Test | RiftLauncher's reading |
|---|---|---|---|
| `valid-manifest` | `tests/ipc/modsHandlers.test.ts:771` | imports a valid modpack manifest | accepted: 1 mods |
| `named-mods` | `tests/ipc/modsHandlers.test.ts:726` | imports a manifest that carries a display name per mod (#379) | accepted: 1 mods |
| `mod-name-at-cap` | `tests/ipc/modsHandlers.test.ts:755` | imports a manifest whose mod name sits at the 256-character cap the export clamp emits | accepted: 1 mods |
| `mod-name-over-cap` | `tests/ipc/modsHandlers.test.ts:529` | still refuses a mod name one character over that cap, so raising it silently could not go unnoticed | refused (`MODPACK_INVALID`) |
| `mod-name-not-string` | `tests/ipc/modsHandlers.test.ts:740` | refuses a manifest whose mod name is not a string | refused (`MODPACK_INVALID`) |
| `mod-entry-not-object` | `tests/ipc/modsHandlers.test.ts:700` | returns success: false when a mod entry inside an otherwise well-shaped manifest is not an object | refused (`MODPACK_INVALID`) |
| `not-a-modpack` | `tests/ipc/modsHandlers.test.ts:687` | returns success: false with a generic error when the picked file is not a valid modpack manifest | refused (`MODPACK_INVALID`) |
| `not-json` | `tests/ipc/modsHandlers.test.ts:713` | returns success: false with a generic error when the picked file is not even valid JSON | refused (`MODPACK_INVALID`) |
| `empty-pack-name` | `tests/ipc/modsHandlers.test.ts:243` | returns success: false when the manifest itself is invalid, before ever opening the dialog (the export runs the reader first) | refused (`MODPACK_INVALID`) |
| `refused-configs` | `tests/ipc/modsHandlers.test.ts:661` | imports the Mods of a pack whose mod configs cannot be read, and says so rather than dropping it | accepted: 1 mods, settings refused: `bad-key` (key "../clientsettings.json") |
| `with-servers` | `tests/ipc/modsHandlers.test.ts:582` | reads a pack's server list back | accepted: 1 mods, 1 servers |
| `mixed-servers` | `tests/ipc/modsHandlers.test.ts:592` | drops a malformed server entry without failing the pack, so one bad row costs one row | accepted: 1 mods, 1 servers |
| `junk-servers` | `tests/ipc/modsHandlers.test.ts:602` | refuses nothing and carries no field when the servers value is junk outright | accepted: 1 mods |
| `many-servers` | `tests/ipc/modsHandlers.test.ts:621` | caps what one pack can contribute, so a hostile file cannot fill the list | accepted: 1 mods, 50 servers |
| `settings-not-a-block-1` | `tests/ipc/modConfigs.test.ts:242` | refuses a settings value that is not a block of records instead of throwing (block wrapped in `validManifest()`) | accepted: 1 mods, settings refused: `bad-value` |
| `settings-not-a-block-2` | `tests/ipc/modConfigs.test.ts:242` | refuses a settings value that is not a block of records instead of throwing (block wrapped in `validManifest()`) | accepted: 1 mods, settings refused: `bad-value` |
| `settings-not-a-block-3` | `tests/ipc/modConfigs.test.ts:242` | refuses a settings value that is not a block of records instead of throwing (block wrapped in `validManifest()`) | accepted: 1 mods, settings refused: `bad-value` |
| `settings-not-a-block-4` | `tests/ipc/modConfigs.test.ts:242` | refuses a settings value that is not a block of records instead of throwing (block wrapped in `validManifest()`) | accepted: 1 mods, settings refused: `bad-value` |
| `settings-bad-key` | `tests/ipc/modConfigs.test.ts:257` | refuses a bad key and names it, and a bad value without dropping the whole pack's mods (block wrapped in `validManifest()`) | accepted: 1 mods, settings refused: `bad-key` (key "notjson.txt") |
| `settings-bad-value` | `tests/ipc/modConfigs.test.ts:257` | refuses a bad key and names it, and a bad value without dropping the whole pack's mods (block wrapped in `validManifest()`) | accepted: 1 mods, settings refused: `bad-value` (key "a.json") |
| `settings-good` | `tests/ipc/modConfigs.test.ts:257` | refuses a bad key and names it, and a bad value without dropping the whole pack's mods (block wrapped in `validManifest()`) | accepted: 1 mods, 1 settings |
| `settings-bidi-key` | `tests/ipc/modConfigs.test.ts:273` | refuses a pack carrying bidi controls or zero-width characters in a key and names it (block wrapped in `validManifest()`) | accepted: 1 mods, settings refused: `bad-key` (key "safe\u202egnp.json") |
| `settings-zero-width-key` | `tests/ipc/modConfigs.test.ts:273` | refuses a pack carrying bidi controls or zero-width characters in a key and names it (block wrapped in `validManifest()`) | accepted: 1 mods, settings refused: `bad-key` (key "zero\u200bwidth.json") |
| `settings-case-collision` | `tests/ipc/modConfigs.test.ts:285` | refuses two keys that are one file on a case-insensitive filesystem (block wrapped in `validManifest()`) | accepted: 1 mods, settings refused: `bad-key` (key "config.json") |
| `numbers` | generated (Story 34.1) | integral float port, huge and fractional lastLaunched, an int past 2^53, 1e400 | accepted: 0 mods, 6 servers |
| `duplicate-json-keys` | generated (Story 34.1) | a key written twice keeps the last value, as JSON.parse does | accepted: 1 mods |
| `nan-literal` | generated (Story 34.1) | NaN is not JSON | refused (`MODPACK_INVALID`) |
| `byte-order-mark` | generated (Story 34.1) | a UTF-8 byte order mark: JSON.parse refuses it | refused (`MODPACK_INVALID`) |
| `mod-name-null` | generated (Story 34.1) | a null mod name is a wrong type, not a missing one | refused (`MODPACK_INVALID`) |
| `mods-missing` | generated (Story 34.1) | no mods list | refused (`MODPACK_INVALID`) |
| `emoji-lengths` | generated (Story 34.1) | lengths count UTF-16 code units: 128 emoji are 256 units | accepted: 1 mods |
| `emoji-over` | generated (Story 34.1) | 129 emoji are 258 units, over 256 | refused (`MODPACK_INVALID`) |
| `nul-in-name` | generated (Story 34.1) | a NUL in a required string | refused (`MODPACK_INVALID`) |
| `unknown-fields` | generated (Story 34.1) | fields the reader does not know are ignored | accepted: 1 mods, 1 servers, 1 settings |
| `settings-empty-block` | generated (Story 34.1) | an empty settings block is no block | accepted: 1 mods |
| `settings-empty-text` | generated (Story 34.1) | an empty text is a file | accepted: 1 mods, 1 settings |
| `settings-nul-text` | generated (Story 34.1) | a NUL in a text drops the block | accepted: 1 mods, settings refused: `bad-value` (key "a.json") |
| `settings-upper-digest` | generated (Story 34.1) | an upper-case digest drops the block | accepted: 1 mods, settings refused: `bad-value` (key "a.json") |
| `settings-wrong-digest` | generated (Story 34.1) | a digest of the wrong text still reads (checked at the apply) | accepted: 1 mods, 1 settings |
| `settings-entry-not-object` | generated (Story 34.1) | an entry that is not an object drops the block | accepted: 1 mods, settings refused: `bad-value` (key "a.json") |
| `settings-key-order` | generated (Story 34.1) | the block keeps the file's key order, and the first bad key is named | accepted: 1 mods, settings refused: `bad-key` (key "bad.txt") |
| `settings-lone-surrogate` | generated (Story 34.1) | a lone surrogate in a text reads; its digest is over U+FFFD's bytes | accepted: 0 mods, 1 settings |
| `servers-null` | generated (Story 34.1) | servers: null is ignored | accepted: 0 mods |
| `servers-empty` | generated (Story 34.1) | an empty servers list is no list | accepted: 0 mods |
| `invalid-utf8` | generated (Story 34.1) | invalid UTF-8 bytes are replaced, as Node reads them | accepted: 1 mods |

"Generated (Story 34.1)" packs are not from RiftLauncher's tests: they pin edges its tests do not (JavaScript's number and string semantics, `null` against a missing field, the settings block's order, and so on). Their answers are still RiftLauncher's, recorded the same way.

## Cases

`cases/setting-keys.json` holds every key from `tests/domain/mods/modConfigs.test.ts` (lines 8 to 89) and generated edges (lengths at 255 and 512 in UTF-16 code units, device names, trailing dots and spaces, every hidden-character range, lone surrogates). `cases/server-lists.json` holds the lists from `tests/domain/servers/bookmarks.test.ts` (lines 27 to 270) and generated edges (JavaScript's `trim`, ids and names at their limits in UTF-16 code units, bracketed hosts, wrong types, duplicates). Each entry names its source.

## The v1.7.0-beta.16 export

No pack exported by RiftLauncher v1.7.0-beta.16 is published: the repository and its tests hold none, its docs show none, and the release's assets are only the installers (checked 2026-12-20). So `export/` holds two packs made by v1.7.0-beta.16's own export code, run by the harness above (`0938cdb7` is that release's tag):

- `export/inputs.json`: an installation (name, game version, two server bookmarks), seven installed mods (enabled or not, each with a side or none) and three config files, as the export's inputs.
- `export/export-all.json`: "Export modpack" with the servers box and the configs ticked. `toModpackManifest(installation, enabledMods, true)` (`src/renderer/src/features/mods/adapters/importModpack.ts:13-25`), then `EXPORT_MODPACK`'s steps (`src/ipc/handlers/modsHandlers.ts:259-296`): the manifest read back through `parseModpackManifest`, the configs collected with `collectModConfigs`' rules (`src/ipc/handlers/modConfigs.ts:297-322`: key rules, case collisions, UTF-8 without NUL, sha256 over the bytes), the settings appended after `mods`, the entry and byte checks, and `JSON.stringify(manifest, undefined, 2)` with no trailing newline, which is what `writeJsonAtomic` writes (`src/ipc/atomicJsonFile.ts:96-99`).
- `export/export-server.json`: "Export server modpack" without servers or configs: the enabled mods whose side does not start with `client` in any case, or that have none (`isServerMod`, `src/renderer/src/features/mods/components/ManageModsActionBar.tsx:20-23`), named `<installation> (Server)` (`:83`).

The inputs exercise the clamp (a name of 255 characters then an emoji: the cut at 256 code units would split the emoji, so it is dropped), `lastLaunched` replaced by -1, a bracketed IPv6 host, JSON escapes (tab, quote, backslash, U+001B) and characters `JSON.stringify` leaves alone (U+2028, non-ASCII), a byte order mark and CRLF kept in a config's text, and an empty config. The harness also read each export back with RiftLauncher's reader and checked it is the same manifest (the reader puts `settings` before `mods`, so only the key order differs).
