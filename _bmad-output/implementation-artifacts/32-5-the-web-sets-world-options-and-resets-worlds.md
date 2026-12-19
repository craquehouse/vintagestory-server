# Story 32.5: The Web Sets World Options and Resets Worlds

Status: review

<!-- Implements Epic 32 ADR-5 decisions 1, 2, 5 and 6. FR416, FR419, FR420, FR424. Beads: VSS-ic59 (closes with Stories 32.1, 32.2 and this one) and VSS-wshu (closed by this story); the orchestrator closes them. Branch story/32-5-the-web-sets-world-options-and-resets-worlds, stacked on Story 32.3's branch (reviewed, not merged when this story started; 9505d988); rebase onto main once 32.3 merges. Web only. Story 32.6 (Mods page "Copy from world…" and the restart banner) is developed in parallel and owns the Mods page and the mod hooks: this story touches `components/ModTable.tsx` and `components/InstallVersionDialog.tsx` only for VSS-wshu's overflow. -->

## Story

As an **administrator**,
I want **world options in the New world dialog and a Reset action on the Worlds page**,
so that **I can make and remake worlds without touching files**.

## Acceptance Criteria

1. **Given** the New world dialog with Blank or Mods from…, **then** a closed "World generation" section offers the play style and options by category, prefilled from the primary, and creates the world with them; Copy of… does not show it (FR416; ADR-5 decision 1).
2. **Given** options not available, **then** the section is not shown and creation works with a seed.
3. **Given** Reset on any world, the primary included, **then** the dialog works as ADR-5 decision 2 says, and a refusal shows its reason (FR419, FR420).
4. **Given** a Monitor key, **then** the Worlds page shows no Reset (ADR-5 decision 6).
5. **Given** a wide default font, **then** the places `VSS-wshu` names and the new dialogs do not overflow at their widths, and the width specs run once with a wide font forced (FR424; ADR-5 decision 5).
6. `just check` green; E2E for resetting a world in the CI set.

## Tasks / Subtasks

- [x] Task 1: The world options and reset in the API client, and the form's rules + tests (AC 1, 2, 3)
  - [x] `apiClient` option `opaqueKeys`: the named fields' own keys are translated, the keys inside their values are not, so option codes (`worldClimate`) and a mod's `WorldConfiguration` keys reach the API and the page as the game writes them.
  - [x] Types: the `GET /world-options` answer, `World.resetAt`, the reset request and answer, `WorldSwitchReason` `world_resetting`, the reset refusal reasons; `CreateWorldRequest` gains `playStyle` and `worldOptions`.
  - [x] `fetchWorldOptions`, `resetWorld` (the id as `confirm`; `seed` left out to keep it); query key `worldOptions.all`; hooks `useWorldOptions`, `useResetWorld` (the answer's list into the cache, as the other world changes).
  - [x] `world-generation.ts`: the form's starting values from the primary (its `WorldConfiguration` over its play style's values over the defaults), a chosen play style's values, the request fields (only a chosen play style and the options that differ from what the world would get anyway), bools read from `true` or `"true"`.
  - [x] Tests: the client's opaque keys both ways; the API functions' requests; the form rules (prefill, unknown primary play style, values not offered, changing the play style, the defaults, nothing chosen sends nothing).
- [x] Task 2: The "World generation" section in the New world dialog + tests (AC 1, 2)
  - [x] `WorldGenerationSection`: closed by default; play style select, then each category's options (a select for a dropdown, a switch for a bool), labelled, with "Use the play style's defaults"; not rendered while the options load, when they are not available or cannot be read.
  - [x] The New world dialog shows it for Blank and Mods from… and not for Copy of…; the create request carries `playStyle` and `worldOptions` only when chosen; a `WORLD_OPTION_INVALID` refusal shows in the dialog.
  - [x] Tests: closed by default and opens; prefilled; play style change and defaults; the request with and without choices; hidden for Copy of…, when unavailable and when the read fails; creation with a seed only.
- [x] Task 3: Reset on the Worlds page + tests (AC 3, 4)
  - [x] A Reset button on every ready world's row, the primary and the active world included, for an Admin; none for a Monitor (the read-only note names resetting).
  - [x] `ResetWorldDialog`: what is kept and what is lost; seed: keep, new random, or typed; the "World generation" section (first from the primary, labelled as such; since the code review it starts from the world being reset's own config, through `GET /world-options?world=<id>`, the maintainer's decision of 2026-12-19); "Keep the old save in BackupSaves" checked; the name typed to confirm; a refusal shows the API's reason in the dialog; a toast on success naming where the old save went.
  - [x] Tests: the button on the primary and active world, not on a world being created or failed; Monitor sees none; the request for each seed choice, options, and `keep_old_save`; confirm needed; refusals (`WORLD_RESET_BLOCKED` reasons, `WORLD_CONFIRM_MISMATCH`, `WORLD_SAVE_OUTSIDE`, `WORLD_RESET_FAILED`) shown in words.
- [x] Task 4: Wide fonts (VSS-wshu) + E2E width specs (AC 5)
  - [x] The Settings tabs, the Players card, the installed mods table at 1024px and the install dialog title take a wide font without overflow.
  - [x] A Playwright project `chromium-wide-font` runs `layout-widths.spec.ts` and `version-sort-and-close-buttons.spec.ts` once more with a wide font forced on every element, and checks the forced font is wider than the default (else the run would prove nothing).
  - [x] The New world and Reset dialogs at 320 and 390px, with the World generation section open (world options stubbed), have no sideways overflow; in `layout-widths.spec.ts`, so in both projects.
- [x] Task 5: E2E for resetting a world (AC 6)
  - [x] In `worlds.spec.ts` (`@worlds`, run by `just test-e2e-ci`): a blank world created through the API, a save file put into it in the throwaway container, reset from the Worlds page with a typed seed; the save is in its `BackupSaves/` and the config has the seed; the world is deleted afterwards (the existing `afterEach`).
  - [x] The Monitor test also checks there is no Reset.
- [x] Task 6: Validation (AC 6)
  - [x] `just check` green; `just test-e2e-ci` result recorded; move the story to review.

## Dev Notes

### API (Stories 32.1 to 32.3)

- `GET /world-options` (any role; `?world=<id>` added in the code review, see below): `available`, `reason`, `game_version`, `play_styles` (`code`, `label`, `description`, `lang_code`, `world_type`, `play_list_code`, `mods`, `list_order`, `world_config`), `categories` (`code`, `label`, `options`: `code`, `label`, `description`, `category`, `data_type` `dropdown`/`bool`, `default`, `values` with `value` and `label`, `only_during_world_create`), and `primary` (`world_id`, `play_style`, `play_style_lang_code`, `world_type`, `world_configuration`).
- `POST /worlds` with `play_style` and `world_options` for `blank` and `mods`: a play style clears the game-listed keys it does not set and writes its own; `world_options` go on top; without a play style they go on top of the primary's. 422 `WORLD_OPTION_INVALID` (`field`), 422 `WORLD_OPTIONS_UNAVAILABLE`.
- `POST /worlds/{id}/reset` (Admin): `confirm`, `seed` (absent keeps, `null` random, string), `play_style`, `world_options`, `keep_old_save` (default true). 409 `WORLD_RESET_BLOCKED` with `reason`, 422 `WORLD_CONFIRM_MISMATCH`, 409 `WORLD_SAVE_OUTSIDE`, 500 `WORLD_RESET_FAILED` with `step`. The answer is the list with `world_id` and `old_save`. Every message is written for people.

### Guardrails

- TanStack Query for API data; query keys in `web/src/api/query-keys.ts`; snake_case↔camelCase only in `web/src/api/client.ts`; the mutation `onError` rule (`useWorldChange` silences the default, every caller passes `onError`).
- Tests next to components; `just format-web`; no suppressions; `just` for every command.
- Mods page files and mod hooks are Story 32.6's.
- E2E: only the throwaway container of `just test-e2e-ci`; the maintainer's dev stack and `data/` are not touched; only containers and images made for this story are removed.

### References

- `_bmad-output/planning-artifacts/architecture/epic-32-making-and-remaking-worlds.md` (ADR-5, "Narrow layouts")
- `_bmad-output/planning-artifacts/epics.md` (Epic 32, Story 32.5)
- `_bmad-output/implementation-artifacts/32-1-…`, `32-2-…`, `32-3-the-api-resets-a-world.md`
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**VSS-wshu, reproduced first (2026-12-18, about 9:20 PM ET).** The width specs run in the new `chromium-wide-font` project (Verdana forced on macOS) against a throwaway container `vss-325-api` from this branch's image `vss-325-e2e` (seeded as `scripts/e2e-ci.sh` seeds its container; the built web copied in with `docker cp` between runs). Before any fix, 7 of 160 failed: the installed mods table at 1024px with the sidebar expanded (4 tests: the table container scrolled sideways, 828px in 816px), Settings at 320px (2 tests: the document 12px too wide) and the install dialog's title under its close button at 390px. A probe of the Settings page showed the overflow is the UI Preferences tab's theme buttons (`Dark` ended at 332px), not the tab list the bead names. The Players card did not overflow, at any width, with Verdana and even with 0.1em letter spacing added; nothing was changed there, and its spec runs in the wide project too. The table's columns at 1024px expanded: the Side column's two badges (`Client` `Server`, 160px on one line) were the widest part that could give way. After the fixes all 323 tests of the two specs and `wide-font.spec.ts` passed in both projects; one Version-page test at 768px failed once under load and passed 10 of 10 repeats.

**E2E for the worlds (Task 5)** passed against the same container renamed to the CI name for the run (4 of 4 `@worlds` tests), then it was removed, and its image `vss-325-e2e` after the checks.

**Commit hashes.** The branch was rebased onto `origin/main` (Stories 32.1 to 32.4) after Task 6, so the hashes recorded below are from before the rebase: `254295d5` is now `5bde6ee3` (Task 5); Task 6 is `5cde1342` (after the second rebase, onto Story 32.6). The code review's commits and checks are under "Code Review (2026-12-18)".

**`just check` (Task 6, 2026-12-18, about 9:50 PM ET, at `254295d5`):** exit 0. API 5394 passed, web 4900 passed (192 files), script tests passed (`test-e2e-ci.sh` 60/60), ruff, Prettier and pyright clean.

**`just test-e2e-ci` (Task 6, same commit, about 9:55 to 10:05 PM ET):** exit 0. First pass: 435 untagged passed (162 of them in `chromium-wide-font`, including `wide-font.spec.ts`, so the forced font was wider than the app's on this machine), 4 `@worlds` passed (the reset test among them), API E2E 4 passed; second pass: 27 `@moddb` passed. The script removed its containers and network; it builds and keeps its own `vintagestory-server:e2e` tag, which was left as it is (shared with other worktrees' runs). CI on Linux will be the first run of the wide project with DejaVu Sans.

### Implementation decisions

- **Game-keyed maps through the API client.** `snakeToCamel`/`camelToSnake` would turn option codes such as `worldClimate` into `world_climate` on the way out, and a mod's `some_option` into `someOption` on the way in. `apiClient` gained `opaqueKeys`: the named fields' own keys are translated, their values pass as they are (`world_options`, `world_config`, `world_configuration`). The translation stays in `client.ts`.
- **What the section sends** (`world-generation.ts`). The section shows each option as the game would make the world from the primary's config: its `WorldConfiguration`, then its play style's values, then the default. It remembers only what the person chose. Sent: `play_style` only when one was chosen (which makes the API clear the game-listed keys the play style does not set, Story 32.2), and `world_options` only for options changed from what the world would get anyway. Choosing a play style starts its options again from that play style's values, as the API will write them. "Use the play style's defaults" chooses the shown play style and drops every change. Nothing chosen sends neither field, so the config is as Epic 31 makes it.
- **The Reset dialog starts from the world being reset** (since the code review; first it started from the primary, labelled as such, because `GET /world-options` answered only the primary's values). See "Code Review (2026-12-18)" for `?world=<id>`.
- **A disclosure button, not `<details>`,** for "World generation": the content is rendered only while open, so its fields are not in the form or the accessibility tree when closed, and it behaves the same under jsdom.
- **Values the game does not offer** (a primary whose play style comes from a mod not installed, or a dropdown value outside the list) are shown as they are, marked "(not offered by the game)", and are never sent unless the person picks another.
- **Refusals** show the API's message, which Story 32.3 wrote for people for every reason (`WORLD_RESET_BLOCKED` with each reason, `WORLD_CONFIRM_MISMATCH`, `WORLD_SAVE_OUTSIDE`, `WORLD_RESET_FAILED` with its step, `WORLD_OPTION_INVALID`). The dialog also says, before asking, when the game runs the world being reset.
- **Reset on every ready world,** the primary and the active one included; not on a world being created or a failed one (the API would refuse both). Red text, like Delete.
- **VSS-wshu fixes.** The theme buttons wrap (`flex-wrap`, each `grow` from its own width instead of `flex-1`); the installed table's Side column may stack its two badges (`whitespace-normal`, the badges `flex-wrap`), which the table's automatic layout does only when short of room, so the 1280px checks that short rows stay on one line still pass; the install dialog's title gets the side padding the other dialogs' titles have (`px-6 sm:pl-0`).
- **The wide font.** A Playwright fixture (`e2e/wide-font.ts`) forces `Verdana, "DejaVu Sans", sans-serif` on every element when the project option `wideFont` is set; the width specs import `test` from it. A second project, `chromium-wide-font`, runs only those two specs and `wide-font.spec.ts`, which fails if the forced stack is not at least 5% wider than the app's own (so a machine with neither font cannot pass by testing the normal one). Both projects run in every Playwright run, so `just test-e2e-ci` and CI run the width specs twice.

### Completion Notes List

- AC 1: Task 2; `WorldGenerationSection` in the New world dialog for Blank and Mods from…, closed by default, prefilled from the primary, grouped by the game's categories; not for Copy of… (`NewWorldDialog.test.tsx`, `WorldGenerationSection.test.tsx`, `world-generation.test.ts`).
- AC 2: the section is not rendered when the options are not available or cannot be read, and a seed still creates the world (tests for both); the E2E reset test also sees no section on a stack with no game.
- AC 3: Task 3; `ResetWorldDialog` on every ready world, the primary included: lost and kept, seed keep/random/typed, the section, "Keep the old save in BackupSaves" checked, the name typed; refusals shown in the dialog (`ResetWorldDialog.test.tsx`); E2E in `worlds.spec.ts`.
- AC 4: no Reset for a Monitor (`WorldsPage.test.tsx`, `key-roles.test.tsx`, the E2E Monitor test).
- AC 5: Task 4; the three places that overflowed are fixed, the Players card does not overflow; the width specs and the new dialogs' width test run once more with a wide font forced.
- AC 6: `just check` green; E2E reset test in the CI set; `just test-e2e-ci` below.
- Resolved in the code review: the Reset dialog starts from the world being reset's own play style and options, through `GET /world-options?world=<id>` (maintainer, 2026-12-19).

### Code Review (2026-12-18)

Reviewer: Gemini Helium (thought level high), verdict "approve with fixes". Fixed on 2026-12-19 with the maintainer's `?world` decision. Each finding was checked against the code first.

**Maintainer decision (2026-12-19): the Reset dialog shows the reset world's own values.**
- API: `GET /world-options?world=<id>` (any role, as the route is). The answer gains `world`: that world's `world_id`, `play_style`, `play_style_lang_code`, `world_type` and `world_configuration`, read from its own `serverconfig.json` as leniently as the primary's (a missing, unreadable or odd config gives nulls; `world_values` is the primary's reader, generalised). `world` is null without the parameter. An id the registry does not list (an empty one, or `../serverdata`) answers 404 `WORLD_NOT_FOUND` with the message the other world routes give; without a usable registry only `main` is known, as the primary falls back to `main`. The catalogue and its cache are unchanged.
- Naming: `primary` keeps meaning the primary in every answer, and the asked world's values are a new field, `world`. Answering the asked world under `primary` would make the name lie whenever `?world` names another world, and a client reading `primary` would silently get another world's values; a new field leaves existing readers right and says what it holds.
- Tests (`test_world_options_router.py`, `TestAWorldsOwnValues`, 10): `world` null without the parameter; a non-primary world's own values, the same for Admin and Monitor, with `primary` and the play styles unchanged; the primary asked for by id; a world without a config and with an unreadable one (nulls); 404 for `nope`, `../serverdata` and an empty id, for both roles; without a registry only `main`; 401 without a key.
- ADR-1 decision 6 records it in one sentence.
- Web: `fetchWorldOptions(worldId?)`, query key `worldOptions.forWorld(id)` under `worldOptions.all`, `useWorldOptions({ worldId })`. `world-generation.ts` starts from `startingWorld(data)`, the asked world or else the primary; the Reset dialog asks for the world it resets, so the section, "Use the play style's defaults" and what counts as a change all go by that world's config. The "Shows the primary world's settings" note is gone. Tests: `worlds.test.ts`, `use-worlds.test.tsx`, `world-generation.test.ts`, `ResetWorldDialog.test.tsx` (the request asks `?world=test`; the section shows the test world's play style and values, not the primary's; its defaults are its play style's; a value the primary has but this world does not is sent).

**Findings**
1. (Medium) Stale world options after a reset or a new primary. Confirmed: `useWorldOptions` had a 60 s `staleTime` and nothing invalidated it. Fixed: `useWorldChange` takes the queries a change makes stale. A reset that writes the config (a seed, a play style or options) refetches every world-options answer, and for the active world `serverconfig.json`'s text, its history (exactly: its revisions never change) and the game settings; a new primary refetches the world options; a rename and a reset that writes nothing refetch nothing more. Console logs are not refetched: `queryKeys.console.logs` is the list of log files, which a reset does not change; the console line it writes arrives on the WebSocket, which nothing caches. Tests: `use-worlds.test.tsx` ("the other queries a change makes stale", 10), `ResetWorldDialog.test.tsx` (the dialog passes whether the world is active: serverconfig.json's reads are refetched for the active world only). A save or restore of `serverconfig.json` in the config editor now refetches them too (`c0b50823`, added by the orchestrator after the fixer proposed it).
2. (Medium) The notes said "only what you change is written" without ADR-2 decision 4's caveat. Confirmed. Both notes now say that choosing a play style, or its defaults, also sets the game's other options to that play style's. Sending an option set back to the world's value: with the prefill now the world's own config, a value equal to the starting value is the config's own value (or what its play style or the default gives it), so leaving it out keeps it, which is correct; a different value is sent. Tests: `NewWorldDialog.test.tsx` (the note), `ResetWorldDialog.test.tsx` (the note; Gravity changed and changed back sends nothing; the primary's month length, not this world's, is sent), `world-generation.test.ts` (the same rules on the world's values).
3. (Medium) `wide-font.spec.ts` measured only canvas text. Confirmed. A second test checks the init script's style is in the page once, and that `body`, a button and `body::before` compute to the forced stack, so the wide project cannot run with the app's font unnoticed.
4. (Medium) An empty `PlayStyle` became `<SelectItem value="">`. Confirmed (the new test fails with `??`). `WorldGenerationSection` uses `styleCode || NO_PLAY_STYLE`. Test: `WorldGenerationSection.test.tsx`, an empty and a null play style show "None set" and a play style can be chosen.
5. (Low) The forced `*` rule overrode monospace text. Confirmed. Chosen: monospace text and everything inside it keeps its own font (`code`, `kbd`, `samp`, `pre`, `.font-mono`, the console's `.xterm`). VSS-wshu is about a wide default sans-serif; monospace text does not use that font, so forcing Verdana on it tested a layout no browser gives it and did not serve the purpose. Test: the new `wide-font.spec.ts` test checks a `code`, a `span` in a `code` and a `.font-mono` element keep a monospace font.
6. (Low) An `act(...)` warning in `NewWorldDialog.test.tsx`. Not reproduced here (5 runs of the folder, before and after the changes, and the full suite), but the cause named is real: the two dialog test files had synchronous tests that ended while the worlds and world-options reads were pending. Those six tests now wait until nothing is fetching.
7. (Low) `worlds.spec.ts` interpolated the data path into `sh -c`. Fixed: the path is `sh`'s `$1`. The test also checks the moved backup holds the save's content.
8. (Nit) Debug Log hashes from before the rebase. Noted under "Commit hashes" above.

Not changed, as the maintainer said: the Task 1 `refactor` commit type; the small layout shift when the options load.

**Commits** (after the rebase onto Story 32.6): `436b31ef` (`?world`, user; with the `layout-widths.spec.ts` stub that now answers `?world=` too), `566a7e32` (finding 1), `ee1efb0f` (finding 2, the New world note), `1a251412` (finding 4), `914c4412` (finding 6), `27272b72` (findings 3, 5, 7), `abef91a6` (this story update), `c0b50823` (the config editor follow-up).

**`just check` (2026-12-19, about 9:50 AM ET, before the E2E changes were committed):** exit 0. API 5490 passed, web 4920 passed (192 files), script tests passed (`test-e2e-ci.sh` 60/60), ruff, Prettier and pyright clean. After it, only E2E specs changed; `just typecheck` and `just lint-web` passed on them.

**`just test-e2e-ci` (2026-12-19, against an image `vss-325-e2e` built from this branch with `E2E_IMAGE`, removed afterwards):** the first run failed 5 of 436 untagged tests, both causes in this review's changes: the world dialogs' width test stubbed `/world-options` exactly, so the Reset dialog's `?world=` read went unstubbed and it showed no World generation section (4 tests, both projects), and the new monospace check expected the browser's bare `monospace` where the app's CSS gives `code` its `--font-mono` stack (1 test). The stub now matches `?world=` and answers the asked world as the API does; the check asserts a monospace stack without Verdana. The second run: exit 0; 436 untagged passed (both projects, `wide-font.spec.ts` included), 4 `@worlds` passed (the reset test with the backup's content), API E2E 4 passed, 27 `@moddb` passed.

**Follow-up from the fixer, done by the orchestrator (2026-12-19):** saving or restoring the root `serverconfig.json` in the config editor now also refetches the world options, which read that file (`useSaveConfigFile`, `useRestoreConfigRevision`; tests in `use-config-files.test.tsx` fail without it).

**Re-check (2026-12-19, Gemini Helium, thought level high): approve with fixes.** All eight findings and the `?world` change checked. Fixed after it: the README's `chromium-wide-font` count (163, not 162; Playwright's list gives 476 tests, 438 untagged, 469 in CI); a remaining `act(...)` warning in "chooses None again to copy no players"; `?world` checked again after the catalogue read, so a world deleted meanwhile answers 404, not nulls; the hashes and the follow-up sentence above.

### File List

- `_bmad-output/implementation-artifacts/32-5-the-web-sets-world-options-and-resets-worlds.md` (new)
- `_bmad-output/planning-artifacts/architecture/epic-32-making-and-remaking-worlds.md` (modified in the code review: ADR-1 decision 6, `?world`)
- `api/src/vintagestory_api/routers/world_options.py` (modified in the code review: `?world`, `world`, 404)
- `web/src/hooks/use-config-files.ts`, `web/src/hooks/use-config-files.test.tsx` (modified in the code review: a serverconfig.json save or restore refetches the world options)
- `api/src/vintagestory_api/services/world_options.py` (modified in the code review: `WorldValues`, `world_values`, `known_world`)
- `api/tests/test_world_options_router.py` (modified in the code review: `TestAWorldsOwnValues`)
- `web/e2e/README.md` (modified: the wide-font project, the counts, the reset test)
- `web/e2e/layout-widths.spec.ts` (modified: `test` from `wide-font.ts`; the world dialogs at 320 and 390px; the options stub answers `?world=` since the code review)
- `web/e2e/version-sort-and-close-buttons.spec.ts` (modified: `test` from `wide-font.ts`)
- `web/e2e/wide-font.spec.ts` (new; the style and computed font checked in the code review)
- `web/e2e/wide-font.ts` (new; monospace text left alone in the code review)
- `web/e2e/worlds.spec.ts` (modified: the reset test; Reset in the Monitor test; the data path as an argument in the code review)
- `web/playwright.config.ts` (modified: the `chromium-wide-font` project)
- `web/src/api/client.ts`, `client.test.ts` (modified: `opaqueKeys`)
- `web/src/api/query-keys.ts` (modified: `worldOptions`, `forWorld`)
- `web/src/api/types.ts` (modified: world options, reset, `resetAt`, `world_resetting`; `WorldValues`, `world`)
- `web/src/api/worlds.ts`, `worlds.test.ts` (modified: `fetchWorldOptions` with `?world`, `resetWorld`, game-keyed fields)
- `web/src/components/InstallVersionDialog.tsx`, `InstallVersionDialog.test.tsx` (modified: the title's padding)
- `web/src/components/ModTable.tsx`, `ModTable.test.tsx` (modified: the Side column may stack)
- `web/src/features/game-server/NewWorldDialog.tsx`, `NewWorldDialog.test.tsx` (modified: the section)
- `web/src/features/game-server/ResetWorldDialog.tsx`, `ResetWorldDialog.test.tsx` (new)
- `web/src/features/game-server/WorldGenerationSection.tsx`, `WorldGenerationSection.test.tsx` (new)
- `web/src/features/game-server/WorldsPage.tsx`, `WorldsPage.test.tsx` (modified: Reset)
- `web/src/features/game-server/world-display.ts`, `world-display.test.ts` (modified: generation fields, `resetRequestFrom`)
- `web/src/features/game-server/world-generation.ts`, `world-generation.test.ts` (new)
- `web/src/features/key-roles.test.tsx` (modified: Reset for Admin, none for Monitor)
- `web/src/features/settings/UIPreferencesPanel.tsx`, `UIPreferencesPanel.test.tsx` (modified: the theme buttons wrap)
- `web/src/hooks/use-worlds.ts`, `use-worlds.test.tsx` (modified: `useResetWorld`, `useWorldOptions` with `worldId`; the queries a reset or a new primary refetches)
- `web/tests/world-options.ts` (new; `world`), `web/tests/worlds.ts` (modified: `resetAt`)
