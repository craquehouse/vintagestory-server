# Story 34.6: The Web Imports a Modpack

Status: review

<!-- Implements Epic 34 ADR-5 decisions 3 to 5. FR439, FR440, FR442, FR443, FR444. Closes VSS-cm1p (AC 7). Branch story/34-6-the-web-imports-a-modpack, from 4fc3ecc6 (the head of story/34-4-a-new-world-from-a-modpack, in review): see Dev Notes. Web, README and E2E; the API is Stories 34.2 to 34.4. -->

## Story

As an **administrator**,
I want **to pick a modpack and choose what it changes, in the active world or a new one**,
so that **I bring in packs from players and other servers**.

## Acceptance Criteria

1. **Given** "Import modpack…" on the Installed tab, **then** the preview shows the groups ADR-5 decision 3 lists, with additions, version changes and enabling checked, removals and settings unchecked, a settings diff, and the game version warning; Import applies the checked ones and shows the result (FR439, FR440, FR444).
2. **Given** `MODS_CHANGED`, **then** the dialog says the list changed and previews again.
3. **Given** the New world dialog, **then** "From a modpack…" picks a file, previews it against an empty world, and creates the world with the chosen mods, settings and world generation choices (FR442; ADR-5 decision 4).
4. **Given** a refused file, **then** the reason shows; dropped bookmarks or settings are reported (FR443).
5. **Given** a Monitor key, **then** the preview shows and nothing can be imported (ADR-5 decision 5).
6. The README gains RiftLauncher modpacks.
7. **Given** `env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web`, **then** no `act(...)` warning shows in the GameConfigPanel, ModsPage, ScheduledRestartsSetting, WorldBadge or EchoParent tests, and `just test-web` shows passing tests' console output whatever the environment, so new warnings are seen (closes `VSS-cm1p`).
8. `just check` green; E2E for importing into the active world and creating a world from a pack in the CI set, with mod database answers from fixtures.

## Tasks / Subtasks

- [x] Task 1: The web client reads a modpack file, previews it, imports it and creates a world from it + tests (AC 1, 3, 4)
  - [x] Types for the preview (`ModpackPreviewData`), the import's request and answer, and `CreateWorldRequest` with `startFrom: 'modpack'`, `modpack`, `mods`, `settings`
  - [x] `api/modpack.ts`: `previewModpack(file, against)` (the file's bytes as the body), `importModpack(request)` (`pack` passed on as it is: `opaqueKeys`); `createWorld` passes `modpack` on as it is
  - [x] `readModpackFile(file)`: the file's text and `JSON.parse` of it, a file that is not a JSON object refused with a sentence, a file over 8 MiB refused before reading
  - [x] Hooks (`hooks/use-modpack.ts`): the preview as a query keyed by the picked file, never refetched behind the user's back; the import as a mutation that invalidates the installed mods, mod details, comparisons, the preview and the config files
  - [x] Tests: the client's requests (raw body, `?against=empty`, the pack's keys untouched), the file reader, the hooks' invalidation
- [x] Task 2: The Import modpack dialog on the Installed tab + tests (AC 1, 2, 4, 5)
  - [x] "Import modpack…" button (every role; "Preview modpack…" for Monitor), the dialog self-contained in `features/mods/ImportModpackDialog.tsx`
  - [x] File picker; the preview's groups as `CopyModsDialog` groups: to add, other version (downgrades marked), to enable, not in the pack (unchecked), substitutes offered, cannot be chosen (not on the mod database, lookup failed, no compatible release, uploaded or linked), settings (unchecked, each with a diff against the file on disk or why there is none), the pack's bookmarks (shown only); the game version difference as a warning; what RiftLauncher's reader dropped; starting choices from `chosen`, choosability from `choosable` and `blocked_reason`
  - [x] Import (Admin) sends the checked rows (substitute versions) and keys with the fingerprint; the result: done, failed with its reason, not tried, settings written / unchanged / failed / not tried, the backup folder, missing dependencies (information), pending restart
  - [x] `MODS_CHANGED`: says the list changed and previews again; a refused file (`MODPACK_INVALID` with `field`, `MODPACK_TOO_LARGE`, not JSON) shows its reason
  - [x] Monitor: sees the preview, no Import button, a note saying only an Admin imports
  - [x] Tests (Vitest, Testing Library), no `act(...)` warnings
- [x] Task 3: "From a modpack…" in the New world dialog, and a modpack world's missing dependencies on the Worlds page + tests (AC 3, 5)
  - [x] A fourth kind: pick a file, preview it with `?against=empty`, choose mods and settings, plus Seed and World generation as for Blank; `POST /worlds` with `start_from: "modpack"`; refusals stay in the dialog (MODS_CHANGED previews again)
  - [x] The Worlds page shows a ready modpack world's `missingDependencies` (progress and failure already shown by Story 34.4)
  - [x] Tests; Monitor cannot create worlds (unchanged role handling)
- [x] Task 4: The web tests show no act(...) warnings, and their console output always shows + tests (AC 7)
  - [x] Find and fix each warning's cause in GameConfigPanel, ModsPage, ScheduledRestartsSetting, WorldBadge, EchoParent, BrowseTab and any other found
  - [x] Vitest shows passing tests' console output whatever the environment (config), CI output stays readable
- [x] Task 5: README "RiftLauncher modpacks" (AC 6)
- [x] Task 6: E2E, validation and story to review (AC 8)
  - [x] E2E: importing into the active world and creating a world from a pack, in the CI set, mod database answers from fixtures
  - [x] Merge `story/34-4-a-new-world-from-a-modpack` if it moved past `4fc3ecc6`; `just check`, `just test-e2e-ci`, `just semgrep`; Dev Agent Record and File List; story to review

## Dev Notes

### Base and scope

- **Based on Story 34.4 at `4fc3ecc6`** (in review), which holds Stories 34.1 to 34.4's API. If its branch moves, it is merged (never rebased) before review, and the Dev Agent Record names the head merged.
- **Story 34.5** (the Export modpack dialog on the same Installed tab, Public address in Settings) is on `story/34-5-the-web-exports-a-modpack`, not in this base; the coordinator joins the two afterwards. So this story's change to `InstalledTab.tsx` is one button and one dialog, and its client code is in new files (`api/modpack.ts`, `hooks/use-modpack.ts`), with its types appended at the end of `api/types.ts` (34.5 adds its types after the copy types), to keep the join small.
- Not here: resolving dependencies (ADR-3 decision 9), importing bookmarks (Deferred).

### The API contract

- Preview: Story 34.2, "The preview's answer" (`POST /mods/modpack/preview?against=active|empty`, the file's bytes as the body; any role). `disk.text` only for Admin; `text_omitted` `monitor`, `same`, `too-large`, `not-utf8`.
- Import: Story 34.3, "The import's request and answer" (`POST /mods/modpack/import`, Admin; `{pack, fingerprint, mods: [{modid, version?}], settings: [key]}`, `pack` = `JSON.parse` of the file; 409 `MODS_CHANGED` previews again).
- New world: Story 34.4, "The request and the answer" (`POST /worlds` with `start_from: "modpack"`, `modpack`, `mods`, `settings`, plus `seed`, `play_style`, `world_options`, `map_size_y`; `copy_players_from` and `copy_mod_config` refused; no fingerprint; the world's `error_message` and `missing_dependencies`).
- The pack's keys (`gameVersion`, `lastLaunched`) must reach the API as the file has them: the API client turns camelCase request keys into snake_case, so `pack` and `modpack` go as opaque keys.

### Decisions (planner level)

1. **Monitor opens the dialog too** ("Preview modpack…"), since FR439 lets any role preview and ADR-5 decision 5 says Monitor can preview; ADR-5 decision 3 wrote "(Admin)" for the import itself. Monitor gets no Import button and a note.
2. **The preview is a query keyed by the picked file** (a counter per pick), like the copy dialog's comparison: an import's settling invalidates it, `MODS_CHANGED` refetches it, and a new answer resets the choices to the preview's `chosen`.
3. **The diff is a small line diff in `lib/line-diff.ts`** (no diff library in the web); above a size limit it says the files are too large to compare line by line and gives both sizes.
4. **A made download in the mod database replay** (found while writing the E2E). The CI set's first pass cannot reach the mod database at all, and the second pass replays only real recorded answers, none of them a download. A world from a pack must download its mods, so `modpack-new-world.spec.ts` (`@moddb`) needs one: `web/e2e/fixtures/moddb/download-carryon-1.14.3.zip` answers `/download?fileid=113014` (Carry On 1.14.3 in the recorded `/api/mod/carryon`). It is a 373-byte zip whose `modinfo.json` names carryon 1.14.3, made for the test rather than recorded, so the repository holds no third-party mod. Its manifest entry has the new trim `made` and `content_type` `application/zip` (the replay already served any content type); `scripts/moddb-record.py` never fetches or rewrites a `made` entry and `--only` refuses one (`test-moddb-record.sh`); `test-e2e-ci.sh` checks a `made` file is a zip with a `modinfo.json`. The import into the active world (`modpack-import.spec.ts`, `@worlds`, first pass) uses enabling, removal and settings, which need no mod database; its pack's unknown mod shows as one that can't be chosen, since the lookup fails there.
5. **The import dialog's client code in new files** (`api/modpack.ts`, `hooks/use-modpack.ts`, `lib/modpack-*.ts`, `features/mods/ImportModpackButton.tsx`), its types at the end of `api/types.ts`, its query keys away from Story 34.5's, and its button test in its own file, so the join with Story 34.5 touches `InstalledTab.tsx` in one import and one line.

### Testing

- Follow `CopyModsDialog.test.tsx` and `NewWorldDialog.test.tsx` (fetch stubbed, `renderWithProviders`-style wrappers); check new tests for act() warnings with `env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web <file>`.
- E2E: the CI set's first pass cannot reach the mod database; the second pass replays recorded answers (`web/e2e/README.md`).

### References

- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (ADR-3, ADR-4, ADR-5)
- `_bmad-output/planning-artifacts/epics.md`, "Story 34.6"; `prd.md` FR439 to FR444
- Stories 34.2, 34.3, 34.4 (contracts above); `bd show VSS-cm1p`; `bd comments VSS-xw1f`
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**Base and merge.** Branch made from `4fc3ecc6` (Story 34.4 in review). Before review `story/34-4-a-new-world-from-a-modpack` had moved to `1751702a` ("mark story 34.4 done": its story file and `sprint-status.yaml`); merged as `06510a54`, no conflict. `just check`, `just semgrep` and `just test-e2e-ci` were run again after the merge.

**act(...) warnings (AC 7, VSS-cm1p).** Found with `env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web` (three full runs, plus `src/features/mods/` and single files repeated); each cause fixed in the test, none by filtering output:

- `WorldBadge.test.tsx`: "links to the Worlds page" clicked the link outside act (a `MemoryRouter` update): the click is in `act`. Three "shows nothing …" tests slept one tick outside act while the query's error or empty answer reached the badge: they wait for the read to settle (`readSettled`), then take the notifying tick inside act.
- `GameConfigPanel.test.tsx`: "does not refetch the settings while a save is in flight (M1)" ended with the save still pending and resolved it as the test ended, so it settled after the test, and refetched the status outside act: the refetches are in act and the test waits for the save to finish (`settledSave`). "a successful change keeps the new value (AC 4)" awaited `import('sonner')` after the click, and the save settled during that await, outside act: the import comes before the click and the test waits for the save and the reads to finish. The 502 test had the same order and was changed the same way.
- `ScheduledRestartsSetting.test.tsx` (the `EchoParent` and `ScheduledRestartsSetting` warnings): `addTime` committed a time with a synchronous `fireEvent`, and the save's mocked answer updated the editor and the echoing parent a microtask later, while the caller's `await addTime()` was outside act and outside `waitFor`: the commit is in an async `act`.
- `ModsPage.test.tsx` ("An update to BrowseTab", intermittent; the warning 34.5's worker saw from the Browse tab): the history tests' `settle()` slept 50 ms outside act while the Browse tab's list answered: the sleep is in `act`. Five repeated runs of `BrowseTab.test.tsx` and `ModsPage.test.tsx` show no other.

Every run now shows no act warning. The only console output left is React's "Encountered a script tag while rendering React component" in `App.test.tsx` and `App.no-key.test.tsx`: `next-themes`' ThemeProvider renders an inline script meant for server rendering (a follow-up, not an act warning).

**Vitest's console (AC 7).** Vitest 5 uses the `minimal` reporter when std-env's `isAgent` is true (`AI_AGENT`, `CLAUDECODE` …), and that reporter sets `silent: 'passed-only'`. `web/vitest.config.ts` now sets `reporters` to `['default']`, plus `'github-actions'` on GitHub Actions as Vitest's own default adds it, so CI's output is what it was. Checked: a throwaway test's `console.warn` shows in an agent's `just test-web`, and with `GITHUB_ACTIONS=true`.

**Checks (2026-12-20, about 6:40 PM ET, before the merge of 34.4's docs-only head):** `just check` exit 0: API 6892 passed, web 5312 passed (205 files), every script test passed (`test-moddb-record.sh` 36, `test-e2e-ci.sh` 78), ruff, Prettier, pyright and tsc clean. After the merge: `just semgrep` 0 findings (280 rules, 361 files); no `nosemgrep`.

**E2E (about 6:46 PM ET, after the merge):** image `vss-34-6-e2e` built from the branch, `E2E_IMAGE=vss-34-6-e2e just test-e2e-ci` exit 0: 440 untagged passed, 7 `@worlds` passed (5 before, plus `modpack-import.spec.ts`'s 2), API E2E 4 passed, 28 `@moddb` passed on the replay (27 before, plus `modpack-new-world.spec.ts`), and no mod database request went past the replay. The image was removed afterwards.

### Completion Notes List

- AC 1, 2, 4, 5: `ImportModpackButton` on the Installed tab opens `ImportModpackDialog`; `ModpackPreview` shows the groups (to add, other version with downgrades marked, to enable, not in the pack, other release offered, can't be chosen with the preview's reason, already as listed), the settings with a line diff or why there is none (`textOmitted`), the bookmarks, the game version warning and what RiftLauncher dropped; the starting choice is the preview's `chosen`. Import sends `{pack, fingerprint, mods, settings}` with substitutes' versions; `ImportResult` shows done, failed, not tried, settings written / unchanged / failed / not tried, the backup folder, missing dependencies and the restart. `MODS_CHANGED` previews again (the hook invalidates the preview). Tests: `ImportModpackDialog.test.tsx` (20), `ImportModpackButton.test.tsx`, `use-modpack.test.tsx`, `modpack.test.ts`, `modpack-file.test.ts`, `line-diff.test.ts`; E2E `modpack-import.spec.ts`.
- AC 3: "From a modpack…" in `NewWorldDialog` (file, preview against an empty world, choice, seed, World generation; no players, which the API refuses); `createRequestFrom` sends the pack and choices; `MODS_CHANGED` previews again. The Worlds page lists a ready modpack world's missing dependencies. Tests: `NewWorldDialog.test.tsx` (7 new), `world-display.test.ts`, `WorldsPage.test.tsx`, `worlds.test.ts`; E2E `modpack-new-world.spec.ts`.
- AC 6: README "RiftLauncher modpacks", after "Mods added by hand".
- AC 7: above.
- AC 8: above; `just check` green, E2E in the CI set.
- The active world changing while the dialog is open resets every query (Epic 31's `useRefreshOnWorldChange`), so the preview is read again for the new world and the choice starts again; a result already shown stays.

### File List

- `README.md` (modified)
- `_bmad-output/implementation-artifacts/34-6-the-web-imports-a-modpack.md` (new)
- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (modified: ADR-5 decision 3 note)
- `scripts/moddb-record.py`, `scripts/tests/test-moddb-record.sh`, `scripts/tests/test-e2e-ci.sh` (modified)
- `web/e2e/README.md`, `web/e2e/fixtures/moddb/manifest.json` (modified); `web/e2e/fixtures/moddb/download-carryon-1.14.3.zip`, `web/e2e/modpack-import.spec.ts`, `web/e2e/modpack-new-world.spec.ts` (new)
- `web/vitest.config.ts` (modified)
- `web/src/api/modpack.ts`, `web/src/api/modpack.test.ts` (new); `web/src/api/query-keys.ts`, `web/src/api/types.ts`, `web/src/api/worlds.ts`, `web/src/api/worlds.test.ts` (modified)
- `web/src/hooks/use-modpack.ts`, `web/src/hooks/use-modpack.test.tsx` (new); `web/src/hooks/use-mods.ts` (modified: `invalidateModDetails` exported)
- `web/src/lib/line-diff.ts`, `line-diff.test.ts`, `missing-dependency.ts`, `missing-dependency.test.ts`, `modpack-choice.ts`, `modpack-file.ts`, `modpack-file.test.ts` (new)
- `web/src/features/mods/ImportModpackButton.tsx`, `ImportModpackButton.test.tsx`, `ImportModpackDialog.tsx`, `ImportModpackDialog.test.tsx`, `ModpackFileInput.tsx`, `ModpackPreview.tsx` (new); `InstalledTab.tsx`, `InstalledTab.test.tsx`, `ModsPage.test.tsx` (modified)
- `web/src/features/game-server/NewWorldDialog.tsx`, `NewWorldDialog.test.tsx`, `WorldsPage.tsx`, `WorldsPage.test.tsx`, `world-display.ts`, `world-display.test.ts`, `GameConfigPanel.test.tsx` (modified)
- `web/src/features/settings/ScheduledRestartsSetting.test.tsx`, `web/src/components/layout/WorldBadge.test.tsx` (modified)
- `web/tests/modpack.ts` (new)
