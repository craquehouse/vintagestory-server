# Story 32.5: The Web Sets World Options and Resets Worlds

Status: in-progress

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
- [ ] Task 6: Validation (AC 6)
  - [ ] `just check` green; `just test-e2e-ci` result recorded; move the story to review.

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

### Implementation decisions

### Completion Notes List

### File List
