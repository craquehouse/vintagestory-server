# Story 32.6: The Web Copies a Mod List Onto the Active World

Status: review

<!-- Implements Epic 32 ADR-5 decisions 3, 4 and 6 (and decision 5 for the new dialog only). FR421, FR422, FR423; closes VSS-hnt1 (the orchestrator closes the bead). Branch story/32-6-the-web-copies-a-mod-list-onto-the-active-world, stacked on story/32-4 (PR #309), which adds the API; the PR targets main once #309 is merged. Web only, on the Mods page and the mod hooks. Story 32.5 changes the Worlds page and VSS-wshu's existing places in parallel: this story does not touch them. -->

## Story

As an **administrator**,
I want **to see how another world's mods differ from the active world's and copy the ones I choose**,
so that **I move a tested mod set safely**.

## Acceptance Criteria

1. **Given** the Installed tab with more than one world, **then** an Admin has "Copy from world…", which shows the differences grouped, all checked, and copies the checked ones (FR421, FR422; ADR-5 decision 3).
2. **Given** `MODS_CHANGED`, **then** the dialog says the lists changed and compares again.
3. **Given** a Monitor key, **then** the comparison shows but nothing can be copied.
4. **Given** the game stopped, **then** enabling, disabling or removing a mod never shows the restart banner, not even briefly; running, it shows as the API answers (FR423; ADR-5 decision 4; closes `VSS-hnt1`).
5. `just check` green; E2E for copying a mod list in the CI set.

## Tasks / Subtasks

- [x] Task 1: Enable, disable and remove take the restart notice from the API's answer + tests (AC 4)
  - [x] `useSetModEnabled` (`web/src/hooks/use-mods.ts`): `onMutate` changes only the row's `enabled`, never `pendingRestart`; `onSuccess` writes `pendingRestart: true` into the cached list only when the answer's `pendingRestart` is true (an answer of false leaves the cached value: an earlier change may still need the restart); the rollback in `onError` restores only the row.
  - [x] `useRemoveMod`: `onMutate` removes the row and leaves `pendingRestart`; `onSuccess` as above.
  - [x] Tests (`use-mods.test.tsx`): while a toggle or remove is in flight the cached `pendingRestart` stays false; an answer with `pending_restart: true` sets it before the refetch; with `false` it stays false; the rollback restores the row. A `PendingRestartBanner` test renders the banner with a stopped game, disables and removes a mod with answers of `pending_restart: false`, and records the banner on every render: it never appears. Running (answer `true`), it appears.
- [x] Task 2: "Copy from world…" opens a comparison with another world + tests (AC 1, 3)
  - [x] Types (`web/src/api/types.ts`): `ModCopyChangeKind`, `ModCopySide`, `ModDifference`, `ModComparisonData` (`from`, `active`, `differences`, `fingerprint`, `hasModConfig`), `ModCopyRequest`, `ModCopyFailure`, `ModCopyResultData`. API functions (`web/src/api/mods.ts`): `compareMods(from)` (`GET /mods/compare?from=`), `copyModsFrom(request)` (`POST /mods/copy-from`, body `from`, `fingerprint`, `slugs`, `copyModConfig`, turned into snake_case by the client).
  - [x] Query key `queryKeys.mods.compare(from)` = `['mods', '@compare', from]` ('@' cannot start a mod ID, and it is three long, so neither the detail predicate nor `invalidateInstalledMods` touches it). `useModComparison(from)`: enabled only with a world, no polling, `staleTime: 0`, no retry for a 4xx.
  - [x] `CopyModsDialog` (`web/src/features/mods/CopyModsDialog.tsx`): a world picker listing the other worlds (`useWorlds`); a world not `ready` is listed but cannot be chosen. Once chosen, the differences grouped in the order Added, Removed, Other version, Enabled or disabled, each row with the mod's name, slug and both sides (version, enabled state); "No differences" when there are none; a refusal (`WORLD_BUSY`, `MODS_SOURCE_UNREADABLE`, ...) shows its message.
  - [x] `InstalledTab`: the button shows when the worlds list has more than one world: "Copy from world…" for an Admin, "Compare with world…" for a Monitor (ADR-5 decision 6: a Monitor sees the comparison).
  - [x] Tests (`CopyModsDialog.test.tsx`, `InstalledTab.test.tsx`): the button hidden with one world and shown with two, with each label; the active world not offered; a world not ready not choosable; the groups and their rows; no differences; a refusal's message.
- [x] Task 3: Choose the differences and copy them + tests (AC 1, 2, 3)
  - [x] For an Admin: each difference has a checkbox, all checked when a comparison arrives; each group has a checkbox that checks or clears the group (mixed when partly checked); "Also copy mod settings" unchecked (disabled with a note when the other world has no `ModConfig/`). "Copy N changes" sends the comparison's fingerprint and the checked slugs; disabled with none checked.
  - [x] `useCopyModsFrom()`: the dialog reports every error itself, so the hook silences the global toast (`onError: () => {}` with the comment) and the one caller passes `onError` to `mutate`. Settles: `invalidateInstalledMods`, the mod details, and the comparison.
  - [x] The answer: all done shows what was copied, and the restart note when `pendingRestart`; a part failure (`failed`) shows, in an alert, the changes made and the one that failed with its message, and that nothing after it was done. `MODS_CHANGED` says the lists changed since the comparison, compares again and checks every difference again. Another refusal shows its message.
  - [x] Monitor: no checkboxes, no settings option, no Copy button; the note "Only an Admin can copy mods."
  - [x] Tests: all checked by default; unchecking one leaves it out of the request; a group checkbox; settings off by default and sent when checked; the request body; success; a part failure; `MODS_CHANGED` refetches and says so; the Monitor view; one error toast at most.
- [x] Task 4: The dialog at narrow widths and with a wide font, and the E2E test + tests (AC 1, 3, 5)
  - [x] The dialog scrolls its list (`max-h` with `overflow-y-auto`), and long names, slugs and versions wrap (`min-w-0`, `break-words`) so nothing overflows at 390px or with a wide font.
  - [x] `web/e2e/copy-mod-list.spec.ts`, untagged (the CI set's first pass), only in the throwaway container: creates a blank world `E2E copy …` through the API, writes a small mod archive into its `Mods/` with `docker exec` (the world's data folder, `/data/worlds/<id>`), opens "Copy from world…", picks the world, leaves only that mod checked (other specs change the active world's mods in parallel, so their differences are never copied), copies, and sees the mod on the Installed tab. Retries the compare-and-copy on `MODS_CHANGED`, which a parallel spec can cause (up to three attempts in all), waiting each time for the comparison the dialog makes again. Checks at 390px with a widened font that the dialog does not scroll sideways. Afterwards (also after a failure) removes the mod from the active world and deletes the worlds it created. A Monitor test sees the comparison and no Copy button (skipped without a Monitor key).
  - [x] `web/e2e/README.md`: the new spec under "Tests that change the throwaway stack", and the counts.
- [x] Task 5: Validation (AC 5)
  - [x] `just check` green; `just test-e2e-ci` run and its result recorded; move the story to review.

## Dev Notes

### What the code gives (checked at `a38e8d6c`, story/32-4 head)

- **API (Story 32.4):** `GET /api/v1alpha1/mods/compare?from=<id>` (any role) answers `from`, `active`, `differences` (each `slug`, `name`, `change` in `added | removed | version | enabled`, `from_mod`, `active_mod`, each side `filename`, `version`, `enabled`, `source`, `source_url`, `asset_id`, null for the missing side; sorted by slug), `fingerprint`, `has_mod_config`. Refusals: 404 `WORLD_NOT_FOUND`, 400 `MODS_COPY_SAME_WORLD`, 409 `WORLD_BUSY` (not ready), 409 `MODS_SOURCE_UNREADABLE`, 502 `WORLDS_INVALID`.
- `POST /api/v1alpha1/mods/copy-from` (Admin): body `from`, `fingerprint`, `slugs`, `copy_mod_config` (default false), extra fields refused. Refusals change nothing: the compare's, 409 `MODS_CHANGED`, 409 `MODS_BUSY`, 409 `WORLD_BUSY`, 400 `VALIDATION_ERROR` (a slug that is not a difference). Once started, 200 with `copied` (`slug`, `change`), `failed` (null or `slug`, `change`, `code`, `message`; slug and change null for a mod settings failure), `mod_config_files`, `pending_restart`.
- The client (`web/src/api/client.ts`) turns keys both ways, so `from_mod` arrives as `fromMod`. `from` stays `from`.
- **The flash (VSS-hnt1):** `useSetModEnabled` writes `pendingRestart: true` in `onMutate` (`withEnabled(list, slug, enabled, true)`) and `useRemoveMod` does too; `PendingRestartBanner` reads `useModsPendingRestart()` from the same cache, so it shows until the refetch in `onSettled` answers false. The API's own answer (`pending_restart`) is true only when the game runs and the change was made (`services/mods.py` `_enable_entry`, `_disable_entry`, `_remove_entry`). That answer says whether **this** change needs a restart, not the global state, so a false answer must not clear a true cached value.
- The toasts in `InstalledTab` (`handleToggled`, `handleRemoved`) read `isServerRunning`, not the cache; they are not the flash.
- `useWorlds()` (`hooks/use-worlds.ts`) gives `active`, `primary`, `worlds` (`id`, `name`, `state`, ...); any role can read it.
- Mutation error rule (`project-context.md`): `useCopyModsFrom` silences the default toast and the dialog, its only caller, passes `onError` to `mutate`.
- There is no checkbox component in `components/ui`; `InstallVersionDialog` uses a native `<input type="checkbox">`. Use native checkboxes with labels (the group checkbox sets `indeterminate` through a ref).

### Decisions in this story

- **A Monitor gets the button too**, labelled "Compare with world…", because ADR-5 decision 6 and AC 3 say a Monitor sees the comparison. AC 1's "an Admin has Copy from world…" is the Admin's label.
- **Checked state resets with each comparison**: every new answer (a world picked, a compare again after `MODS_CHANGED`) checks every difference, as ADR-5 decision 3 says.
- **The E2E test is untagged**, as the orchestrator asked: it does not switch worlds, and other untagged specs already install into the active world in parallel. It copies only its own mod, so the mods other specs add or remove meanwhile are never copied or removed.

### Testing

Component tests mock `fetch` as `InstalledTab.test.tsx` and `UpdateAllDialog.test.tsx` do, with a fresh `QueryClient`. The no-flash test records `queryByTestId('pending-restart-banner')` on every render (a component that renders the banner and calls a ref), so a banner shown for one render fails it.

### References

- `_bmad-output/planning-artifacts/epics.md` "Story 32.6"
- `_bmad-output/planning-artifacts/architecture/epic-32-making-and-remaking-worlds.md` "Facts Checked in the Code" (Mods, the flash) and ADR-5 decisions 3 to 6
- `_bmad-output/implementation-artifacts/32-4-the-api-copies-a-mod-list-onto-the-active-world.md`
- `project-context.md` (web rules, commit format)
- `web/e2e/README.md` (tags, throwaway container), `web/e2e/worlds.spec.ts` (creating and deleting worlds), `web/e2e/file-browser-new-directory.spec.ts` (`docker exec`)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- `just check` (2026-12-18): API 5393 passed, web 4869 passed (190 files), lint, typecheck and script tests green.
- `just test-e2e-ci` (2026-12-18, image built from this branch as `vss-326-e2e`, `--platform linux/amd64`, passed with `E2E_IMAGE`; removed afterwards): untagged 270 passed, 3 failed; `@worlds` 3 passed; API E2E 4 passed; `@moddb` 27 passed. Both `copy-mod-list.spec.ts` tests passed in it (and alone, 2 passed). The 3 failures are all in `layout-widths.spec.ts`: the installed mods table at 1024px (sidebar expanded) and the Settings tabs at 320px (fit and 44px height), the places `VSS-wshu` names. They fail the same way with an image built from the base commit `a38e8d6c` (story/32-4), so they come from this machine's browser font, not from this story; Story 32.5 handles `VSS-wshu`.
- After the code review fixes (2026-12-18): `just check` green (API 5480 passed, web 4877 passed in 190 files). `just test-e2e-ci` with an image of the review head (`vss-326-e2e`, removed afterwards): untagged 270 passed, 3 failed (the same three `layout-widths.spec.ts` tests as above), `@worlds` 3 passed, API E2E 4 passed, `@moddb` 27 passed. Then `copy-mod-list.spec.ts` with four specs that change the active world's mods, `--repeat-each=4`: 28 passed (both copy tests passed all four times), `@moddb` 24 passed.

### Completion Notes List

- Task 1 (VSS-hnt1): `useSetModEnabled` and `useRemoveMod` no longer write `pendingRestart: true` in `onMutate`; `notePendingRestart` sets it in `onSuccess` only when the answer says so, and a false answer leaves the cached value. The banner test with the game stopped watches the DOM with a `MutationObserver` through disable, enable and remove; it failed on the old hooks (the banner appeared) and passes now.
- Task 2: `compareMods`, `queryKeys.mods.compare(from)`, `useModComparison(from)` (not polled, no retry for a 4xx); `CopyModsDialog` picks another world (one being created or failed is listed but cannot be picked) and shows the differences grouped with both sides (`active → other`). The Installed tab shows the button with more than one world: "Copy from world…" for an Admin, "Compare with world…" for a Monitor. The worlds list is read defensively (`worlds?.length`), since other tests answer every URL with one body.
- Task 3: an Admin checks the differences (all checked on every new answer, tracked by the answer object, so a compare again re-checks all), a group checkbox checks or clears its group (`indeterminate` when partly checked), "Also copy mod settings (ModConfig)" is unchecked and disabled when the other world has none. `useCopyModsFrom` silences the global toast (the dialog is its only caller and shows every error inline) and refetches the installed mods, the details and the comparison when it settles. The result shows what was copied and the restart note; a part failure is an alert naming where it stopped and what was made before; `MODS_CHANGED` says so, and the refetched comparison is checked again. A Monitor sees the rows with no checkbox, no settings option and no Copy button, and the note "Only an Admin can copy mods."
- Task 4: the dialog's list scrolls (`max-h-[50vh]`), names, mod IDs and versions wrap (`min-w-0`, `break-words`, `break-all` for IDs). `copy-mod-list.spec.ts` (untagged): the Admin test runs at 390px with `letter-spacing: 0.12em` added and checks no sideways scrolling in the dialog or the page, copies only its own planted mod (retrying on `MODS_CHANGED`), and sees it on the Installed tab; the Monitor test sees the comparison with no checkbox or Copy button and sends no copy. The two run serially: the API creates one world at a time (409 otherwise, seen on the first run). `zipOf` moved to `e2e/zip.ts` to share it with the Story 28.4 spec. `test-e2e-ci.sh` checks that the new spec names the script's container, as for the other specs that change the throwaway stack.

### Code Review (2026-12-18)

Reviewer: Gemini Helium (thought level high), read-only; verdict "approve with fixes". Each finding was checked against the code first; all ten held.

1. **(High) The E2E retry did not wait for the comparison made again after `MODS_CHANGED`.** Confirmed: the old comparison stayed on screen with its checkboxes enabled while the refetch ran; the test unchecked them, `toHaveText('Copy 1 change')` passed on the disabled button, and Playwright's click waited for it to be enabled, which happened only when the late answer had checked every difference again, so the click could send all of them. Fixed in both places. The dialog: nothing can be chosen while a comparison loads or a copy runs (`canChoose`: the difference and group checkboxes, the settings option and Copy are disabled), and "Comparing…" shows during a refetch too, not only the first load. The spec: before each attempt it waits until no comparison is loading; it sets up `page.waitForResponse` for `GET /mods/compare` before clicking Copy and awaits it (and the loading state) after the outcome; it asserts "Copy 1 change" and enabled right before the click. Test: `CopyModsDialog.test.tsx` "says the lists changed, compares again and checks everything again (MODS_CHANGED)" holds the second comparison back and checks the old rows and Copy are disabled until it answers (fails without the fix).
2. **(Medium) E2E cleanup could leak worlds.** Confirmed. `createReadyWorld(request, created)` records the id as soon as the API answers 202; `afterEach` runs every removal and deletion, collects their failures and reports them together; `removeMod` retries `409 MODS_BUSY` (up to 10 times, a second apart).
3. **(Medium) The world picker stayed enabled during a copy.** Confirmed (`pickWorld` calls `copy.reset()`, losing the answer). The Select is disabled while `copy.isPending`. Test: "cannot change the world or the choice while the copy runs" (fails without the fix).
4. **(Low) Alerts and the description could widen the dialog.** Added `min-w-0` to the `MODS_CHANGED` notice, the copy error and the comparison error, and `min-w-0 break-words` to the `DialogDescription`. Layout only: jsdom does not lay out, so there is no unit test; the E2E's no-sideways-scroll check at 390px covers the dialog as a whole.
5. **(Low) A group's title was not a label.** The title is now a `<label htmlFor>` of the group checkbox (Admin only; a Monitor has no checkbox), so a click on it checks or clears the group with the same tri-state behaviour; the checkbox keeps its `aria-label` ("All added"). Test: "checks or clears a group from its title, which labels the group's checkbox".
6. **(Low) `CopyModsDialog.test.tsx` assigned `globalThis.fetch`.** Now `vi.stubGlobal('fetch', …)` with `vi.unstubAllGlobals()` in `afterEach`. The Story 32.6 block of `PendingRestartBanner.test.tsx` was rewritten anyway (finding 7) and uses the same; the older blocks of the pre-existing files are left as they are.
7. **(Low) Missing tests.** Added: the running-game banner test for disable, enable and remove (`it.each`), each holding the API's answer back until the test checks, past `onMutate` (row changed in the cache, request sent, mutation pending), that no banner shows, then releasing it (all three fail with the old `onMutate` that wrote `pendingRestart: true`); `useCopyModsFrom` in the "what a change to the installed mods refetches" table; a `failed` world listed and disabled in the picker; `MODS_CHANGED` when comparing again fails and when it finds no differences.
8. **(Nit) The `MODS_CHANGED` notice said "compared again: check the changes" whatever the outcome.** The notice now follows the comparison: "Comparing again…" while it loads, "Comparing again failed." (the error shows below), "Compared again, the worlds no longer differ.", or "They were compared again: check the changes and copy again." Tests: the three `MODS_CHANGED` tests.
9. **(Nit) Task 4 said "retries once"; the spec allows three attempts.** Task 4 now says up to three attempts.
10. **(Nit) A copy's result could stay after the active world switched.** `CopyModsDialog` remounts its content when the worlds list names another active world while open (the first answer of the list is not a change), so the picked world, the comparison and the result start again. Test: "starts again when another world becomes active while it is open" (fails without the fix).

Considered, not changed: `useRemoveMod`'s rollback restores the whole list snapshot taken in `onMutate`, not only the row; this predates the story (Task 1 changed only what it writes about `pendingRestart`), as the orchestrator directed.

**Re-check (2026-12-19, Gemini Helium, thought level high): approve.** All ten findings resolved. Fixed after it, with tests:

- A copy that is running when another world becomes active is let finish before the dialog starts again, and the dialog then says why it started again (the test holds the copy's answer back and fails without the fix).
- The comparison is not refetched when the browser reconnects (`refetchOnReconnect: false`), as it is not on window focus, so a choice in progress is never overwritten.

Left as they are: three Story 32.6 blocks in `use-mods.test.tsx` that assign `globalThis.fetch` like their neighbours; the group checkbox's `aria-label` beside its label; an unawaited response wait in the E2E spec when the outcome itself times out.

### File List

- `web/src/hooks/use-mods.ts`
- `web/src/hooks/use-mods.test.tsx`
- `web/src/components/PendingRestartBanner.test.tsx`
- `web/src/api/types.ts`
- `web/src/api/mods.ts`
- `web/src/api/query-keys.ts`
- `web/src/features/mods/CopyModsDialog.tsx` (new)
- `web/src/features/mods/CopyModsDialog.test.tsx` (new)
- `web/src/features/mods/InstalledTab.tsx`
- `web/src/features/mods/InstalledTab.test.tsx`
- `web/e2e/copy-mod-list.spec.ts` (new)
- `web/e2e/zip.ts` (new, `zipOf` moved out of `add-mod-from-file-or-link.spec.ts`)
- `web/e2e/add-mod-from-file-or-link.spec.ts`
- `web/e2e/README.md`
- `scripts/tests/test-e2e-ci.sh`
