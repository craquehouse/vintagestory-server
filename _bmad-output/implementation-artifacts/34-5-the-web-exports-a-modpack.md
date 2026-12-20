# Story 34.5: The Web Exports a Modpack

Status: review

<!-- Implements Epic 34 ADR-5 decisions 1, 2 and 5 (as updated by Story 34.1) and ADR-2 decision 6. FR435 to FR438. Branch story/34-5-the-web-exports-a-modpack, from story/34-1-the-api-exports-a-modpack at 14434cbe (34.1 in review). Web only, plus the E2E spec and its CI guard. -->

## Story

As an **administrator**,
I want **an Export modpack dialog**,
so that **I can share the server's mods without touching the API**.

## Acceptance Criteria

1. **Given** the Installed tab, **then** "Export modpack…" (every role) reads `GET /mods/modpack/preview-export` first and offers "All enabled mods" (default) or "Server-side mods only" (the preview is read again on change), "Add this server as a bookmark", and "Include mod config files…" listing the preview's `config_files` to tick (Admin only: for Monitor, `can_include_configs` is false and the option says why); it shows the mods included and the mods left out, with why, before downloading, downloads the file under the name the server gives, and shows a refusal's message (FR435 to FR438; ADR-5 decisions 1 and 5).
2. **Given** `public_host` empty (`bookmark.available` false, `bookmark.host` null), **then** the bookmark option is disabled with a hint linking to Settings; the Settings page's server section ("Server Behavior" in the API Settings tab) sets "Public address" (`public_host`), with a note that it is what players type to join and is used only for exported bookmarks, and shows the API's 400 message for an invalid value (ADR-5 decision 2).
3. **Given** config files ticked, **then** the dialog warns that config files can hold passwords or keys (ADR-2 decision 6).
4. `just check` green; an E2E test for exporting in the CI set (`just test-e2e-ci`) parses the downloaded file and checks it against the ADR-1 rules: the required fields, their types and limits, and that `servers` and `settings` are absent when not chosen.

## Tasks / Subtasks

- [x] Task 1: The export's API client and hooks + tests (AC: 1)
  - [x] Types in `web/src/api/types.ts`: `ModpackVariant`, `ModpackExportPreview` (camelCase of the preview: `variant`, `name`, `fileName`, `gameVersion`, `mods`, `leftOut`, `clientOnly`, `configFiles`, `configFilesSkipped`, `configFilesTruncated`, `canIncludeConfigs`, `bookmark`), `ModpackExportRequest`, `ModpackDownload`.
  - [x] `web/src/api/client.ts`: `apiFetchFile(path)`, an authenticated GET that answers the body as a `Blob` with the response headers, and errors as `apiClient` does (same `handleApiError`); `fileNameFromContentDisposition(header)` (prefers `filename*=UTF-8''…`, else `filename="…"`).
  - [x] `web/src/api/mods.ts`: `fetchModpackExportPreview(variant)` and `downloadModpack({variant, configs, bookmark})` (repeated `configs=` parameters, `bookmark=true` only when chosen), giving the blob, the server's file name and `X-Modpack-Left-Out-Count`.
  - [x] `web/src/api/query-keys.ts`: `mods.modpackPreview(variant)`, three long under `mods` like `compare`.
  - [x] `web/src/hooks/use-mods.ts`: `useModpackExportPreview(variant)` (any role; read when the dialog opens and on a variant change, never refetched behind the user's back) and `useExportModpack()` (a mutation that downloads and saves the file through an object URL; `onError: () => {}` because the dialog, its only caller, shows every error itself).
  - [x] Tests: client file fetch (blob, headers, error codes, 403), file name parsing (ASCII, `filename*`, missing), query string building, hooks.
- [x] Task 2: The Export modpack dialog: variant, mods, download, refusals + tests (AC: 1)
  - [x] `web/src/features/mods/ExportModpackDialog.tsx`, mounted content only while open (as `CopyModsDialog`): variant radios; loading, error and empty states; game version null says a game server must be installed and disables Download; the mods included (name, mod ID, version) and the mods left out, each with its reason (source `upload`, `url`, `folder`; `client_only` as client-side only for the server variant); Download; a refusal's message inline (`role="alert"`); success toast with the file name.
  - [x] "Export modpack…" button on `InstalledTab.tsx` for every role.
  - [x] Tests: role visibility, variant change re-reads, lists, download call and file name, refusal messages, no game version.
- [x] Task 3: Bookmark and config file options + tests (AC: 1, 2, 3)
  - [x] Bookmark checkbox: shows the row it adds (name, host:port) when available; disabled with a hint and a link to VSManager settings (`/config?tab=api-settings`; the E2E test found the first draft's `/settings`, which is no route) while `bookmark.host` is null (Admin; Monitor is told that an Admin sets it); disabled with the API's `reason` for another cause.
  - [x] "Include mod config files…": Admin only (`canIncludeConfigs`); a checkbox that reveals the `configFiles` list to tick, each with its size; skipped files with their reasons and the truncation note; the warning that config files can hold passwords or keys when any file is ticked; Monitor sees that only an Admin can include them.
  - [x] Download sends `bookmark=true` and the ticked `configs`.
  - [x] Tests for each state.
- [x] Task 4: "Public address" on the Settings page + tests (AC: 2)
  - [x] `ApiSettingsData.settings.publicHost`, `API_SETTING_DEFAULTS.public_host = ''`.
  - [x] `ApiSettingsPanel.tsx`, Server Behavior group: a `SettingField` (`public_host`, string), with the note; an invalid value shows the API's 400 message (SettingField's own error line); empty clears.
  - [x] Tests: renders the value, saves, shows the 400 message.
- [x] Task 5: E2E export in the CI set + guard (AC: 4)
  - [x] `web/e2e/modpack-export.spec.ts`: in the throwaway container only (`E2E_CONTAINER`), tagged `@worlds` because it switches the active world (runs alone, one worker): creates a blank world, writes into it a mod database mod (its archive plus its `mods.json` entry with source `moddb`), a hand-added mod and a `ModConfig` file, records a game version (`current_version`), switches to it, sets `public_host`; exports from the dialog twice (plain; server variant with the bookmark and the config file), parses each download and checks the ADR-1 rules; a Monitor test sees the dialog without the config option. Restores `public_host`, the game version file and the active world, and deletes its world, also after a failure.
  - [x] `scripts/tests/test-e2e-ci.sh`: the spec names the script's container.
  - [x] `web/e2e/README.md`: the spec, the counts.
- [x] Task 6: Validate and move to review (AC: 4)
  - [x] `just check`, `just test-e2e-ci`, `just semgrep`; no act(...) warnings in the touched test files (`env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web <file>`).
  - [x] Merge `story/34-1-the-api-exports-a-modpack` if it moved past `14434cbe`; re-run `just check`.
  - [x] Dev Agent Record, File List; `just sprint set 34-5-the-web-exports-a-modpack review`.

## Dev Notes

### Branch

Based on Story 34.1 at `14434cbe` (head of `story/34-1-the-api-exports-a-modpack`, in review). A separate worker is fixing 34.1's review nits on that branch: `preview-export` will also refuse (422 `MODPACK_INVALID`) a name or game version the export would refuse, and a symlinked `ModConfig` folder will appear in `config_files_skipped` with path `"."`. The dialog shows a preview error's message whatever its code and lists skipped paths as given, so both work unchanged. Merge (not rebase) that branch before finishing.

### The API this story uses (Story 34.1, "Part B's API")

- `GET /api/v1alpha1/mods/modpack?variant=all|server&configs=<key>&configs=<key>&bookmark=true`: the file, `Content-Disposition: attachment; filename="<ascii>.json"` plus `filename*=UTF-8''<percent-encoded>` when the name is not ASCII; `X-Modpack-Left-Out-Count` always; `X-Modpack-Left-Out` (percent-encoded mod IDs joined by `,`, at most 4096 bytes) when any. CORS exposes the three headers (`main.py`).
- Errors: 403 `FORBIDDEN` (`configs` with a Monitor key: the client throws `ForbiddenError`), 409 `SERVER_NOT_INSTALLED`, 422 `MODPACK_BOOKMARK_UNAVAILABLE`, `MODPACK_CONFIG_INVALID`, `MODPACK_TOO_LARGE`, `MODPACK_INVALID`.
- `GET /api/v1alpha1/mods/modpack/preview-export?variant=`: `variant`, `name`, `file_name`, `game_version` (null with no game server), `mods` (`slug`, `version`, `name` or null), `left_out` and `client_only` (`slug`, `version`, `name`, `source`), `config_files` (`key`, `size`), `config_files_skipped` (`path`, `reason`), `config_files_truncated`, `can_include_configs`, `bookmark` (`available`, `host`, `name`, `port`, `reason`).
- `public_host`: read by `GET /config/api` (`settings.public_host`), set by `POST /config/api/settings/public_host` with `{"value": ...}` (Admin); `""` or null clears; an invalid value (also one with a port) answers 400 `API_SETTING_INVALID`, "must be a host name, an IPv4 or an IPv6 address, without a port".

### Patterns to follow

- Dialog: `web/src/features/mods/CopyModsDialog.tsx` (content mounted only while open, `useId` labels, native checkboxes and radios with `min-w-0 break-words`, inline `role="alert"` errors, `data-testid`s), opened from `InstalledTab.tsx`.
- Hooks: `useModComparison` / `useCopyModsFrom` in `web/src/hooks/use-mods.ts`; mutation errors per `project-context.md` "Mutation errors": the hook silences the global toast and the dialog shows the error.
- Query keys only in `query-keys.ts`; snake/camel translation only in `client.ts`.
- No file download exists in the web yet: the export is the first. `apiClient` always parses JSON, so the download needs its own fetch in `client.ts`, with the same key header and error handling.
- Settings: `SettingField` (type `string`) shows the save error under the field; `ApiSettingsPanel`'s `handleSave` also toasts it. The API Settings tab is Admin only; the Monitor sees no Settings link worth following, so the dialog tells a Monitor in words.
- Roles: `useIsAdmin()`; the API decides (`can_include_configs`), the dialog follows it.

### E2E (AC4)

- The CI container has no game server and no network to the mod database, so: the game version is written to `/data/vsmanager/current_version` (what `get_installed_version` reads; the server status stays `not_installed`, which `pretendServerInstalled` covers in the page), and the mod database mod is a planted archive plus a `mods.json` entry with `source: "moddb"` in the new world's state folder (`/data/vsmanager/worlds/<id>/mods.json`), written before the switch so the switch loads it.
- A game version and an active world are read by every other spec, so the spec is `@worlds`: it runs alone, after the untagged tests, in the first container, with one worker (`scripts/e2e-ci.sh`). It restores everything it changed.
- ADR-1 rules checked on the parsed file: an object; `name` a non-empty string ≤ 256 UTF-16 units, no NUL; `gameVersion` the same, ≤ 128; `mods` an array ≤ 2000 of objects with `modid` (≤ 256) and `version` (≤ 128) strings and `name` (≤ 256) when present; no key but `name`, `gameVersion`, `servers`, `mods`, `settings`; `servers` and `settings` absent when not chosen; with the bookmark, one row `{id (1..128), name (trimmed, ≤ 64, no control character), host, port (1..65535 integer), lastLaunched: -1}`; with configs, `settings[key] = {sha256: 64 lowercase hex equal to the text's digest, text}`; file ≤ 8 MiB; keys in RiftLauncher's order.

### Guardrails

- No lint or type suppressions. No change to the API (34.1's), except through the merge.
- Do not edit `sprint-status.yaml` by hand; no bead changes.

### References

- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (ADR-1, ADR-2, ADR-5)
- `_bmad-output/planning-artifacts/epics.md`, "Story 34.5"
- `_bmad-output/planning-artifacts/prd.md`, FR435 to FR438
- `_bmad-output/implementation-artifacts/34-1-the-api-exports-a-modpack.md`, "Part B's API"
- `web/e2e/README.md`, `scripts/e2e-ci.sh`
- `project-context.md`

## Review Follow-ups

The reviewer passed the story with these findings (2026-12-20); each was checked against the code before changing it, and each held.

- [x] **[Medium] A stale cached preview stayed shown, and downloadable, after its refetch failed.** TanStack Query v5 keeps `data` when a refetch fails (`isError` true, `isFetching` false), so going back to a cached variant that now answers 422 showed the error, the old mods and an enabled Download; during a refetch the extras stayed clickable against the old answer. `ExportModpackDialog.tsx` now uses the preview only while its latest read succeeded (`data` is undefined when `preview.isError`), Download also requires `!preview.isError`, and the extras fieldset (and both checkboxes) is disabled while the preview is fetching. Tests: a cached preview whose read again answers 422 (error shown; no summary, mods or extras; Download disabled) and a cached preview read again (summary still shown, extras, checkboxes and Download disabled until the answer, then enabled). Both fail against the old dialog.
- [x] **[Low] `fileNameFromContentDisposition` had no parameter boundaries and no sanitizing.** Each of its three patterns now starts with `(?:^|;)\s*`, so `x-filename=` is not read as `filename=`. New `web/src/lib/file-name.ts` `safeFileName` replaces `/`, `\` and control characters (C0, DEL, C1) with `_`, trims leading and trailing dots and spaces, and gives null when nothing is left; the parser applies it (an empty UTF-8 name falls back to the plain one, an empty plain one to the caller's name), and `saveFile` applies it again before setting `link.download` (`download` if empty). It lives in its own module because the dialog and hook tests mock `@/lib/save-file` whole. Tests: `file-name.test.ts` (5), `client.test.ts` (3 added: boundaries, sanitizing, fallbacks), `save-file.test.ts` (1 added).
- [x] **[Low] Saving `public_host` left the cached export previews.** `queryKeys.mods.modpackPreviews` (`['mods', '@modpack-preview']`, next to `modpackPreview(variant)`) and `useUpdateApiSetting`'s `onSettled` resets those queries when `public_host` is saved (`resetQueries`: the cached answers go, an open preview is read again), on error too, like the jobs invalidation (a not-applied save still changed the value). Tests in `use-api-settings.test.tsx`: both variants dropped and `@compare` kept after saving `public_host`; nothing dropped after saving another setting.
- [x] **[Nit] `web/e2e/README.md`'s `@worlds` row** lists `modpack-export.spec.ts` beside `worlds.spec.ts`.
- [x] **[Nit] Accessibility.** The bookmark hint and the config files hint now describe their checkboxes (`aria-describedby`, the config one only while a hint shows), and each config file's size describes its checkbox, whose accessible name stays the key (`aria-label`), so the unit tests and the E2E's `getByRole('checkbox', { name: <key>, exact: true })` work unchanged. Tests: `toHaveAccessibleDescription` on the bookmark checkbox, a config file's checkbox (`2.0 KiB`) and the Monitor's config checkbox.
- [x] **[Nit, optional] The E2E's ADR-1 check left some edge rules to the API's tests.** All were cheap, so the E2E now checks them too: settings key segments at most 255 characters, no hidden character (RiftLauncher's own `[\p{Cf}\p{Default_Ignorable_Code_Point}]`, with the `u` flag), no Windows device name, no trailing dot or space (of the file name, before `.json`), DEL among the forbidden characters, no two keys equal but for case, the text within 8 MiB, and the bookmark host against RiftLauncher's `HOST_NAME_PATTERN` or its IPv6 pattern with at least two colons (it replaced a stricter label pattern of the spec's own).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**Branch base and merge:** created from `14434cbe`. Story 34.1's branch moved to `cef8c51f` (its review follow-ups: the preview refuses what the export refuses, ModConfig read through folder descriptors, short bookmark names kept whole); merged with `git merge` (commit `e01a039a`), no conflicts. The dialog needed no change: it shows any preview error's message and lists skipped paths as given.

**`just check` (2026-12-20, about 4:50 PM ET, after the merge):** first run failed 11 API tests: `TestWebDefaults` in `api/tests/test_api_settings.py` parses the web's `API_SETTING_DEFAULTS` and allowed only booleans, integers and `[]`. The test now also accepts `''` and lists `public_host` (commit "check the web's empty public_host default"). Second run: exit 0. API 6492 passed, web 5278 passed (200 files), every script test passed (`test-e2e-ci.sh` 77/77), ruff, Prettier and pyright clean.

**`just semgrep`:** 0 findings (280 rules, 346 files); no `nosemgrep`.

**act(...) warnings:** none in the touched test files (`env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web` on each). Warnings already present elsewhere (BrowseTab, ScheduledRestartsSetting's EchoParent) are Story 34.6 AC7's (`VSS-cm1p`).

**E2E:** `scripts/e2e-ci.sh` builds and tags `vintagestory-server:e2e`, and an image of that name already existed that this session did not build, so the runs used an image of this session's own, `vss-34-5-e2e`, through `E2E_IMAGE` (removed at the end). The first export runs found two things: the bookmark hint linked to `/settings`, which is no route (the VSManager settings page is `/config`), fixed in the dialog; and a blank world's `ServerName` is the fixture's plus ` - <world name>`, so the spec reads the bookmark's expected name and port from the new world's `serverconfig.json`. `just test-e2e-ci e2e/modpack-export.spec.ts` then passed (2 passed).

**`just test-e2e-ci` (full, 2026-12-20, finished about 4:58 PM ET, on `vss-34-5-e2e` built from the merged branch):** exit 0. Untagged 440 passed, `@worlds` 7 passed (worlds.spec's 5 and this spec's 2), API E2E 4 passed, `@moddb` 27 passed. The image was removed afterwards.

**Review follow-ups (2026-12-20, about 5:12 PM ET):** see "Review Follow-ups". The new dialog tests were run against the old dialog first: both stale-preview tests and the three accessible-description assertions failed, as they should. `just check`: exit 0; API 6492 passed, web 5291 passed (201 files), every script test passed (`test-e2e-ci.sh` 77/77), ruff, Prettier and pyright clean. `just semgrep`: 0 findings (280 rules, 347 files), no `nosemgrep`. No act(...) warnings in the touched test files (`ExportModpackDialog.test.tsx`, `use-api-settings.test.tsx`, `client.test.ts`, `mods.test.ts`, `use-mods.test.tsx`, `src/lib`). `just test-e2e-ci` with `E2E_IMAGE=vss-34-5-fix-e2e` (built from the branch, removed afterwards): exit 0; untagged 440 passed, `@worlds` 7 passed (with this spec's 2 and its added edge-rule checks), API E2E 4 passed, `@moddb` 27 passed.

### Completion Notes List

- **AC1:** "Export modpack…" on the Installed tab for every role (`InstalledTab.tsx`) opens `ExportModpackDialog.tsx`, which reads `GET /mods/modpack/preview-export` first (`useModpackExportPreview`) and again when the variant changes; shows the pack's name and game version, the mods included, the mods left out with why (by source) and, for the server variant, the client-side ones; downloads through `apiFetchFile` (the web's first file download) and saves under the `Content-Disposition` name (`filename*` preferred), then closes with a toast; every refusal (409, 422s, 403) shows its message in the dialog (the hook silences the global toast). With no game version it says a game server must be installed and offers no download. Tests: `ExportModpackDialog.test.tsx` (24), `InstalledTab.test.tsx` (2 added), hooks, client and API functions.
- **AC2:** while `bookmark.host` is null, the bookmark checkbox is disabled; an Admin's hint links to VSManager settings' API Settings tab (`/config?tab=api-settings`), a Monitor's says an Admin sets it (a Monitor has no API Settings tab to go to). Another cause (the server config) shows the API's reason. "Public address" is in the Server Behavior group of the API Settings tab, with the note; a 400 shows the API's message under the field (SettingField) and in a toast. Tests: dialog, `ApiSettingsPanel.test.tsx` (5 added); E2E goes from the hint's link to the field, sees the refusal of an address with a port, and saves one without.
- **AC3:** "Include mod config files…" reveals the preview's files to tick (with sizes, the files skipped with reasons, the truncation note); once one is ticked the dialog warns that config files can hold passwords or keys. For a Monitor (`can_include_configs` false) the option is disabled with the reason (the coordinator allowed hidden or disabled with a reason; the reason tells a Monitor why).
- **AC4:** `web/e2e/modpack-export.spec.ts`, `@worlds` (it switches the active world and records a game version, which every other spec reads, so it runs alone in the first container's `@worlds` run). It fills a new world with two mod database mods (archives, `mods.json` entries with source `moddb`, cached `modinfo.json`; one client-side only), a hand-added mod (rescan) and a `ModConfig` file, writes `current_version` (no game server in CI), and exports twice as Admin (all mods with nothing else; server-side with the bookmark and the config file) and once as Monitor. Each file is parsed and checked: no BOM, at most 8 MiB, written as `JSON.stringify(pack, undefined, 2)` with keys in RiftLauncher's order, required strings non-empty with no NUL within their UTF-16 limits, mods' fields and types, the bookmark row (id, trimmed name within 64 with no control character, host pattern, port 1 to 65535, `lastLaunched: -1`), settings keys and `sha256` equal to the text's digest, at most 2000 entries, and `servers`/`settings` absent unless chosen. `scripts/tests/test-e2e-ci.sh` checks that the spec names the container and is `@worlds`.
- **Commit types:** the dialog and the setting are `feat`; the client and hooks commit is `refactor` (no user-visible change alone, as 34.1's model commits); the route fix the E2E found is `chore(story-34.5/ad-hoc)`, since the wrong link was never released.
- **No ADR change:** the story follows ADR-5 as updated by Story 34.1.

### File List

- `web/src/api/types.ts` (modified: modpack export types)
- `web/src/api/client.ts`, `web/src/api/client.test.ts` (modified: `apiFetchFile`, `fileNameFromContentDisposition`; review: parameter boundaries, safe names)
- `web/src/api/mods.ts`, `web/src/api/mods.test.ts` (modified: preview, query, download)
- `web/src/api/query-keys.ts` (modified: `mods.modpackPreview`; review: `mods.modpackPreviews`)
- `web/src/hooks/use-mods.ts`, `web/src/hooks/use-mods.test.tsx` (modified: `useModpackExportPreview`, `useExportModpack`)
- `web/src/lib/save-file.ts`, `web/src/lib/save-file.test.ts` (new; review: saves under `safeFileName`)
- `web/src/lib/file-name.ts`, `web/src/lib/file-name.test.ts` (new, review: `safeFileName`)
- `web/src/features/mods/ExportModpackDialog.tsx`, `web/src/features/mods/ExportModpackDialog.test.tsx` (new; review: no stale preview, extras wait for the preview, `aria-describedby`)
- `web/src/features/mods/InstalledTab.tsx`, `web/src/features/mods/InstalledTab.test.tsx` (modified: "Export modpack…")
- `web/src/api/config.ts`, `web/src/api/config.test.ts` (modified: `public_host` default)
- `web/src/features/settings/ApiSettingsPanel.tsx`, `web/src/features/settings/ApiSettingsPanel.test.tsx` (modified: "Public address")
- `web/src/hooks/use-api-settings.ts` (modified, review: saving `public_host` resets the export previews)
- `web/src/hooks/use-api-settings.test.tsx` (modified: fixtures gain `publicHost`; review: the previews reset)
- `web/e2e/modpack-export.spec.ts` (new; review: the ADR-1 edge rules)
- `web/e2e/README.md` (modified: the spec, the counts; review: the spec in the `@worlds` row)
- `scripts/tests/test-e2e-ci.sh` (modified: the spec names the container and is `@worlds`)
- `api/tests/test_api_settings.py` (modified: the web defaults check accepts `''` and lists `public_host`)
- `_bmad-output/implementation-artifacts/34-5-the-web-exports-a-modpack.md` (new: this story)
