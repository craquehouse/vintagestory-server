# Story 34.6: The Web Imports a Modpack

Status: done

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
3. **The diff is a small line diff in `lib/line-diff.ts`** (no diff library in the web); above a size limit it says the files are too large to compare line by line, and the row's status above it already gives both sizes (review: the message does not repeat them).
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

## Review Follow-ups

The reviewer passed the story with these findings (2026-12-20); each was checked against the code before changing it. All but the first held.

- [x] **[Medium] A stale import result stays visible when a later import starts or fails.** Did not hold: TanStack Query v5's `MutationObserver.mutate()` builds a new `Mutation` for every call, whose state starts with `data: undefined` (`@tanstack/query-core` 5.108.4, `mutationObserver.ts`, `mutation.ts` `getDefaultState`), so `importing.data` is empty while the second import runs and after it fails. No code change. A test reproduces the reviewer's case (a first import succeeds, a second answers 409 `MODS_CHANGED`) and checks that the first result is gone while the second runs and after its refusal, as a regression guard; it passes on the reviewed code too.
- [x] **[Medium] `SettingDiff` recomputed the line diff at every render.** `ModpackPreview.tsx` `SettingDiff` is wrapped in `memo` and computes `lineDiff` and `withContext` in a `useMemo` on `[before, after]`. Test: `lineDiff` is wrapped in a `vi.fn` calling the real one (`vi.mock` with `importOriginal`); with a diff open, checking two boxes and a group adds no call.
- [x] **[Low] The import dialog could be closed while an import ran.** `ImportModpackDialog` ignores a close while `useIsMutating({ mutationKey: IMPORT_MODPACK_MUTATION_KEY })` is above 0, as `NewWorldDialog` does while busy. Test: Escape and the Close button do nothing while the import is held, and Escape closes it once the result shows.
- [x] **[Low] `NewWorldDialog` said the pack was previewed again while it was still reading or after it failed.** The dialog keeps a `modsChanged` flag and says `modpackChangedText(modpackPreview)`; the state-aware ending is now `previewedAgainText(preview, next)` in `lib/modpack-file.ts`, shared with the import dialog's `modsChangedText`. Tests: the existing MODS_CHANGED test waits for "It was previewed again: check the mods and create again."; a new one holds the second preview ("Previewing again…") and fails it ("Previewing again failed."); `previewedAgainText`'s three states in `modpack-file.test.ts`.
- [x] **[Low] An old world's import result stayed above another world's preview.** `ImportModpackDialog` mirrors `CopyModsDialog`: it reads the worlds list, and when the active world changes (not the list's first answer) and no import runs, it remounts its content (`shownFor`, `generation` as the key) with the notice "Another world became active, so this started again. Any import that was running has finished; the Installed tab shows the active world's mods." The file must be picked again, as the copy dialog's world must. Tests: a result shown, then another active world: the notice, no result, no preview, no file; and an import held while the world changes keeps the dialog until it answers, then starts again. The Completion Notes' last line is updated.
- [x] **[Nit] The `MODS_CHANGED` text named only the world's mods.** It now says "The world’s mods, or the releases the mod database offers, changed since the preview, so nothing was imported." (Story 34.3: the release offered for a chosen mod changing answers `MODS_CHANGED` too.) The existing test checks the sentence.
- [x] **[Nit] `SettingDiff`'s too-large message vs Dev Notes decision 3.** Decision 3 now says the row's status already gives both sizes (the `differs` status reads "Differs from the file on disk (A → B)"; a `new` file diffs against nothing, so it is never too large), and a comment at the message says so.
- [x] **[Nit] The README's "Export modpack…" paragraph** checked against `story/34-5-the-web-exports-a-modpack` (`ExportModpackDialog.tsx`, `ApiSettingsPanel.tsx`, its story): config files Admin only (already said); the bookmark's **Public address** is now placed where 34.5 puts it, "set with an Admin key in **VSManager** settings, **API Settings** tab", without the port; "left out and listed first" became "the dialog lists what is included and what is left out before anything is downloaded", as the dialog does.
- [x] **[Nit] Rapid file picks.** `ImportModpackDialog` and `NewWorldDialog` number each pick (`latestPick` ref) and drop a `readModpackFile()` that ends after a later pick, whether it read a modpack or failed. Tests (both dialogs): a held file (`heldFile` in `web/tests/modpack.ts`) picked first and finished after a second pick leaves the second file, its preview and no file error; one preview request.
- [x] **[Nit] `NewWorldDialog` kept the refusal banner on another kind.** Choosing a kind clears the error and the `MODS_CHANGED` flag. Test: a MODS_CHANGED banner goes on Blank, and another refusal goes on From a modpack….
- [x] **[Informational] The `next-themes` "Encountered a script tag" warning** in `App.test.tsx` and `App.no-key.test.tsx`: left. React 19 warns about the inline `<script>` next-themes' `ThemeProvider` renders; the only test-setup fix would be mocking the library, which hides it rather than fixing it.

### Second review (2026-12-20, `9c9179c5..daa4551c`): PASS WITH NITS

All real findings confirmed fixed; finding 1 confirmed false against `@tanstack/query-core` 5.108.4 (each `mutate()` builds a new `Mutation` whose `data` starts `undefined`). Remaining nits, accepted as they are:

- A world switch during an import waits for it to settle, then restarts the dialog with a notice that the import finished (as `CopyModsDialog` does), so its detailed result is not shown; the notice points to the Installed tab.
- The README writes "VSManager settings" where the page heading is "VSManager Settings" (the export dialog's link text uses the former).
- The memoization test asserts no recomputation on checkbox changes but not recomputation on a text change (guaranteed by `memo` and `useMemo` on the two strings).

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
- The active world changing while the dialog is open starts the dialog again with a notice, once no import runs (review: as `CopyModsDialog` does), so neither the old world's preview nor its result stays.

**Review follow-ups (2026-12-20, about 7:00 PM ET).** Each finding checked against the code first; finding 1 did not hold (see Review Follow-ups). Every new test was run against the reviewed code: the 7 new or changed `ImportModpackDialog` tests that cover a change and the 4 `NewWorldDialog` ones fail there and pass now; the stale-result test passes on both. `env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web` on the touched test files shows no console output. Since the dialog now reads the worlds list, `ImportModpackButton.test.tsx` expects that one request and still none about a modpack before a file is picked.

**Review checks (2026-12-20, about 7:20 PM ET):** `just check` exit 0: API 6892 passed, web 5325 passed (205 files), every script test passed, ruff, Prettier, pyright and tsc clean. `just semgrep` 0 findings (280 rules, 361 files); no `nosemgrep`. E2E: image `vss-34-6-fix-e2e` built from the branch (`--platform linux/amd64`, as `scripts/e2e-ci.sh` builds), `E2E_IMAGE=vss-34-6-fix-e2e just test-e2e-ci` exit 0: 440 untagged passed, 7 `@worlds` passed, API E2E 4 passed, 28 `@moddb` passed on the replay; the image was removed afterwards.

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
- `web/tests/modpack.ts` (new; review: `heldFile`, `gate`)
- Review follow-ups (modified): `README.md`, `web/src/features/mods/ImportModpackDialog.tsx`, `ImportModpackDialog.test.tsx`, `ImportModpackButton.test.tsx`, `ModpackPreview.tsx`, `web/src/features/game-server/NewWorldDialog.tsx`, `NewWorldDialog.test.tsx`, `web/src/lib/modpack-file.ts`, `modpack-file.test.ts`, `web/tests/modpack.ts`, this story file

### Join (chore/epic-34-done)

**Merge.** `chore/epic-34-done` was made from this branch at `daa4551c` and `story/34-5-the-web-exports-a-modpack` (`cc0bbdbe`) merged into it as `fa388c3d`, after `just check` passed on the merged tree. Three files conflicted:

- `sprint-status.yaml`: each story at its newer side's status (34-1 to 34-5 `done`, 34-6 `review` as on this branch); no status was set by hand.
- `web/src/features/mods/InstalledTab.tsx`: both buttons, "Export modpack…" first, then `<ImportModpackButton />`, after "Copy from world…"/"Compare with world…"; the export dialog stays at the end of the tab. Both stories are in the header comment. `InstalledTab.test.tsx` kept both stories' tests and adds one per role checking that both buttons are there, export before import, and that each opens only its own dialog.
- `web/e2e/README.md`: both specs in the `@worlds` row and both spec paragraphs (export, then import). Counts from `playwright test --list` on the joined tree: 484 tests, CI runs 477 (440 untagged, 9 `@worlds`: 5 `worlds.spec.ts`, 2 `modpack-export.spec.ts`, 2 `modpack-import.spec.ts`; 28 `@moddb`), 7 local-only. The 34.6 worker had predicted 483/476 with 8 `@worlds`; each spec has 2 `@worlds` tests, so it is 9.

`web/src/api/types.ts`, `query-keys.ts`, `use-mods.ts` and `scripts/tests/test-e2e-ci.sh` merged without conflict, with both sides kept (`test-e2e-ci.sh` checks both specs). `README.md` changed only on this side; its "RiftLauncher modpacks" section already describes both dialogs and the public address as 34.5 built them, so it was left as it is. After the merge, `useImportModpack`'s `onSettled` also invalidates 34.5's export previews (`queryKeys.mods.modpackPreviews`), since an import changes what an export would hold; `use-modpack.test.tsx` checks both variants' previews are invalidated after a success and a refusal.

**Nits cleared**, each in its own commit and ticked in its story:

- 34.3 second review: `evict_all()` skips pinned files (`1011c14f`); `pinned()` evicts on exit only when pins were held (`e1fef2ea`); a test for `_remove_own` leaving a working file swapped after this write made it (`6747e770`); `backup_key_reason` calls a top-level `.modpack-backup-*.json` a file named as a backup folder (`4ef1c248`); both mod cache logs name `slug` and `key` (`1d86ad41`).
- 34.4 review: `WorldCreateRequest.mods` and `settings` bounded as the import's choices (`ebe5da39`); the oversized non-modpack body's `MODPACK_TOO_LARGE` left, with the reason in `post_world`'s docstring and the story (`7f385938`).
- Not cleared: 34.4's third nit (commit `127ec99d` typed `refactor`) needs no code; it is the maintainer's to mention in the release notes.

**Checks on the joined tree (2026-12-20, about 7:20 PM ET, at `7f385938`):** `just check` exit 0: API 6904 passed (11 more than after the merge), web 5389 passed (208 files), every script test passed (`test-e2e-ci.sh` 80), ruff, Prettier, pyright and tsc clean. `just semgrep`: 0 findings (280 rules, 364 files); no `nosemgrep`. No act(...) warning in the touched web test files (`env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web`). E2E: image `vss-epic-34-join-e2e` built with `--platform linux/amd64` as `scripts/e2e-ci.sh` builds, `E2E_IMAGE=vss-epic-34-join-e2e just test-e2e-ci` exit 0: 440 untagged, 9 `@worlds`, API E2E 4 and 28 `@moddb` passed; the image was removed afterwards.
