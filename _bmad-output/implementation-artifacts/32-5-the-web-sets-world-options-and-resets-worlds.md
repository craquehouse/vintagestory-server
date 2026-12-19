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
  - [x] `ResetWorldDialog`: what is kept and what is lost; seed: keep, new random, or typed; the "World generation" section (starting from the world being reset's own config is not offered by the API, so it starts from the primary as in the New world dialog, labelled as such); "Keep the old save in BackupSaves" checked; the name typed to confirm; a refusal shows the API's reason in the dialog; a toast on success naming where the old save went.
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

- `GET /world-options` (any role): `available`, `reason`, `game_version`, `play_styles` (`code`, `label`, `description`, `lang_code`, `world_type`, `play_list_code`, `mods`, `list_order`, `world_config`), `categories` (`code`, `label`, `options`: `code`, `label`, `description`, `category`, `data_type` `dropdown`/`bool`, `default`, `values` with `value` and `label`, `only_during_world_create`), and `primary` (`world_id`, `play_style`, `play_style_lang_code`, `world_type`, `world_configuration`).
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

**`just check` (Task 6, 2026-12-18, about 9:50 PM ET, at `254295d5`):** exit 0. API 5394 passed, web 4900 passed (192 files), script tests passed (`test-e2e-ci.sh` 60/60), ruff, Prettier and pyright clean.

**`just test-e2e-ci` (Task 6, same commit, about 9:55 to 10:05 PM ET):** exit 0. First pass: 435 untagged passed (162 of them in `chromium-wide-font`, including `wide-font.spec.ts`, so the forced font was wider than the app's on this machine), 4 `@worlds` passed (the reset test among them), API E2E 4 passed; second pass: 27 `@moddb` passed. The script removed its containers and network; it builds and keeps its own `vintagestory-server:e2e` tag, which was left as it is (shared with other worktrees' runs). CI on Linux will be the first run of the wide project with DejaVu Sans.

### Implementation decisions

- **Game-keyed maps through the API client.** `snakeToCamel`/`camelToSnake` would turn option codes such as `worldClimate` into `world_climate` on the way out, and a mod's `some_option` into `someOption` on the way in. `apiClient` gained `opaqueKeys`: the named fields' own keys are translated, their values pass as they are (`world_options`, `world_config`, `world_configuration`). The translation stays in `client.ts`.
- **What the section sends** (`world-generation.ts`). The section shows each option as the game would make the world from the primary's config: its `WorldConfiguration`, then its play style's values, then the default. It remembers only what the person chose. Sent: `play_style` only when one was chosen (which makes the API clear the game-listed keys the play style does not set, Story 32.2), and `world_options` only for options changed from what the world would get anyway. Choosing a play style starts its options again from that play style's values, as the API will write them. "Use the play style's defaults" chooses the shown play style and drops every change. Nothing chosen sends neither field, so the config is as Epic 31 makes it.
- **The Reset dialog starts from the primary too.** `GET /world-options` answers the primary's values only (ADR-1 decision 6), so for another world the section shows the primary's settings and says so: "Shows the primary world's settings, not this world's. Only what you change here is written to this world's config; everything else stays as this world has it." What it sends is still right (the API applies the changes to the world's own config). Showing a non-primary world's own values would need the API to answer them; not changed here (see Completion Notes).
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
- Open, not in this story: the Reset dialog cannot show a non-primary world's own play style and options, since `GET /world-options` answers the primary's only (ADR-1 decision 6). A `?world=<id>` on that route (or the values in `GET /worlds`) would let it start from the world being reset. The dialog says what it shows instead.

### File List

- `_bmad-output/implementation-artifacts/32-5-the-web-sets-world-options-and-resets-worlds.md` (new)
- `web/e2e/README.md` (modified: the wide-font project, the counts, the reset test)
- `web/e2e/layout-widths.spec.ts` (modified: `test` from `wide-font.ts`; the world dialogs at 320 and 390px)
- `web/e2e/version-sort-and-close-buttons.spec.ts` (modified: `test` from `wide-font.ts`)
- `web/e2e/wide-font.spec.ts` (new)
- `web/e2e/wide-font.ts` (new)
- `web/e2e/worlds.spec.ts` (modified: the reset test; Reset in the Monitor test)
- `web/playwright.config.ts` (modified: the `chromium-wide-font` project)
- `web/src/api/client.ts`, `client.test.ts` (modified: `opaqueKeys`)
- `web/src/api/query-keys.ts` (modified: `worldOptions`)
- `web/src/api/types.ts` (modified: world options, reset, `resetAt`, `world_resetting`)
- `web/src/api/worlds.ts`, `worlds.test.ts` (modified: `fetchWorldOptions`, `resetWorld`, game-keyed fields)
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
- `web/src/hooks/use-worlds.ts`, `use-worlds.test.tsx` (modified: `useResetWorld`, `useWorldOptions`)
- `web/tests/world-options.ts` (new), `web/tests/worlds.ts` (modified: `resetAt`)
