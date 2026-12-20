# Story 34.5: The Web Exports a Modpack

Status: in-progress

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
- [ ] Task 6: Validate and move to review (AC: 4)
  - [ ] `just check`, `just test-e2e-ci`, `just semgrep`; no act(...) warnings in the touched test files (`env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web <file>`).
  - [ ] Merge `story/34-1-the-api-exports-a-modpack` if it moved past `14434cbe`; re-run `just check`.
  - [ ] Dev Agent Record, File List; `just sprint set 34-5-the-web-exports-a-modpack review`.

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

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

- `web/src/api/types.ts` (modified: modpack export types)
- `web/src/api/client.ts`, `web/src/api/client.test.ts` (modified: `apiFetchFile`, `fileNameFromContentDisposition`)
- `web/src/api/mods.ts`, `web/src/api/mods.test.ts` (modified: preview, query, download)
- `web/src/api/query-keys.ts` (modified: `mods.modpackPreview`)
- `web/src/hooks/use-mods.ts`, `web/src/hooks/use-mods.test.tsx` (modified: `useModpackExportPreview`, `useExportModpack`)
- `web/src/lib/save-file.ts`, `web/src/lib/save-file.test.ts` (new)
- `web/src/features/mods/ExportModpackDialog.tsx`, `web/src/features/mods/ExportModpackDialog.test.tsx` (new)
- `web/src/features/mods/InstalledTab.tsx`, `web/src/features/mods/InstalledTab.test.tsx` (modified: "Export modpack…")
- `web/src/api/config.ts`, `web/src/api/config.test.ts` (modified: `public_host` default)
- `web/src/features/settings/ApiSettingsPanel.tsx`, `web/src/features/settings/ApiSettingsPanel.test.tsx` (modified: "Public address")
- `web/src/hooks/use-api-settings.test.tsx` (modified: fixtures gain `publicHost`)
- `web/e2e/modpack-export.spec.ts` (new)
- `web/e2e/README.md` (modified: the spec, the counts)
- `scripts/tests/test-e2e-ci.sh` (modified: the spec names the container and is `@worlds`)
