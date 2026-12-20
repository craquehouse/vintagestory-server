# Story 34.6: The Web Imports a Modpack

Status: in-progress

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

- [ ] Task 1: The web client reads a modpack file, previews it, imports it and creates a world from it + tests (AC 1, 3, 4)
  - [ ] Types for the preview (`ModpackPreviewData`), the import's request and answer, and `CreateWorldRequest` with `startFrom: 'modpack'`, `modpack`, `mods`, `settings`
  - [ ] `api/modpack.ts`: `previewModpack(file, against)` (the file's bytes as the body), `importModpack(request)` (`pack` passed on as it is: `opaqueKeys`); `createWorld` passes `modpack` on as it is
  - [ ] `readModpackFile(file)`: the file's text and `JSON.parse` of it, a file that is not a JSON object refused with a sentence, a file over 8 MiB refused before reading
  - [ ] Hooks (`hooks/use-modpack.ts`): the preview as a query keyed by the picked file, never refetched behind the user's back; the import as a mutation that invalidates the installed mods, mod details, comparisons, the preview and the config files
  - [ ] Tests: the client's requests (raw body, `?against=empty`, the pack's keys untouched), the file reader, the hooks' invalidation
- [ ] Task 2: The Import modpack dialog on the Installed tab + tests (AC 1, 2, 4, 5)
  - [ ] "Import modpack…" button (every role; "Preview modpack…" for Monitor), the dialog self-contained in `features/mods/ImportModpackDialog.tsx`
  - [ ] File picker; the preview's groups as `CopyModsDialog` groups: to add, other version (downgrades marked), to enable, not in the pack (unchecked), substitutes offered, cannot be chosen (not on the mod database, lookup failed, no compatible release, uploaded or linked), settings (unchecked, each with a diff against the file on disk or why there is none), the pack's bookmarks (shown only); the game version difference as a warning; what RiftLauncher's reader dropped; starting choices from `chosen`, choosability from `choosable` and `blocked_reason`
  - [ ] Import (Admin) sends the checked rows (substitute versions) and keys with the fingerprint; the result: done, failed with its reason, not tried, settings written / unchanged / failed / not tried, the backup folder, missing dependencies (information), pending restart
  - [ ] `MODS_CHANGED`: says the list changed and previews again; a refused file (`MODPACK_INVALID` with `field`, `MODPACK_TOO_LARGE`, not JSON) shows its reason
  - [ ] Monitor: sees the preview, no Import button, a note saying only an Admin imports
  - [ ] Tests (Vitest, Testing Library), no `act(...)` warnings
- [ ] Task 3: "From a modpack…" in the New world dialog, and a modpack world's missing dependencies on the Worlds page + tests (AC 3, 5)
  - [ ] A fourth kind: pick a file, preview it with `?against=empty`, choose mods and settings, plus Seed and World generation as for Blank; `POST /worlds` with `start_from: "modpack"`; refusals stay in the dialog (MODS_CHANGED previews again)
  - [ ] The Worlds page shows a ready modpack world's `missingDependencies` (progress and failure already shown by Story 34.4)
  - [ ] Tests; Monitor cannot create worlds (unchanged role handling)
- [ ] Task 4: The web tests show no act(...) warnings, and their console output always shows + tests (AC 7)
  - [ ] Find and fix each warning's cause in GameConfigPanel, ModsPage, ScheduledRestartsSetting, WorldBadge, EchoParent, BrowseTab and any other found
  - [ ] Vitest shows passing tests' console output whatever the environment (config), CI output stays readable
- [ ] Task 5: README "RiftLauncher modpacks" (AC 6)
- [ ] Task 6: E2E, validation and story to review (AC 8)
  - [ ] E2E: importing into the active world and creating a world from a pack, in the CI set, mod database answers from fixtures
  - [ ] Merge `story/34-4-a-new-world-from-a-modpack` if it moved past `4fc3ecc6`; `just check`, `just test-e2e-ci`, `just semgrep`; Dev Agent Record and File List; story to review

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

### Debug Log References

### Completion Notes List

### File List
