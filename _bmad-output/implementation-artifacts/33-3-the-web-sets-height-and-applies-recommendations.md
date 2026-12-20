# Story 33.3: The Web Sets Height and Applies Recommendations

Status: review

<!-- Implements Epic 33 ADR-5 decisions 1 to 3 and 6 (decisions 1 and 2 updated by Story 33.0), with ADR-1 decision 3's bounds and ADR-2's route. FR425, FR426, FR428 to FR430. Branch story/33-3-the-web-sets-height-and-applies-recommendations, from story/33-2-the-api-serves-worldgen-mods-recommended-settings (7ce98e7d; Story 33.2 in review, its later fixes are merged in, never rebased). Web only, plus E2E. -->

## Story

As an **administrator**,
I want **the New world and Reset dialogs to take a height and offer my mods' recommended settings**,
so that **I set up a modded world in one go**.

## Acceptance Criteria

1. **Given** the New world dialog with Blank or Mods from…, or the Reset dialog, **then** World generation has a World height input prefilled from the API, stepping by 32 from 32 to 16384 (FR425; ADR-5 decision 1).
2. **Given** a height the game warns about (for every play style but `creativebuilding`: below 256 or above 384; for `creativebuilding`: above 1024), **then** the game's own warning shows, and "Recommended by <mod>" when a recommendation set it; **given** a height outside the game client's own range, for every play style, **then** a further warning shows: below 128 (32 to 96) that the client offers no lower height, above 2048 that it offers no more and starting may take very long; so `creativebuilding` warns at 32 to 96 and above 1024, every other play style at 32 to 224 and above 384, as ADR-5 decision 2's table lists; the API still accepts them all (FR426; ADR-5 decision 2).
3. **Given** Mods from… a world with Terra Prety, or a reset of one, **then** "Recommended by Terra Prety" shows its height and options in words with a link to its page, and Apply fills the fields, which stay editable; nothing is filled without Apply (FR428; ADR-5 decision 3).
4. **Given** conflicting recommendations, **then** each value shows with its mod under a warning and Apply is per mod; ignored options show in muted text (FR429, FR430).
5. **Given** a Monitor key, **then** the recommendations show and nothing can be applied (ADR-5 decision 6).
6. `just check` green; E2E for applying a recommendation in the New world dialog in the CI set.

## Tasks / Subtasks

- [x] Task 1: The height and recommendation rules, the request fields, and the recommendations query + tests (AC 1 to 4)
  - [x] `web/src/features/game-server/world-height.ts`: `MAP_SIZE_Y_MIN` 32, `MAP_SIZE_Y_MAX` 16384, `MAP_SIZE_Y_STEP` 32, `DEFAULT_MAP_SIZE_Y` 256 (the start when the API answers `map_size_y: null`, a primary that never started); `startingHeight(data)` (the asked world's `mapSizeY`, else the primary's, else 256); `heightProblem(text)` (empty, not a whole number, not a multiple of 32, outside 32 to 16384: a sentence for people; null when fine); `heightWarnings(height, playStyle)` following ADR-5 decision 2's table exactly: `creativebuilding` by code alone, every other code (and none) the survival rules; the game's own texts from `en.json` with `{0}` filled in, plus the web's two further warnings (below 128, above 2048). `HeightChoice` (`text` typed or applied, null for untouched; `recommendedBy`, the mod whose Apply set it) and `heightField(data, choice)` (the request's `mapSizeY`: only when the shown height differs from the start, as the other generation fields are sent only when changed).
  - [x] `web/src/features/game-server/world-recommendations.ts`: `settingLabel` and `settingValueText` (Height, or the catalogue's option label and value label when the game's options are known, else the code and raw value), `recommendationInWords(rec, data)` ("Height 448, Landform scale 300%, Upheaval 0%"), `isSafeExternalUrl` (http/https only, defense in depth over Story 33.2's schema check), `applyRecommendation(data, generation, rec)` (the height choice with `recommendedBy`, and the options through `changeOption` when the game's options are known; options the game does not list were already left out by the API).
  - [x] Types: `CreateWorldRequest.mapSizeY`, `ResetWorldRequest.mapSizeY`; `createRequestFrom` and `resetRequestFrom` carry it (not for `copy`). `useResetWorld` counts a height as a config write (refetches the world options and, for the active world, serverconfig.json's reads).
  - [x] Query key `worldgenRecommendations.all` / `forWorld(id)`; hook `useWorldgenRecommendations({ worldId, enabled })` (any role; disabled without a world, as a `blank` world has no mods).
  - [x] Tests: every row of ADR-5 decision 2's table at its edges (32, 96, 128, 224, 256, 384, 416, 1024, 1056, 2048, 2080) for `creativebuilding`, `surviveandbuild`, a mod's play style and none; the problem texts (300, 0, 16416, "abc", ""); the start (null → 256; the asked world over the primary); the request field (unchanged not sent, applied sent); the words with and without the catalogue; unsafe URLs; Apply's height and options; the requests with `mapSizeY`; the hook's path and key.
- [x] Task 2: The World height field and its warnings in the New world and Reset dialogs + tests (AC 1, 2)
  - [x] `WorldGenerationSection` shows a "World height" number input (`min` 32, `max` 16384, `step` 32, the unit "blocks") before the play style; the play style and options only when the game's options are known (`hasWorldOptions`). The section is now shown whenever `GET /world-options` answered (the height needs no game, Story 33.1), and not while it loads or when it failed, so a create or reset then sends no height and keeps the config's.
  - [x] Below the field: the problem (destructive, `aria-invalid`), else the warnings for the shown play style (the chosen one, else the world's), and "Recommended by <mod>" when a recommendation set the height. A problem blocks Create/Reset; when the starting height is already a problem (a hand-edited config), the section starts open so the reason is visible.
  - [x] New world (Blank, Mods from…; not Copy of…) starts from the primary's height; Reset from the world's own (`?world=`). The notes say the height is written only when changed.
  - [x] Tests (`WorldGenerationSection.test.tsx`, `NewWorldDialog.test.tsx`, `ResetWorldDialog.test.tsx`): prefilled (256; 448 from a world; null → 256); bounds and step attributes; warnings per play style and after a play style change; a problem blocks submit and shows; a starting non-standard height (300) is shown, opens the section and blocks submit until fixed; the request with and without a changed height; the section with height only when the game's options are unavailable; no section for Copy of…; the Reset request's `map_size_y`.
- [x] Task 3: The recommendations panel and Apply in the dialogs + tests (AC 2, 3, 4)
  - [x] `RecommendationsPanel.tsx`: for each recommendation "Recommended by <name>", its settings in words, a link to `sourceUrl` (`target="_blank"`, `rel="noopener noreferrer"`; plain text when not http(s)), its note, "(disabled in this world)" when so, ignored settings in muted text ("Not applied: <setting>: <reason>"), and Apply when `onApply` is given; conflicts under a warning, each setting with every value and its mod, nothing chosen; `overrideError` in muted text. Nothing at all when there are no recommendations and no override error.
  - [x] The section shows the panel at its top, and its toggle says "Recommended settings" when there are any, so a closed section does not hide them. New world asks with the source world for Mods from… (none for Blank or Copy of…); Reset with the world being reset. Apply fills the height (and options when known); the fields stay editable, and editing the height drops "Recommended by".
  - [x] Tests (`RecommendationsPanel.test.tsx`, dialogs): words, link attributes, unsafe URL as text, ignored muted, conflicts with each value and mod under a warning with Apply per mod, no Apply without `onApply`; nothing filled before Apply; Apply fills height and options and the request carries them; editing after Apply; Blank makes no recommendations request; Mods from… asks for the source world; Reset asks for its world.
- [x] Task 4: A Monitor sees each world's recommendations, read-only + tests (AC 5)
  - [x] The Worlds page shows, under each ready world's row, that world's recommendations with the same panel and no Apply, for every role (a Monitor cannot open the dialogs, ADR-5 decision 6); nothing while loading, on failure or when there are none. No button is added for a Monitor.
  - [x] Tests (`WorldsPage.test.tsx`, `key-roles.test.tsx`): a Monitor sees "Recommended by Terra Prety" with no Apply and still no button on the page; an Admin's row shows it too; a world without recommendations shows nothing.
- [x] Task 5: E2E: applying a recommendation in the New world dialog, in the CI set + updated specs (AC 6)
  - [x] `worlds.spec.ts` (`@worlds`, run by `just test-e2e-ci`): a blank world created through the API gets a small `terraprety` mod archive in its `Mods/` (`docker exec`, as `copy-mod-list.spec.ts` plants one); the New world dialog with Mods from… that world shows "Recommended by Terra Prety" (height 448; with no game installed its options are listed as not applied), nothing is filled before Apply, Apply sets the height to 448 with the game's large-height warning and "Recommended by Terra Prety", Create; the new world's config has `MapSizeY` and `WorldConfig.MapSizeY` 448. The existing reset test now sees the World generation section with only the height.
  - [x] `layout-widths.spec.ts`: the world dialogs' stub answers `/worldgen-recommendations` too (with a conflict), so the width check covers the panel. `web/e2e/README.md` counts and descriptions.
  - [x] Run with `just test-e2e-ci web/e2e/worlds.spec.ts` (after checking no `vintagestory-manager-e2e*` container exists).
- [x] Task 6: Validation (AC 6)
  - [x] `just check` green (record counts); `just test-e2e-ci` (the whole CI set) recorded; Dev Agent Record and File List; move the story to review.

## Dev Notes

### What the API offers (Stories 33.1 and 33.2)

- `POST /worlds` (`blank`, `mods`) and `POST /worlds/{id}/reset` take `map_size_y` (int, multiple of 32 in 32 to 16384, else 422 `WORLD_OPTION_INVALID` with `field: "map_size_y"`). A height alone needs no game. Left out, the config's height is kept (the primary's for a new world, the world's own for a reset). `copy` refuses it.
- `GET /world-options[?world=<id>]`: `primary.map_size_y` and `world.map_size_y` (`WorldConfig.MapSizeY` when an integer, else top-level `MapSizeY`, else null). `primary` is answered even when `available` is false (no game).
- `GET /worldgen-recommendations?world=<id>` (any role): `world`, `game_version`, `override_error`, `recommendations` (`modid`, `name`, `source_url` http(s), `checked_version`, `map_size_y`, `world_options` (game keys, not camelCased: `GAME_KEYED`), `note`, `origin`, `installed_version`, `enabled`, `ignored: [{code, reason}]`), `conflicts: [{code, values: [{modid, name, value}]}]`. `code` is `map_size_y` for the height. Without a game every option is ignored (reason given) and the height stays. 404 `WORLD_NOT_FOUND`, 409 `MODS_SOURCE_UNREADABLE`. Web: `fetchWorldgenRecommendations(worldId?)` and the types exist (`web/src/api/worlds.ts`, `types.ts`).

### The game's warnings (Story 33.0; `assets/game/lang/en.json`, game 1.22.7)

- `createworld-surviveandbuild-warning-smallworldheight`: "The recommended world height for survival is 256 blocks, you've selected {0}.\n\nYou might not get the full survival experience at that height. Continue?"
- `createworld-surviveandbuild-warning-largeworldheight`: "The recommended world height for survival is 256 blocks, you've selected {0}.\n\nThis will slow down certain parts of the game. Also World generation is not well adapted to large heights yet. Continue?"
- `createworld-creativebuilding-warning-largeworldheight`: "The recommended world height for creative building is 128-1024 blocks, you've selected {0}.\n\nThis will slow down certain parts of the game. Continue?"
- The web shows them without the closing "Continue?" (the game asks it in a confirmation; the web's warning asks nothing, and the API accepts the height), with `{0}` as the height. The two further warnings are the web's own.

| Play style | Heights | Warnings |
|---|---|---|
| not `creativebuilding` | 32 to 96 | small, below-128 |
| not `creativebuilding` | 128 to 224 | small |
| not `creativebuilding` | 256 to 384 | none |
| not `creativebuilding` | 416 to 2048 | large |
| not `creativebuilding` | above 2048 | large, above-2048 |
| `creativebuilding` | 32 to 96 | below-128 |
| `creativebuilding` | 128 to 1024 | none |
| `creativebuilding` | 1056 to 2048 | creative large |
| `creativebuilding` | above 2048 | creative large, above-2048 |

### Design

- **The height sits beside, not inside, `GenerationChoice`.** Choosing a play style restarts the options (`choosePlayStyle` drops changes); the height must survive that, and it needs no game. So the dialogs hold a `HeightChoice` beside the `GenerationChoice`, and Apply updates both.
- **Sent only when changed**, as the other generation fields: unchanged, the API keeps the config's height, which is the same value. A shown height that is a problem blocks submit whether changed or not, because the config would otherwise give a broken world (Story 33.0: 300 and 1000 break worldgen).
- **The section without the game's options.** Story 32.5 hid the whole section when options were unavailable (its AC 2). The height needs no game, so the section now shows with the height (and recommendations) only; the play style and options keep Story 32.5's rule. Creation with a seed alone still works.
- **Recommendations are fetched per world, not polled;** fresh on each dialog open (default `staleTime`), so a mod just installed shows.
- **Monitor (ADR-5 decision 6):** the dialogs are Admin-only, so a Monitor sees recommendations on the Worlds page, under each ready world's row, read-only. Admin rows show them too, which tells an Admin before opening Reset.
- **The link:** `sourceUrl` is checked again in the web (http/https only, else plain text); `rel="noopener noreferrer"`, `target="_blank"`.
- **Conflicts (maintainer, binding):** every value with its mod under a warning; nothing is chosen or applied by default; Apply is per mod.

### Where things are

- Dialogs: `web/src/features/game-server/NewWorldDialog.tsx`, `ResetWorldDialog.tsx`, `WorldGenerationSection.tsx`, `world-generation.ts`, `world-display.ts`, `WorldsPage.tsx`, with their tests beside them.
- Hooks: `web/src/hooks/use-worlds.ts` (`useWorldOptions`, `useResetWorld`); query keys `web/src/api/query-keys.ts`.
- Fixtures: `web/tests/world-options.ts` (`worldOptionsData`, `unavailableWorldOptions`, `rawWorldOptions`), `web/tests/worlds.ts`.
- E2E: `web/e2e/worlds.spec.ts` (`@worlds`, alone with one worker after the untagged tests), `web/e2e/copy-mod-list.spec.ts` (`plantMod`), `web/e2e/zip.ts`, `web/e2e/layout-widths.spec.ts` (world dialogs at 320/390px), `web/e2e/README.md`, `scripts/e2e-ci.sh` (no game; vintagestory hosts blocked).

### Guardrails

- TanStack Query for server state; query keys in `query-keys.ts`; camelCase only in `client.ts` (`GAME_KEYED` keeps option codes); no new mutation (create and reset already silence the default `onError` and their callers show the error).
- Tests next to components; `just format-web`; no suppressions; `just` for every command.
- Docker: only `just test-e2e-ci`'s own containers, after checking none exists; no `just docker restart`.
- Commits: `chore(story-33.3/task-1)` (rules nobody sees yet), `feat(story-33.3/task-2..4)` with subjects for users, `test(story-33.3/task-5)`, `chore(story-33.3/task-6)`.

### Previous story intelligence

- Story 33.1: a web fixture with a snake_case twin (`rawWorldOptions`) broke the first `just check`; run the whole web suite.
- Story 32.5: the world dialogs' width stub must match `?world=`; synchronous dialog tests must wait until nothing is fetching (act warnings); `opaqueKeys` for game-keyed maps.
- Story 32.6: planting a mod archive in a world's `Mods/` with `docker exec -i ... sh -c 'mkdir -p "$1" && cat > "$1/$2"'` and `zipOf`.

### References

- `_bmad-output/planning-artifacts/architecture/epic-33-world-height-and-stratum.md` (ADR-1 decision 3, ADR-2, ADR-5)
- `_bmad-output/planning-artifacts/epics.md` (Epic 33, Story 33.3)
- `_bmad-output/planning-artifacts/prd.md` (FR425, FR426, FR428 to FR430)
- `_bmad-output/implementation-artifacts/33-0-…`, `33-1-…`, `33-2-…`, `32-5-the-web-sets-world-options-and-resets-worlds.md`
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (`claude-opus-5-5`), as the implementation worker delegated by the Epic 33 coordinator.

### Debug Log References

- **E2E for Task 5** (2026-12-20, about 12:15 PM ET): `just test-e2e-ci e2e/worlds.spec.ts e2e/layout-widths.spec.ts` (no `vintagestory-manager-e2e*` container existed before): exit 0. Untagged 308 passed (`layout-widths.spec.ts` in both projects, the world dialogs with the stubbed recommendations among them), `@worlds` 5 passed (the new recommendation test and the reset test with the height-only section), API E2E 4 passed, the `@moddb` run found no test in these specs. The script removed its containers and network; it rebuilt its own `vintagestory-server:e2e` tag.
- **`just check`** (Task 6, 2026-12-20, about 12:20 PM ET, at `c806f5cc`): exit 0. API 5627 passed; web 196 files, 5128 tests passed; ruff, Prettier, pyright and tsc clean; script tests passed (`test-e2e-ci.sh` 61/61, `test-semgrep.sh` 47/47 and the others).
- **`just test-e2e-ci`** (Task 6, the whole CI set, same commit, about 12:21 to 12:23 PM ET; no `vintagestory-manager-e2e*` container existed before): exit 0. First pass: 438 untagged passed (both projects), 5 `@worlds` passed, API E2E 4 passed; second pass: 27 `@moddb` passed. The script removed its containers and network and kept its own `vintagestory-server:e2e` tag (shared with other worktrees' runs). No other Docker resource was made.
- **Review fixes** (2026-12-20): `just test-e2e-ci e2e/layout-widths.spec.ts` (about 12:35 PM ET; no `vintagestory-manager-e2e*` container existed before): exit 0, untagged 308 passed (the Worlds page rows' recommendations among them), API E2E 4 passed. `just check` (about 12:40 to 12:42 PM ET, at `a1f3f994`): exit 0. API 5665 passed; web 196 files, 5152 tests passed (the log showed no `act(...)` warning, but see the third review: it could not); ruff, Prettier, pyright and tsc clean; script tests passed. `just test-e2e-ci` (the whole CI set, same commit, about 12:42 to 12:44 PM ET; no such container before): exit 0. First pass: 438 untagged passed, 5 `@worlds` passed, API E2E 4 passed; second pass: 27 `@moddb` passed. The script removed its containers and network.
- **Second review fixes** (2026-12-20): `just check` (about 12:53 to 12:56 PM ET, at `3eaed40b`): exit 0. API 5665 passed; web 196 files, 5160 tests passed (the log showed no `act(...)` warning, but see the third review: it could not); ruff, Prettier, pyright and tsc clean; script tests passed. No E2E was run: no E2E spec and nothing the E2E relies on in the dialog changed.
- **Third review fixes** (2026-12-20): the earlier "no `act(...)` warning" checks saw nothing because vitest detects an AI agent (`AI_AGENT`, `CLAUDECODE` in the environment) and then hides the console output of passing tests. With those unset (`env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web src/features/game-server/NewWorldDialog.test.tsx -t "chooses None again to copy no players"`) the warning showed on every run at `7d9115e1`; a stack printed from `console.error` placed it in `openSelect`'s `focus()` (item 11). After the fix, with the same environment: that command five times and the whole file three times, then the whole file eight times in parallel: no `act(...)` warning, 1 and 54 tests passed. `just check` with the same environment (about 1:07 to 1:10 PM ET, at `d52a25f0`): exit 0. API 5665 passed; web 196 files, 5165 tests passed; ruff, Prettier, pyright and tsc clean; script tests passed. Its log has no `act(...)` warning for `NewWorldDialog`; it does have them for tests outside this story (`GameConfigPanel`, `ModsPage`, `ScheduledRestartsSetting`, and in that run `WorldBadge`), which were not changed. No E2E was run: no E2E spec changed.

### Completion Notes List

- AC 1 (Task 2): `WorldGenerationSection` has a "World height" number input (`min` 32, `max` 16384, `step` 32) first, in the New world dialog for Blank and Mods from… (prefilled from the primary's `mapSizeY`) and the Reset dialog (from the world's own, `?world=`); `map_size_y: null` starts at 256. Sent only when changed. A height the API would refuse (300, 16416, empty) shows as a problem and blocks Create/Reset; a hand-edited non-standard height is shown as it is and opens the section. Tests: `world-height.test.ts`, `WorldGenerationSection.test.tsx`, `NewWorldDialog.test.tsx`, `ResetWorldDialog.test.tsx`, `world-display.test.ts`.
- AC 2 (Tasks 1 and 2): `heightWarnings` follows ADR-5 decision 2's table: `creativebuilding` by code alone, every other code and none the survival rules; the game's own `en.json` texts with the height filled in, plus the web's two warnings below 128 and above 2048. "Recommended by <mod>" shows under the field when Apply set the height, until the field is edited. Tests: every row of the table at its edges for four play styles, a mod's and none (`world-height.test.ts`); the warnings in the section after typing and after a play style change.
- AC 3 (Task 3): `RecommendationsPanel` at the top of the section: "Recommended by Terra Prety", its settings in words ("Height 448", the game's labels when its options are known), its note, a link to its page (`target="_blank"`, `rel="noopener noreferrer"`; plain text unless http/https), and Apply, which fills the height (and the options when the game knows them); the fields stay editable and nothing is filled without Apply. Mods from… asks with the source world, Reset with the world being reset, Blank and Copy of… ask nothing. While the section is closed, the toggle is followed by "Recommended settings from <mods>". Tests: `RecommendationsPanel.test.tsx`, `world-recommendations.test.ts`, the dialogs' "recommended settings" tests; E2E in `worlds.spec.ts`.
- AC 4 (Task 3): conflicts show under a warning, each setting with every value and its mod, nothing chosen, Apply per mod; ignored settings show in muted text ("Not applied: <setting>: <reason>"); a broken operator file is reported in the dialogs. Tests: `RecommendationsPanel.test.tsx`, `NewWorldDialog.test.tsx` (applying one mod then the other).
- AC 5 (Task 4): the dialogs are Admin-only, so the Worlds page shows each ready world's recommendations under its row, read-only (no Apply), for every role. Tests: `WorldsPage.test.tsx` (a Monitor sees them and still no button and no write), `key-roles.test.tsx`; the E2E checks the row for an Admin.
- AC 6 (Tasks 5 and 6): `just check` green; the E2E "applies a worldgen mod's recommended height in the New world dialog" (`@worlds`, in the CI set) plants a `terraprety` archive in a blank world, applies Terra Prety's 448 in Mods from… and checks both `MapSizeY` keys of the new world; `just test-e2e-ci` green (above).
- No ADR-5 decision changed. Choices within it, recorded here: the game's warning texts are shown without their closing "Continue?" (the game asks it in a confirmation; the web asks nothing and the API accepts the height); the World generation section now shows whenever `GET /world-options` answered, with only the height (and recommendations) when the game's options are unknown, which changes Story 32.5's AC 2 behaviour (the section was hidden then) because the height needs no game (Story 33.1); a Monitor sees recommendations on the Worlds page rows (ADR-5 decision 6 does not say where; the dialogs are Admin-only), where the operator file's error is not repeated on every row.
- No suppressions were added; no bead was touched.

### Review fixes

An independent review (2026-12-20) found three medium and three low findings; all are fixed on this branch with `/review` commits (the last, the `act(...)` warning, in the third review).

1. **Apply's settings followed the Admin to another source world** (medium). Applying Terra Prety for source world A and then picking another source world, or Blank, kept the height, "Recommended by" and the options, and Create sent them. **Rule chosen:** what Apply set belongs to the source world it came from. When the source world changes (picked, defaulted to another active world, or a change of Start from), `undoRecommendations` (`world-recommendations.ts`) puts back what Apply set and the Admin has not edited since, to its value before the first Apply for that source: the height while "Recommended by" still shows (typing over it drops that, so a typed height stays), and each applied option while it still shows the applied value under the same play style (a play style chosen since has already replaced them). Everything else the Admin chose stays. The New world dialog records each Apply (`recordApply`: the fields before the first Apply and the options set, the last winning) and undoes it as soon as the source differs. The Reset dialog has one world, so it has nothing to undo. Tests: `world-recommendations.test.ts` (the record; height and options put back; a typed height and an edited option kept; no option touched after another play style; height only without the game) and `NewWorldDialog.test.tsx` (another source world after Apply: height 256, no "Recommended by", the options back, the request without them; Blank after Apply; a height typed after Apply kept across Blank and sent).
2. **Height warnings changed silently** (medium). Apply changes the warnings while focus stays on the Apply button, and they were tied to the field only by `aria-describedby`. Now the problem that blocks submit is a `role="alert"` (inserted when it appears), and the warnings and "Recommended by" sit in a `role="status"` region that is always there; the fixed help text is outside both, and all of them stay in the field's description. In the dialogs (where Apply is offered) the conflicts notice is a `role="status"` too; on the Worlds page rows it is not, so the page is not noisy. Tests: `WorldGenerationSection.test.tsx`, `RecommendationsPanel.test.tsx`, `NewWorldDialog.test.tsx`.
3. **A failed read looked like "no recommendations"** (medium). The dialogs now show "Could not read the recommended settings for this world." in muted text on an error (a 409 `MODS_SOURCE_UNREADABLE`, a 500, the network), under the closed toggle and in the open section, and "Reading the recommended settings…" in the open section while loading (`DialogRecommendations`, `closedRecommendationsNote`). The Worlds page rows stay silent. Tests: `RecommendationsPanel.test.tsx`, `world-recommendations.test.ts`, both dialogs' tests (a 409, a 500, a read that does not answer).
4. **A broken operator file was hidden by a closed section** (low). With no recommendation the closed toggle said nothing; now "The operator's recommendations file has a problem; open World generation for details." shows under it whenever `overrideError` is set (`closedNote` on `WorldGenerationSection`). Tests: `WorldGenerationSection.test.tsx`, both dialogs.
5. **Dialog-level tests** (low): both dialogs now test `overrideError` and a disabled mod's recommendation ("(disabled in this world)", still applicable). `layout-widths.spec.ts` also checks that the Worlds page's rows with recommendations do not overflow at 320 and 390px, before opening the dialogs (the test is renamed to say so).
6. **The `act(...)` warning in "chooses None again to copy no players"** (low, optional): not seen here at first, because vitest hides passing tests' console output when it runs under an AI agent; it was there on every run (third review, item 11). It does not depend on timing. It predates this story: that test uses Blank, which asks for no recommendations. Fixed in the third review (item 11); the second review's fix (item 9) was not the cause.

A second, independent review (2026-12-20) found three low findings and one informational note; all are handled with `/review` commits.

7. **An option applied after a play style change stayed applied** (low). Apply on one mod with no play style chosen, then a play style, then Apply on another mod that sets an option, then another source world or Blank: `undoRecommendations` compared the play style shown with the one before the first Apply, found them different and left the second mod's option, which Create then sent. Now `recordApply` starts the options' record again when the play style differs from its baseline: the options' baseline becomes the play style and options as they are at that Apply, the record holds only that Apply's options, and the height's baseline stays the one before the first Apply. So the options applied under the play style shown are always the ones put back (the play style the Admin chose stays). Tests: `world-recommendations.test.ts` (Apply, play style, Apply, undo; the record kept while the play style stays) and `NewWorldDialog.test.tsx` (the same in the dialog: Blank puts back 256 and "9 days", keeps Exploration, and the request sends only the play style).
8. **A world switch could keep the applied options** (low). A switch of the active world resets every query (`useRefreshOnWorldChange`), so the world options are undefined while read again; a source change then (Mods from… defaults to the active world) skipped the options for lack of a catalogue but still dropped the record. Now `leaveSource` puts the height back at once and, when options were applied and the world options are unknown, keeps the record with no source; `hasApplyToUndo` has the dialog undo the options as soon as the world options are known again (before any Apply can be clicked, as Apply needs them). Tests: `world-recommendations.test.ts` (`leaveSource` and `hasApplyToUndo`: everything undone with the world options; the height at once and the options later without them; no record kept when no option was applied) and `NewWorldDialog.test.tsx` (Apply Stormless, the world options reset and the active world changed while they are read: height 256 at once, then the options back once read, and the request without them).
9. **The `act(...)` warning** (low, docs). The second review took the cause to be the create's end rendering on TanStack Query's next tick after the dialog closed, and the two closing tests also waited for Create to be no longer busy (`closedAfterCreate`). That was not the cause (item 11), and the wait passed at once: RTL's `waitFor` already waits one `setTimeout(0)` before it returns, after the tick that renders the create's end. The third review removed `closedAfterCreate`; both tests wait for the close again.
10. **The conflicts notice's `role="status"` mounts with its content** (informational). Left as it is: the conflicts arrive with the recommendations themselves, not after anything the Admin does, so a region mounted earlier would have nothing to announce first.

A third, independent review (2026-12-20) found two low findings; both are fixed with `/review` commits.

11. **The `act(...)` warning, reproduced** (low). With vitest's agent detection off, `just test-web src/features/game-server/NewWorldDialog.test.tsx -t "chooses None again to copy no players"` warned on every run. The cause is in the test: `openSelect` focused the select with a bare `focus()`, outside act, which blurred the Name field, and the Name field marks itself touched on blur (`setNameTouched`). `openSelect` now focuses inside `act`. No production code changed. Checked as in the Debug Log: no warning in the single test, the whole file, or `just check`.
12. **A play style round trip could undo the Admin's own value** (low). Play style Exploration, Apply a mod setting `daysPerMonth` 3, choose Standard (the applied options are dropped), choose Exploration again (9 days), the Admin chooses 3 days themselves, then another source world or Blank: the record still held `daysPerMonth` 3 under Exploration, so `undoRecommendations` put back 9. Now the New world dialog forgets the applied options whenever the play style starts them again (`restartsOptions`: another play style chosen, or "Use the play style's defaults", which drops every change the same way; `forgetAppliedOptions` keeps the height's record and the source). So an option is undone only if an Apply set it under the play style shown since it was last chosen. `recordApply` also takes the options' baseline at an Apply when no option is recorded, so an option the Admin set between the play style change and the next Apply goes back to their value, not the play style's start. Tests: `world-recommendations.test.ts` (`restartsOptions`, `forgetAppliedOptions`, the round trip, and an Apply after the defaults) and `NewWorldDialog.test.tsx` (the round trip in the dialog: Blank keeps 3 days and Exploration, puts back 256, and the request sends both).

### File List

- `_bmad-output/implementation-artifacts/33-3-the-web-sets-height-and-applies-recommendations.md` (created)
- `web/src/features/game-server/world-height.ts`, `world-height.test.ts` (created)
- `web/src/features/game-server/world-recommendations.ts`, `world-recommendations.test.ts` (created; review: undoing Apply, the closed section's note; second review: the options' record after a play style change, `leaveSource` and `hasApplyToUndo`; third review: `restartsOptions`, `forgetAppliedOptions`, the options' baseline when none is recorded)
- `web/src/features/game-server/world-display.ts`, `world-display.test.ts` (modified: the height in the create and reset requests)
- `web/src/api/types.ts` (modified: `mapSizeY` in `CreateWorldRequest` and `ResetWorldRequest`)
- `web/src/api/query-keys.ts` (modified: `worldgenRecommendations`)
- `web/src/hooks/use-worlds.ts`, `use-worlds.test.tsx` (modified: `useWorldgenRecommendations`; a reset's height refetches the world options)
- `web/tests/worldgen-recommendations.ts` (created)
- `web/src/features/game-server/WorldGenerationSection.tsx`, `WorldGenerationSection.test.tsx` (modified: the World height field, its warnings and problem; the play style and options only when the game's are known; the recommendations at its top and named under the toggle)
- `web/src/features/game-server/NewWorldDialog.tsx`, `NewWorldDialog.test.tsx` (modified: the height from the primary; the section shown without the game's options; the source world's recommendations and Apply; second review: undoing through `leaveSource`; third review: a play style forgets the applied options, and the tests focus selects inside `act`)
- `web/src/features/game-server/ResetWorldDialog.tsx`, `ResetWorldDialog.test.tsx` (modified: the height from the world being reset; the section shown without the game's options; its recommendations and Apply)
- `web/src/features/game-server/RecommendationsPanel.tsx`, `RecommendationsPanel.test.tsx` (created)
- `web/src/features/game-server/WorldsPage.tsx`, `WorldsPage.test.tsx` (modified: each ready world's recommendations, read-only)
- `web/src/features/key-roles.test.tsx` (modified: a Monitor sees the recommendations and no button)
- `web/e2e/worlds.spec.ts` (modified: the recommendation test; the reset test sees the height-only section)
- `web/e2e/layout-widths.spec.ts` (modified: the world dialogs with the height and two disagreeing recommendations; review: the Worlds page rows' recommendations fit)
- `web/e2e/README.md` (modified: the counts and the recommendation test)
