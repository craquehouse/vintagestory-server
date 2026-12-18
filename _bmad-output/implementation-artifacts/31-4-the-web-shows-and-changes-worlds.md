# Story 31.4: The Web Shows and Changes Worlds

Status: review

<!-- Implements Epic 31 ADR-7 (FR412, FR413; the web side of FR402 to FR410 and FR414) against the API of Stories 31.2 (merged, PR #303) and 31.3 (PR #304, open). Bead: epic VSS-7t7o. Branch story/31-4-the-web-shows-and-changes-worlds is stacked on story/31-3-the-api-creates-and-deletes-worlds: its PR targets main and is opened only after #304 is merged (then the 31.3 commits are already in main and the PR shows only this story's). Web only, plus the E2E script and the README: no API change. -->

## Story

As an **administrator**,
I want **to see which world is running and manage the worlds from the web UI**,
so that **I never mistake the test world for the main one**.

## Acceptance Criteria

1. **Given** any page, **then** the header shows the active world, in the warning colour and marked "Not primary" when it is not the primary, and links to the Worlds page (FR412; ADR-7 decision 1).
2. **Given** the Worlds tab, **then** it lists the worlds as ADR-7 decision 2 says; Monitor sees no change controls and sends no change request (FR413).
3. **Given** a switch while the game runs, **then** the dialog offers "Stop and switch" with the players online, stops the game, switches, and leaves it stopped. A refusal shows its reason (ADR-7 decision 3).
4. **Given** the New world dialog, **then** it creates each kind of world with the options ADR-7 decision 4 lists, shows the world while it is being created, and shows the reason when creation fails.
5. **Given** Rename, Make primary and Delete, **then** they work as ADR-7 decision 5 says; the primary and the active world have no Delete.
6. **Given** a switch, **then** every page shows the new world's data without a reload (ADR-7 decision 6).
7. Phone width as ADR-7 decision 7: no sideways scrolling, controls at least 44px.
8. **(Quality gates.)** `just check` green; E2E for creating a world and switching to it in the CI set.

## Tasks / Subtasks

- [x] Task 1: The worlds API client, hooks, and the refresh after a switch + tests (AC 3, 4, 5, 6)
  - [x] Types in `web/src/api/types.ts` (camelCase, as the client gives them; see "The API, as the web sees it"): `WorldState`, `WorldStartFrom`, `World`, `WorldsData`, `CreateWorldRequest`, `WorldSwitchReason`.
  - [x] `web/src/api/worlds.ts` (new; pattern: `api/players.ts`): `fetchWorlds()`, `createWorld(body)`, `activateWorld(id)`, `updateWorld(id, {name?, primary?})`, `deleteWorld(id)` (sends `?confirm=<id>`). Ids go through `encodeURIComponent`.
  - [x] `queryKeys.worlds.all = ['worlds']` in `web/src/api/query-keys.ts`.
  - [x] `web/src/hooks/use-worlds.ts` (new):
    - `useWorlds()`: `refetchInterval` is `false` after a 401/403 (as `pollUnlessDenied`), `WORLDS_CREATING_POLL_INTERVAL` (2 000 ms) while any world is `creating`, otherwise `WORLDS_POLL_INTERVAL` (15 000 ms). Write it as one function of `query.state` that tolerates `data` being `null` or lacking `worlds` (the denied-polling test answers `data: null`).
    - `useCreateWorld()`, `useActivateWorld()`, `useUpdateWorld()`, `useDeleteWorld()`: each answer is the full list, so `onSuccess` writes it into `queryKeys.worlds.all` with `setQueryData` (for create, without `worldId`), then invalidates `queryKeys.worlds.all`, not awaited. Each has `onError: () => {}` with a comment: the dialogs show the error themselves, so the global toast would be a second one (project-context "Mutation errors"); every caller passes `onError` to `mutate`.
    - `useRefreshOnWorldChange()`: remembers the last `active` id it saw in the worlds query; when a later answer names another id, it calls `queryClient.resetQueries({ predicate })` for every query except `queryKeys.auth.me` and `queryKeys.worlds.all`. The first answer (nothing remembered yet) resets nothing. Model it on `useRefreshModDataOnGameVersionChange` in `hooks/use-server-status.ts`. Call it once, in `Layout.tsx`, beside that hook. This one mechanism serves a switch from this page (the mutation's `setQueryData` changes `active`) and a switch made elsewhere (the next poll sees it).
  - [x] `usePlayersOnline({ enabled, serverState }): number | null`, exported from `hooks/use-confirmed-restart.ts`: the player count logic now inside `useConfirmedRestart` (0 when the game is not active, the metrics' count when fresh, `null` when unknown), moved out unchanged; `useConfirmedRestart` calls it. Its existing tests must pass unchanged.
  - [x] Move `formatFileSize` from `components/UnusedFilesNotice.tsx` to `web/src/lib/file-size.ts` with one more step: from 1 GiB, `"1.7 GiB"`. `UnusedFilesNotice` imports it; its existing cases move to `lib/file-size.test.ts` unchanged, plus GiB cases.
  - [x] Tests: `api/worlds.test.ts` (URL, method, snake_case body, `confirm` query, encoded ids); `hooks/use-worlds.test.tsx` (the three poll intervals by state, the cache written from each mutation's answer, no global toast on a failed mutation); `useRefreshOnWorldChange` (a seeded `['mods']`, `['config','game']` and `['server','status']` query are reset and the active ones fetched again when `active` changes; nothing is reset on the first answer, on an answer with the same `active`, or for `auth.me` and `worlds`); `hooks/denied-polling.test.tsx` gains `useWorlds` (stops after 401/403); `usePlayersOnline` cases (stopped 0, running fresh count, stale or failed `null`).
- [x] Task 2: The header badge and the Worlds page (list, Monitor view) + tests (AC 1, 2, 7)
  - [x] `web/src/components/layout/WorldBadge.tsx` (new), placed in `Header.tsx` after the `ServerStatusBadge`. It reads `useWorlds()`; renders nothing while loading, on any error (as the status badge does, "an old state would mislead"), or when the answer has no active world it can find. Otherwise a react-router `Link` to `/game-server/worlds`:
    - primary active: neutral (`variant="outline"` look, muted text), the name only;
    - another world active: warning colour (`border-warning/50 text-warning`, as the "Expired" badge in `BansSection`), a `TriangleAlert` icon (`aria-hidden`), the name and the text "Not primary";
    - the name `truncate` with `min-w-0` and a cap (start at `max-w-[10rem] md:max-w-[16rem]`, adjust in the browser check), `title` the full name, and an accessible name `Active world: <name>` (plus `, not primary`), so the full name stays available when cut;
    - `min-h-11` below `md` (44px target in the 48px header), `md:min-h-8`; `shrink` so the server name and this badge share the room and nothing pushes the theme button out.
  - [x] Route `worlds` under `/game-server` in `App.tsx` (lazy, like the other pages: `WorldsPage` from `@/features/game-server/WorldsPage`). Sidebar item `{ to: '/game-server/worlds', icon: Globe, label: 'Worlds' }` right after Version in `gameServerSubItems` (`Sidebar.tsx`); `['/game-server/worlds', 'Worlds']` in `PAGE_TITLES` (`hooks/use-document-title.ts`).
  - [x] `web/src/features/game-server/WorldsPage.tsx` (new; layout and role handling as `PlayersPage.tsx`): heading "Worlds"; the Admin-only note `adminOnlyNote(role, 'create, switch, rename or delete worlds')`; for an Admin (and, disabled, while the role loads) a "New world" button (opens Task 4's dialog). No `EmptyServerState` gate: worlds exist whether or not a game server is installed.
  - [x] The list (`<ul>`, one `<li>` per world, `data-testid="world-row-<id>"`, wrapping like `BansSection`'s rows): the name; "Active" and "Primary" badges; the state ("Creating…" with `Loader2 animate-spin` and `role="status"`; "Failed" with the reason from `worldErrorText`; nothing for `ready`); created date (`toLocaleDateString()`, `title` = `toLocaleString()`); the source (`worldSourceText`); the size (`formatFileSize(sizeBytes)`, or "Not measured yet" for `null`; `title` "Measured <relativeTime(sizeAt)>" when set). Row actions are Tasks 3 and 5; leave a slot.
  - [x] `web/src/features/game-server/world-display.ts` (new): `worldSourceText(world, worlds)` ("Existing world", "Blank", "Mods from <name>", "Copy of <name>"; the source's id when it is no longer listed), `worldErrorText(code)` (table in Dev Notes), `findWorld(data, id)`.
  - [x] Page states: loading; `WORLDS_INVALID` (502) shows its own text, "The worlds list (worlds.json) cannot be read, so worlds cannot be shown or changed. The manager runs the main world until it is repaired; see the README, Worlds." with the API's message under it; any other error shows "Could not read the worlds: <message>" and keeps the last list if there is one (as `BansSection`).
  - [x] Monitor: the list only. No New world, no row action is rendered, so no change request can be sent.
  - [x] Phone (390px and 320px): no sideways scroll; rows wrap; every button `min-h-11`.
  - [x] Tests: `WorldBadge.test.tsx` (neutral for the primary; warning class, "Not primary" and the accessible name for another; links to `/game-server/worlds`; nothing while loading, on a network error and on 502; `title` holds a 64-character name); `Header.test.tsx` (its `stubApi` must now answer `/worlds`: today it answers every other URL with the mods data, which would reach `WorldBadge`); `WorldsPage.test.tsx` (each column for each kind and state, the failed reasons, "Not measured yet", the 502 text, the role-loading state, Admin vs Monitor controls); `world-display.test.ts`; `Sidebar.test.tsx` and `use-document-title.test.ts` (the new item and title); `App.test.tsx` (the route renders the page). `features/key-roles.test.tsx`: add `/worlds` to `answer()` (two worlds, the active one not primary), record each request's method in `visit` (its `fetch` stub receives `(url, init)`), and add a `WorldsPage` block: Admin sees New world and the row actions; Monitor sees the rows, none of the controls, the note, and **no request other than GET** in the watched minute; loading shows New world disabled and no note. Any other test whose fetch stub now receives `/worlds` through `Layout` or `Header` answers it.
- [x] Task 3: The Switch dialog, with Stop and switch + tests (AC 3, 6)
  - [x] Row action "Switch" (Admin) on every `ready` world that is not active. Disabled, with an `aria-describedby` note "A world is being created; switch when it is done.", while any world is `creating` (the API would refuse `world_creating`).
  - [x] `web/src/features/game-server/SwitchWorldDialog.tsx` (new; `Dialog` from `components/ui/dialog`, as `BanDialog`): title "Switch to <target>?"; text "From <active> to <target>. The game server stays stopped after the switch; start it when you are ready." When the target is not the primary, also "<target> is not the primary world; the header will show it in the warning colour."
  - [x] Its button by the server state (`useServerStatus()`):
    - not active (`installed`, `not_installed`, `error`): "Switch" → `activateWorld`.
    - `running`: "Stop and switch", with `describePlayers(usePlayersOnline({ enabled: open && isAdmin, serverState }))` above it. Click: `useStopServer().mutate()`; on its success, `activateWorld`. A failed stop: `useStopServer` already shows its toast; the dialog adds "The game server did not stop, so the world was not switched." and stays open. A refused switch after a stop that worked: the reason, plus "The game server is stopped."
    - `starting`, `stopping`, `installing`: the button disabled, with "The game server is starting or stopping (or installing); switch when it is stopped."
  - [x] Success: close the dialog, `toast.success('Switched to world "<target>"')`. The cache refresh is Task 1's `useRefreshOnWorldChange`; nothing else to do here.
  - [x] A refusal is shown in the dialog (`role="alert"`), with the API's message (table "Errors and what the web shows"). The dialog stays open; its button can be pressed again.
  - [x] Tests (`SwitchWorldDialog.test.tsx`, and the row action in `WorldsPage.test.tsx`): Switch when stopped sends one `POST /worlds/<id>/activate`; running: the label "Stop and switch", "3 players are online and will be disconnected." from a stubbed metrics answer, the stop request before the activate request (assert the order of the fetch calls), and no activate when the stop fails; transitional states disable the button; each `WORLD_SWITCH_BLOCKED` reason and `WORLD_PATHS_SHARED` show their message; the toast and closing on success. One page-level test: with a seeded game settings query, after a switch answer the query is fetched again and shows the new world's `ServerName` (AC 6 end to end in the unit tests).
- [x] Task 4: The New world dialog, creating and failed + tests (AC 4)
  - [x] `web/src/features/game-server/NewWorldDialog.tsx` (new). Fields, each with a `<label>`, controls `min-h-11`:
    - **Name**: required; trimmed; 1 to 64 characters; Create disabled with "Another world has this name." when another listed world has the same name ignoring case (the API decides in the end: `WORLD_NAME_TAKEN`, `WORLD_NAME_INVALID`).
    - **Start from**: three radio inputs in a `fieldset` with the legend "Start from": "Blank" (default), "Mods from…", "Copy of…".
    - **Source world** (Mods and Copy only): the app's `Select` (as `SettingField`), listing `ready` worlds; default the active world for Mods, the primary for Copy when it can be picked. For Copy, the active world is disabled in the list while the game server is active (`isServerActive`), marked "(running)", with the note "A full copy needs a stopped world." under the field.
    - **Seed** (Blank and Mods): optional text; sent trimmed, left out when empty ("Leave empty for a random seed").
    - **Copy mod settings (ModConfig)** (Mods only): the app's `Switch`, on by default.
    - **Copy whitelist, bans and roles from…** (Blank and Mods): a `Select` of `ready` worlds plus "None" (default), with the note "Without this, the new world's whitelist is on and empty."
    - For every kind, one line: "New worlds have the whitelist on, and their server name ends in \" - <name>\" so players can see which world they joined."
  - [x] `createRequestFrom(form)` in `world-display.ts` builds the body: only the fields of the chosen kind (the API answers 422 to a field of another kind, and the client then shows only "Unprocessable Entity", since that 422 is FastAPI's list form). `copyModConfig` only for Mods; `seed` and `copyPlayersFrom` only for Blank and Mods and only when set; `source` only for Mods and Copy.
  - [x] Create: `useCreateWorld().mutate(body)`; on success close the dialog and `toast.success('Creating world "<name>"')`; the list shows the new row as "Creating…" at once (the answer is written into the cache) and polls every 2 s until it is `ready` or `failed`. A refusal stays in the dialog with the API's message and keeps the form.
  - [x] On the page: New world is disabled with "A world is being created; one at a time." while any world is `creating`. When a full copy of the active world is running (a `creating` world whose source is the active world and whose kind is `copy`), the page shows "The game server cannot be started until the copy is done." (the API answers a start with 409 `WORLD_BUSY`).
  - [x] When a world's state turns from `creating` to `ready` or `failed` while the page is open, a toast says so (`World "<name>" is ready` / `World "<name>" could not be created: <worldErrorText>`), once per world (remember the states seen, as `useServerStateToasts` does).
  - [x] Tests (`NewWorldDialog.test.tsx`, `world-display.test.ts`): the body for each kind with and without each option (exact objects, snake_case on the wire through the API client test); the fields shown per kind; the running active world disabled for Copy and allowed for Mods; the name checks; each refusal message (`WORLD_NAME_TAKEN`, `WORLD_BUSY`, `WORLD_SOURCE_RUNNING`, `WORLD_SAVE_OUTSIDE`, `WORLD_DISK_SPACE`, `WORLDS_WRITE_FAILED`) in the dialog with the form kept; on the page: the creating row with its spinner, polling at 2 s until `ready` (fake timers), the failed row with each `worldErrorText`, the ready/failed toast once, New world disabled while creating.
- [x] Task 5: Rename, Make primary and Delete + tests (AC 5)
  - [x] Row actions (Admin), all `min-h-11`, wrapping: "Rename" on every world that is not `creating`; "Make primary" on `ready` worlds that are not primary; "Delete" only on worlds that are neither primary, active nor `creating` (so `failed` worlds can be deleted).
  - [x] `RenameWorldDialog.tsx` (new): the name field prefilled; Save disabled while the trimmed text is empty, over 64 characters, unchanged, or another world's name ignoring case (renaming to the same name in other letter case is allowed). Sends `PATCH {name}`. "Only the name shown here changes; the world's folders and its serverconfig.json (WorldName, ServerName) stay as they are." Errors in the dialog.
  - [x] Make primary: `ConfirmDialog` (`features/settings/ConfirmDialog.tsx`), title "Make <name> the primary world?", text "New blank and mods worlds take their settings from the primary world, it cannot be deleted, and the header warns while another world is active. <current primary> stops being primary." Confirm sends `PATCH {primary: true}`. A refusal (`WORLD_BUSY`: not ready) is shown next to the list (`role="alert"`, as `BansSection`'s unban error), since `ConfirmDialog` closes on confirm.
  - [x] `DeleteWorldDialog.tsx` (new): title "Delete <name>?"; lists what is removed: "its game data: the save, mods, mod settings, serverconfig.json, whitelist, bans and roles, logs and backups" and "its manager state: the mod list, config history, pending game settings and player history"; then "Player notes stay: they are shared by every world. This cannot be undone." A text field "Type <name> to confirm"; Delete (destructive variant) is enabled only when the field equals the world's name exactly. Sends `DELETE /worlds/<id>?confirm=<id>`. On success close and `toast.success('World "<name>" deleted')`. Refusals (`WORLD_PROTECTED`, `WORLD_BUSY`, `WORLD_CONFIRM_MISMATCH`) in the dialog.
  - [x] Tests: which actions each kind of row has (primary, active, creating, failed, ready; the primary and the active world have no Delete); rename body, its checks and errors; Make primary's body and its refusal; Delete enabled only on the exact name (not with other case, not with extra text), the request's `confirm`, the refusals, and the row gone after the answer.
- [x] Task 6: E2E in the CI set, README, validation and the browser check + tests (AC 1 to 8)
  - [x] `web/e2e/worlds.spec.ts` (new), one `test.describe` with `{ tag: '@worlds' }` and `test.describe.configure({ mode: 'serial' })`, a comment saying why (it changes the active world, which every other spec reads). Every test starts with `test.skip(process.env.E2E_CONTAINER !== 'vintagestory-manager-e2e', ...)`, as `file-browser-new-directory.spec.ts`, so it never changes a developer's stack. Admin key through `serveConfigKey(page, ADMIN_KEY)`.
    - **Create and switch (AC 4, 6, 1):** read `GET /api/v1alpha1/worlds` for the primary's name (in the CI container it is the fixture's `WorldName`, "A new world"; do not hard-code it). Open `/game-server/worlds`; the header badge shows the primary's name without "Not primary". New world, name `E2E world <8 hex>`, Blank, Create; the row shows "Creating…" or goes straight to ready (do not require the spinner: a blank world can be ready before the first poll), then has no state text within 30 s. Switch → Switch (the CI container has no game server, so the plain button). Without `page.reload()`: the header badge shows the new name and "Not primary", and the header's server name becomes "E2E Fixture Server - E2E world <hex>" (the new world's `ServerName`, fetched again after the switch). Then switch back to the primary from its row, and delete the E2E world (type its name); its row is gone.
    - **Phone (AC 7):** at 390×844, `/game-server/worlds` with the E2E world listed: `document.documentElement.scrollWidth <= clientWidth`, and each visible button in the list and New world is at least 44px high (`boundingBox()`); the header badge is visible.
    - **Monitor (AC 2):** `serveConfigKey(page, MONITOR_KEY)`; the rows are shown, no button named New world, Switch, Rename, Make primary or Delete; record `page.on('request')` and assert no request to `/api/v1alpha1/worlds` with a method other than GET.
    - `test.afterEach` cleans up through the API with the Admin key: activate the primary if another world is active; wait until no `E2E world` entry is `creating`; delete every world whose name starts with `E2E world ` with its id as `confirm`.
  - [x] `scripts/e2e-ci.sh`: `TAGS='@moddb|@game-server|@install|@worlds'`; after the first (untagged) web pass and before the API's E2E tests, against the same first container: `(cd web && bun run test:e2e --grep '@worlds' --workers=1 "${no_tests[@]}" "$@") || failed=1`. Update the header comment (three runs of Playwright now). `scripts/tests/test-e2e-ci.sh`: the pinned `TAGS` value, a check that the `@worlds` run exists and comes before the API E2E tests, and that `web/e2e/worlds.spec.ts` names the script's container (as the new-directory check). `web/e2e/README.md`: the `@worlds` row in the tag table ("changes the active world, so it runs alone, after the untagged tests, in the first container"), the pass description, and the test counts. Run `just test-scripts` and `just lint-scripts`.
  - [x] README "Worlds": a paragraph on the web UI: the header badge (warning colour and "Not primary" for any other world), the Worlds page under Game Server (Admin: New world, Switch with "Stop and switch", Rename, Make primary, Delete with the typed name; Monitor: the list), and that every page shows the new world's data after a switch.
  - [x] `just check` green; record the counts in the Debug Log. `just test-e2e-ci` green (both the untagged pass and the `@worlds` pass); record the counts.
  - [x] Mutation checks, **restoring each file from a copy, never `git checkout`** (Story 31.2's lesson): drop the `resetQueries` call in `useRefreshOnWorldChange`; render Delete for the active world; send the activate without waiting for the stop; render the New world button for a Monitor. A test fails each time; record which.
  - [x] Manual browser check on the Docker dev stack (`just docker restart`, http://localhost:9080), times in ET in the Debug Log; marked done only when the maintainer confirms. The dev data has only `main` (Story 31.3's check deleted the others). With main running: create a Mods world from main ("Copy mod settings" on); try a Copy of main (main is disabled in the list); switch to the Mods world with "Stop and switch" (the player count, the game stops, the header turns to the warning colour); visit Mods, Game Settings, Config Files, Players and Console without reloading: each shows the Mods world's data (its `ServerName` ends in " - <name>"). Create a Copy of main (main is stopped now; while it is created, starting the game shows the `WORLD_BUSY` toast), and a Blank world with "Copy whitelist… from main". Rename one, make one primary and back, delete each new world by typing its name, switch back to main, start it. At 390px (devtools): the header badge cut with an ellipsis and its full name on hover, the page with no sideways scroll, the dialogs usable. No console errors. `just docker stop` when done.

- [x] Task 7: The header keeps its last known status and world while the API is unreachable (VSS-n2fn.1), and the world name fits at phone width + tests (AC 1; folded in by the maintainer, 2026-12-18)
  - [x] Bead VSS-n2fn.1: the header's server status badge hides itself on a failed poll ("an old state would mislead", `Header.tsx`), while the pages keep their last data under "Connection lost - retrying..." (#272). Make them match: on a failed poll the status badge and the world badge keep their last known value, marked as stale (dimmed, with a label such as "Last known" / "Connection lost" for sighted and screen reader users), and return to normal on the next good poll. Before the first good poll there is nothing to show, as today. This replaces Decision 3 (the world badge hidden while the list cannot be read) for a lost connection; `WORLDS_INVALID` (502, the API answers but the file is damaged) is not a lost connection: decide whether the badge shows "Main" stale or hides, record it, and test it.
  - [x] Phone width (the browser check found it at 320px, Question 3): with "Not primary" shown, the world name got no room at all. Below the header's narrow breakpoint, "Not primary" becomes the warning icon only, with the text kept as the accessible name and in the hover title, so the (ellipsised) world name stays visible. At wider widths the text stays.
  - [x] Tests: each badge stays with its last value and is marked stale on a failed poll, recovers on the next success, shows nothing before the first success; the `WORLDS_INVALID` case as decided; the narrow-width badge keeps the name and labels the icon. Re-run the browser check at 320px and 390px with a non-primary world active, and with the API stopped (`docker stop` of the API is not possible separately: stop the dev stack's container with `just docker stop` while the page is open, or block the API in the browser), and record it.
  - [x] Close VSS-n2fn.1 with an AAR comment (`bd comments add`, then `bd close VSS-n2fn.1 --reason ...`, then `bd sync`), per `.claude/skills/beads/SKILL.md`.

## Dev Notes

### What this story is and is not

The web UI for Epic 31: the header badge, the Worlds page and its dialogs, the refresh of every page after a switch, and an E2E test in the CI set. No API change: if the API seems to need one, stop and ask. Promoting a mod list onto an existing world stays deferred (maintainer, 2026-12-17).

Commit types (project-context "Commit Message Format"; feat subjects are release notes, written for users):

- Task 1: `feat(story-31.4/task-1): pages show the new world's data after a world switch` (the refresh also serves a switch made through the API).
- Task 2: `feat(story-31.4/task-2): show the active world in the header and list the worlds on a Worlds page`
- Task 3: `feat(story-31.4/task-3): switch worlds from the Worlds page, stopping the game first if it runs`
- Task 4: `feat(story-31.4/task-4): create worlds from the Worlds page`
- Task 5: `feat(story-31.4/task-5): rename, make primary and delete worlds from the Worlds page`
- Task 6: `test(story-31.4/task-6)` for the E2E test and the script, `docs(story-31.4/task-6)` for the README, `chore(story-31.4/task-6)` for validation and moving to review.

Tests go in the same commit as their code. Run `just format-web` on every web file you change.

### Decisions made here (review them)

1. **One refresh mechanism, in the layout** (ADR-7 decision 6). `useRefreshOnWorldChange` resets every query but the role and the worlds list whenever the active world id changes, whoever switched. `resetQueries`, not `invalidateQueries`: invalidation keeps the old world's data on screen until the new answer arrives, and pages not open would show it on their next mount (TanStack Query v5 docs: reset returns a query to its pre-loaded state and refetches the active ones).
2. **The worlds list polls everywhere**: every 15 s (the header is on every page, and that is how a switch made elsewhere is noticed), every 2 s while a world is `creating`.
3. ~~**The header badge is hidden while the list cannot be read**, `WORLDS_INVALID` included, as the status badge is hidden on a failed poll.~~ Replaced by Task 7 (VSS-n2fn.1): on a failed poll both header badges keep their last value, marked stale. `WORLDS_INVALID` still hides the world badge (Dev Agent Record, Task 7 decisions). The Worlds page says why.
4. **The E2E test runs in a pass of its own** (`@worlds`, `--workers=1`, the first container, after the untagged tests). A switch changes what every page reads, and a local `just test-e2e-ci` runs the untagged tests in parallel; inside that pass it would make other specs flaky.
5. **Worlds sits after Version** in the Game Server navigation, and the page shows whether or not a game server is installed.
6. **Make primary asks first** (ADR-7 names no dialog for it): it changes what new worlds copy and what the header warns about.
7. **The switch button is disabled in transitional states** (starting, stopping, installing) instead of sending a request that would be refused.
8. **Delete compares the typed text with the name exactly**, letter case included.
9. **The player count comes from the metrics**, as the Dashboard's stop dialog does (`useConfirmedRestart`, now `usePlayersOnline`), not from the server status, which has no count. The metrics are Admin-only, and only an Admin sees the dialog.

### The API, as the web sees it

Routes under `/api/v1alpha1/worlds` (`api/src/vintagestory_api/routers/worlds.py`). Reading takes any key; every change takes Admin (Monitor 403, none 401). **Every answer is `{status: "ok", data}` with the full list as `GET` gives it**, so the web never needs a second request after a change.

`GET /worlds`, after the client's snake_case to camelCase:

```ts
type WorldState = 'creating' | 'ready' | 'failed';
type WorldStartFrom = 'existing' | 'blank' | 'mods' | 'copy';
interface World {
  id: string;            // [a-z0-9][a-z0-9-]{0,31}, never changes
  name: string;          // 1 to 64 characters, unique ignoring case
  active: boolean;
  primary: boolean;
  state: WorldState;
  error: string | null;  // a code when failed (table below)
  createdAt: string;     // ISO 8601 UTC with Z
  source: { startFrom: WorldStartFrom; worldId: string | null }; // worldId: the source for mods and copy
  sizeBytes: number | null; // measured in the background; null until then
  sizeAt: string | null;
}
interface WorldsData { active: string; primary: string; worlds: World[] }
```

- `POST /worlds` → **202**, `data` = the list plus `worldId` (the new id). Body (camelCase in the web, the client converts): `name` (required), `startFrom` (`blank | mods | copy`), `source` (required for mods and copy, refused for blank), `seed` (blank, mods), `copyModConfig` (mods only; the API defaults it to true), `copyPlayersFrom` (blank, mods). A field for the wrong kind or an unknown field is FastAPI's own 422, whose `detail` is a list: the client then has no code and shows the status text, so the form must never send one.
- `POST /worlds/{id}/activate` → 200; activating the active world is 200 and changes nothing.
- `PATCH /worlds/{id}` with `{name}` and/or `{primary: true}` → 200. `{primary: false}` is 422 `WORLD_PRIMARY_INVALID`; the web never sends it. Neither field: 422 `VALIDATION_ERROR`.
- `DELETE /worlds/{id}?confirm=<id>` → 200; the folders are removed in the background after the answer.
- Server lifecycle: `POST /api/v1alpha1/server/stop` answers once the game has stopped (`useStopServer`). During a full copy of the active world, a start or restart answers 409 `WORLD_BUSY` "A copy of this world is being made; start it when that is done." (`routers/server.py`); the existing lifecycle toast shows it.

**Error details are raw JSON.** `web/src/api/client.ts` `handleApiError` does not convert error bodies: an `ApiError`'s `details` holds the detail's other keys as the API sent them, so read `error.details?.reason`, `error.details?.setting` and `error.details?.world_id` (snake_case).

### Errors and what the web shows

Show the API's `message` (`error.message`) in the dialog or next to the list: the API writes them for people. The messages, from the code, for tests:

| Code (status) | When | Message |
|---|---|---|
| `WORLD_SWITCH_BLOCKED` (409), `reason` `game_running` | switch | "Stop the game server before switching worlds" |
| … `lifecycle_busy` | | "The game server is starting or stopping; try again when it is stopped" |
| … `install_running` | | "The game server is being installed; try again when it is done" |
| … `mod_operation` | | "A mod operation is running; try again when it is done" |
| … `world_creating` | | "A world is being created; try again when it is done" |
| … `world_not_ready` | | "That world is being created or failed, so it cannot be switched to" |
| `WORLD_PATHS_SHARED` (409), `setting`, `world_id` | switch | "<setting> in this world's serverconfig.json points into the folder of world '<id>'; change it so each world uses its own folders" |
| `WORLD_NOT_FOUND` (404) | any change | "There is no world '<id>'" (deleted meanwhile; the list refetches) |
| `WORLD_NAME_INVALID` (422) | create, rename | from `check_name` (1 to 64 characters, no control characters) |
| `WORLD_NAME_TAKEN` (409) | create, rename | "Another world is already named '<name>'" |
| `WORLD_BUSY` (409) | create | "A world is being created; try again when it is done", "A mod operation is running on the source world; try again later", "World '<id>' is being created or failed", "The active or primary world changed meanwhile; try again", "The worlds changed meanwhile; try again" |
| `WORLD_BUSY` (409) | primary | "A world that is being created or failed cannot be primary" |
| `WORLD_BUSY` (409) | delete | "This world's last delete is still being cleaned up; try again soon" |
| `WORLD_SOURCE_RUNNING` (409) | create copy | "Stop the game server to make a full copy of the world it runs" |
| `WORLD_SAVE_OUTSIDE` (409) | create copy | "The source world's save (WorldConfig.SaveFileLocation) is outside its folder, so it cannot be copied; use a world whose save is in its own folder" |
| `WORLD_DISK_SPACE` (409) | create | "The new world needs <n> MiB with a 1 GiB margin; <m> MiB is free" |
| `WORLD_PROTECTED` (409) | delete | "The primary world cannot be deleted; make another primary", "The active world cannot be deleted; switch to another", "A world that is being created cannot be deleted", "A world that a new world is copied from cannot be deleted" |
| `WORLD_CONFIRM_MISMATCH` (422) | delete | "To delete a world, send its id as confirm" |
| `WORLDS_WRITE_FAILED` (500) | any change | "The worlds list could not be saved; nothing was changed" |
| `WORLDS_INVALID` (502) | everything, `GET` too | "The worlds list cannot be read (<reason>); it is left as it is" (the page adds its own text, Task 2) |

A failed world's `error` code, shown by `worldErrorText` (the API sets these; `interrupted` comes from recovery at start):

| `error` | Text |
|---|---|
| `copy_failed` | "Copying failed. Nothing was left behind; delete this entry and try again." |
| `no_space` | "The disk filled up while copying. Free some space, delete this entry and try again." |
| `source_changed` | "The source world's mods changed during the copy. Delete this entry and try again." |
| `paths_shared` | "Its serverconfig.json would have pointed into another world's folder." |
| `interrupted` | "The manager stopped while the world was being created." |
| anything else | "Failed (<code>)." |

### Where things live (web)

- Routes: `web/src/App.tsx` (lazy pages under `/game-server`). The Game Server "tabs" are the sidebar's `gameServerSubItems` in `components/layout/Sidebar.tsx`. Titles: `hooks/use-document-title.ts`.
- Header: `components/layout/Header.tsx` (server name from `useGameSetting('ServerName')`, `ServerStatusBadge`, `PendingRestartBanner` from md up, 48px tall). Layout: `components/layout/Layout.tsx` (where the app-wide hooks run).
- Data: `api/client.ts` (key header, snake/camel conversion, typed errors), `api/query-keys.ts` (keys only here), `api/query-client.ts` (default mutation `onError` toasts; 4xx not retried), `api/polling.ts` (`pollUnlessDenied`).
- Role: `useIsAdmin()` in `api/hooks/use-auth-me.ts`; `adminOnlyNote` in `lib/admin-only-note.ts`. Pattern for list + dialogs + Admin/Monitor: `features/game-server/PlayersPage.tsx`, `BansSection.tsx`, `BanDialog.tsx`. Confirmations: `features/settings/ConfirmDialog.tsx` (44px buttons, closes on confirm).
- Server state and players: `hooks/use-server-status.ts` (`useServerStatus`, `useStopServer`; the lifecycle mutations toast their own results), `hooks/use-confirmed-restart.ts` (`describePlayers`, the player count), `lib/server-utils.ts` (`isServerActive`: starting, running, stopping).
- UI parts: `components/ui/` (`badge`, `button`, `dialog`, `alert-dialog`, `input`, `select`, `switch`). Warning colour: `text-warning`, `border-warning/50` (`styles/`, Catppuccin `--warning`). Icons: `lucide-react` (`Globe`, `TriangleAlert`, `Loader2`).
- Sizes and times: `lib/relative-time.ts`; `formatFileSize` (moved to `lib/file-size.ts` in Task 1).

### Guardrails

- No suppressions (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `it.skip`). A precondition `test.skip(...)` inside an E2E test body is allowed.
- API data stays in TanStack Query; no Context for worlds (project-context "State in the Web UI").
- Query keys only in `query-keys.ts`.
- Each world mutation hook silences the global toast and every caller reports the error, never both and never neither.
- A Monitor key must not render a change control at all (not just disabled), so no change request can be sent; while the role loads, controls are disabled, not hidden, so an Admin does not see them jump in.
- Never send a create field that does not belong to the kind.
- World ids go into URLs through `encodeURIComponent`.

### Testing

- `just test-web` while working (`just test-web src/features/game-server/WorldsPage.test.tsx` for one file); `just check` before review; `just test-e2e-ci` for the E2E pass (it builds the image).
- Web tests sit next to what they test. Browser stubs: `tests/setup.ts` (ResizeObserver, matchMedia, scrollIntoView), `setViewportWidth` from `tests/viewport.ts` for phone layouts, `vi.stubGlobal('fetch', ...)` with `vi.unstubAllGlobals()` in `afterEach`.
- The fetch stubs of `Header.test.tsx`, `Layout.test.tsx`, `App.test.tsx` and `key-roles.test.tsx` answer by URL; once the header reads `/worlds`, each must answer it (key-roles' `answer()` throws on an unknown URL). `WorldBadge` must render nothing, not throw, on an answer without `worlds`.
- Fake timers for polling (`vi.advanceTimersByTimeAsync`), as `key-roles.test.tsx` does.
- E2E helpers: `web/e2e/config-js.ts` (`serveConfigKey`, `pretendServerInstalled`). Keys: `process.env.VS_API_KEY_ADMIN` / `VS_API_KEY_MONITOR` (the script exports placeholders). The CI container has no game server, `fixtures/serverconfig.json` as `serverdata/serverconfig.json`, and `worlds.json` made at its first start with `main` named after the fixture's `WorldName`. A blank world copies only the config, so the 1 GiB margin needs only 1 GiB free on the runner.
- If the header's server name is not shown on the CI stack (no game server), check the new world's `ServerName` on Game Settings with `pretendServerInstalled` instead, and say so in the spec.

### Previous stories (31.2, 31.3) learnings

- Restore files from a copy for mutation checks; `git checkout` lost uncommitted fixes in 31.2.
- Reviews found races where something was checked and then waited on. Here: the stop then the switch (the switch can still be refused after the stop, so show the reason and leave the game stopped), and a world deleted or switched elsewhere while a dialog is open (`WORLD_NOT_FOUND`, the list refetches).
- A test that looks for a short word in output can match something else (31.2: "test" in `tmp_path`); look for specific test ids and texts.
- 31.3 decided a full copy of the active world blocks starting the game (`WORLD_BUSY`), only `main`'s id is retired on delete, and a world that is not `ready` cannot be made primary. The web reflects each (Tasks 4 and 5).
- The dev stack's data: `main` only, `worlds.json` in `data/vsmanager/state/`, main's state in `data/vsmanager/worlds/main/`.

### Git

Branch `story/31-4-the-web-shows-and-changes-worlds`, stacked on `story/31-3-the-api-creates-and-deletes-worlds` (PR #304, not merged yet). Commit per task on this branch. Pushing and the PR need the maintainer's request; the PR targets `main` and waits for #304 (merged, not squashed, so the 31.3 commits are in `main` and drop out of this PR's diff).

### References

- `_bmad-output/planning-artifacts/architecture/epic-31-world-profiles.md` (ADR-7; ADR-6 for the contract; ADR-3 decision 1 and ADR-4 for the refusals; ADR-5 for primary, rename and delete)
- `_bmad-output/planning-artifacts/epics.md` Epic 31, Story 31.4; `_bmad-output/planning-artifacts/prd.md` FR412, FR413
- `_bmad-output/implementation-artifacts/31-2-the-api-keeps-a-list-of-worlds-and-switches-between-them.md`, `31-3-the-api-creates-and-deletes-worlds.md` (Dev Agent Records, decisions, reviews)
- `api/src/vintagestory_api/routers/worlds.py`, `services/world_service.py`, `services/world_create.py`, `services/server.py` (`WorldSwitchBlockedError.MESSAGES`, `world_copy_running`), `routers/server.py` (`WORLD_BUSY` on start)
- `README.md` "Worlds"; `web/e2e/README.md` (tags, passes); `project-context.md`
- TanStack Query v5 `QueryClient.resetQueries` / `invalidateQueries` (context7, `/tanstack/query` 5.90)

### Questions for the maintainer (do not block the story)

1. **VSS-n2fn.1** (Epic 26) would show the last known server status in the header while the API is unreachable. The world badge follows today's rule (hidden on a failed read). Fold that bead into this story so both badges change together, or leave it?
2. **The `@worlds` E2E pass** (decision 4) adds a third Playwright run and a tag to `scripts/e2e-ci.sh`. The alternative is running the whole untagged pass with one worker, which is slower for every local run. Is the extra pass acceptable?
3. Should **"Not primary"** stay as visible text at phone width, or shrink to the warning icon with the text for screen readers only, if the header is too crowded at 320px? The story keeps the text (AC 1 says "marked"); the browser check will show whether it fits.
4. **Nav position**: Worlds right after Version, or last in Game Server?

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (`claude-opus-5-5`), as an implementation sub-agent, 2026-12-18.

### Debug Log References

- `just check` (2026-12-18, about 09:50 ET): green. API: ruff and format clean, pyright 0 errors, 5177 pytest passed. Web: Prettier clean, `tsc` (app and e2e) clean, 189 files / 4809 Vitest tests passed. Scripts: ShellCheck, actionlint and every `scripts/tests` suite passed (`test-e2e-ci.sh` 56/56).
- `just test-e2e-ci` (full run, 09:52 to 09:53 ET, exit 1):
  - first pass, untagged: 268 passed, **3 failed** (`layout-widths.spec.ts`: "a long name with a long offered version fits at 1024px, sidebar expanded"; "every tab fits and can be selected by click at 320px"; "Settings tabs are at least 44px tall at 320px, sidebar expanded"). **They fail on the image built from 77e1a137 too**, the commit before this story (`E2E_IMAGE=vss-314-baseline just test-e2e-ci e2e/layout-widths.spec.ts`: the same 3 failed, 149 passed), so they predate the story. A probe at 320px on `/config` found the overflow is the UI Preferences "Dark" theme button (right edge 325px), not the header or the world badge. Not fixed here (outside the story); needs the maintainer's call.
  - first pass, `@worlds` (one worker): 3 passed. API E2E: 4 passed. Second pass, `@moddb` on recordings: 27 passed.
  - `just test-e2e-ci e2e/worlds.spec.ts` alone: 3 passed. Two spec fixes on the way: the button names needed `exact: true` ("New world" also matched "Rename A new world"), and the Monitor check is scoped to the page (the header's "Switch to dark theme" matched "Switch").
- Mutation checks (each file copied aside and copied back, never `git checkout`; `git diff` empty afterwards):
  1. `resetQueries` dropped from `useRefreshOnWorldChange`: 4 tests failed (`use-worlds.test.tsx` both "resets every other query…" tests, `Layout.test.tsx` "drops the old world's data…", `WorldsPage.test.tsx` "shows the new world's game settings after the switch…").
  2. Delete rendered for the active world: "gives each kind of row its actions" failed. The existing "never offers Delete" test used a world that was both primary and active, so I added "never offers Delete for an active world that is not primary", which fails too.
  3. Activate sent without waiting for the stop: "stops a running game first…" and "does not switch when the stop fails…" failed (`SwitchWorldDialog.test.tsx`).
  4. New world rendered for a Monitor: `WorldsPage.test.tsx` "gives a Monitor the list only…" and `key-roles.test.tsx` "shows a Monitor the worlds, no control…" failed.
- Manual browser check, dev stack (`just docker restart` 09:52 ET, Playwright MCP browser, 09:53 to 09:56 ET; `just docker stop` after):
  - main running: the header showed "Main", neutral, after the status. New world → Copy of…: "Main (running)" disabled, "Pick a world", the note "A full copy needs a stopped world.", Create disabled. Mods from… Main, "Copy mod settings" on: the row showed "Creating…", New world disabled with "one at a time", then "World "Check Mods" is ready" (40.9 MiB).
  - Switch → "Stop and switch" with "No players are online.": the game stopped (console: shutdown lines, then `Switched to world "Check Mods"`), the header turned to the warning colour (computed colour rgb(125, 74, 0)) with "Not primary", and the server name became "ButtSlut Academy - Check Mods" without a reload. Mods (the 7 mods of main, copied), Game Settings (ServerName "… - Check Mods"), Config Files (only `ModConfig`, `Mods`, `serverconfig.json`: the new world's folder), Players (no history, whitelist on and empty) and Console all showed the new world without a reload.
  - Switched back to main (plain Switch). Copy of main: the page showed "The game server cannot be started until the copy is done.", but the copy (64 MB) was done in 0.1 s, before Start could be pressed, so the `WORLD_BUSY` toast was **not observed**; the game started normally. Blank with "Copy whitelist… from Main" while main ran: whitelist and bans files identical to main's.
  - Rename (refused another world's name in other letters, "At most 64 characters." at 65), Make primary on Check Blank (the header warned for Main, "Not primary") and back, each new world deleted by typing its name (Delete stayed disabled for "check mods"). No console warnings or errors.
  - 320px with a 63-character active name: no sideways scroll, badge 44px high, cut with an ellipsis, full name in `title` and the accessible name; every page button 44px. **With "Not primary" at 320px the name gets 0px**: only the icon and "Not primary" show beside a 31px server name (Question 3). 390px: the Delete dialog fits (16 to 374px), controls 44px.
  - Left as found: one world, `main`, active and primary, renamed back to "Main", game stopped, stack stopped.
  - **Not marked done**: manual checks are complete only once the maintainer confirms (project-context "Tests").
  - **Confirmed by the maintainer on 2026-12-18** (after the header feedback, on the rebuilt dev stack); Task 6 marked done.

- **Task 7** (2026-12-18, 10:00 to 10:21 ET):
  - `just check` (10:16 to 10:18 ET): green. API: ruff and format clean, pyright 0 errors, 5177 pytest passed. Web: Prettier clean, `tsc` (app and e2e) clean, 189 files / 4823 Vitest tests passed (4809 before Task 7, so 14 new). Scripts: ShellCheck, actionlint and every `scripts/tests` suite passed.
  - `just test-e2e-ci` (10:18 to 10:20 ET, exit 1): first pass, untagged: 268 passed, 3 failed, the same 3 `layout-widths.spec.ts` tests as in the Task 6 run (1024px installed table, the Settings tabs at 320px, the Settings tab heights at 320px). **They predate this story**: they fail the same way on the image built from 77e1a137, the commit before it (bead VSS-wshu). `@worlds`: 3 passed. API E2E: 4 passed. `@moddb`: 27 passed. Task 7 adds no E2E failure.
  - A first E2E run (10:12 ET) had a 4th failure, `layout-widths.spec.ts:1535` "a long name, the status and the restart bar fit at 320px" (server name 32px, the test wants over 60). It came from a first try that made the header's server name shrink twice as fast below md to give the world name more room. I reverted that, and a non-primary badge gets a 4.5rem floor instead. `just test-e2e-ci e2e/layout-widths.spec.ts` (10:14 ET): 149 passed, only the 3 old failures. The commit was amended before anything was pushed.
  - Mutation checks (files copied aside and back, never `git checkout`; `git diff` checked afterwards): (1) the stale state dropped (the header and `WorldBadge` hide on any error again): 4 tests failed (`Header.test.tsx` "keeps the last server status and world, marked stale…", and `WorldBadge.test.tsx` "keeps the last world, marked as stale…", "…on a server error too", "is back to normal on the next good poll"). (2) the icon-only rule dropped ("Not primary" text at every width): 3 failed ("makes "Not primary" the warning icon below md…", "shows the text again when the window widens to md", `Header.test.tsx` "keeps the world name at 320px…"). (3) the last world shown on `WORLDS_INVALID`: "hides the last world when the list turns out damaged" failed.
  - Browser check, dev stack, Playwright MCP browser (`just docker restart` several times from 10:03 to 10:16 ET; the checks below ran on the committed code, built at 10:15 ET). Test world "Check Narrow Badge" (Blank) created through the API and made active from the Worlds page with Switch (game stopped):
    - 320px: no sideways scroll (scrollWidth 320); the badge is 44px high and 72px wide, "⚠ Che…" (name 38px, server name 31px, theme button at 268 to 312px); title "Check Narrow Badge (Not primary)", accessible name "Active world: Check Narrow Badge, not primary"; every button 44px. Before the floor, the name got 10px at 320px (an ellipsis only), even with "Not primary" as an icon. Screenshot `.playwright-mcp/task7-320-not-primary.png`.
    - 390px: no sideways scroll; name 38px, server name 101px, badge 44px high, buttons 44px. `.playwright-mcp/task7-390-not-primary.png`.
    - Lost connection: `just docker stop` at 10:16:04 ET with the page open at 320px. Within 9 s both badges were stale: status "Server status: Stopped, last known, connection lost" (opacity 0.6, WifiOff icon), world "Active world: Check Narrow Badge, not primary, last known, connection lost", title "… (last known, connection lost, retrying)", opacity 0.6, the name still 38px, no sideways scroll. The page showed its own "Could not read the worlds" with the last list. `.playwright-mcp/task7-320-connection-lost.png`. In an earlier build at 1024px, "Stopped (last known)" and the world badge's WifiOff icon (`.playwright-mcp/task7-1024-connection-lost.png`). An earlier build also showed the world badge's WifiOff icon at 320px pushing the name down to "C…", so below md the badge shows staleness by dimming only.
    - Recovery: `just docker restart` at 10:16:19 ET (up 10:16:22); both badges were back to normal 7.5 s later, without a reload.
    - Console: only `ERR_CONNECTION_REFUSED` and `ERR_CONNECTION_RESET` for the API while the stack was down; no other errors or warnings.
    - Left as found: the test world deleted (once through the Delete dialog by typing its name, once through the API after the last check), `main` active and primary, game stopped (`installed`), stack stopped.
  - Task 6's manual browser check stays unchecked. This run re-checked only the header (320px, 390px, lost connection), not Task 6's list (Mods and Copy worlds, Stop and switch with the game running, each page after a switch). That list was run at 09:53 to 09:56 ET and is waiting for the maintainer to confirm (project-context "Tests").

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- Task 1: worlds types, `api/worlds.ts`, `queryKeys.worlds.all`, `use-worlds.ts` (polling 15 s / 2 s / off after 401-403; four change hooks writing the answer into the cache and silencing the global toast; `useRefreshOnWorldChange` in `Layout`), `usePlayersOnline` moved out of `useConfirmedRestart`, `formatFileSize` moved to `lib/file-size.ts` with GiB. Test helper `web/tests/worlds.ts`.
- Task 2: `WorldBadge` in the header, the Worlds route, sidebar item and title, `WorldsPage` (list, states, 502 text, last list kept on other errors, Monitor list only), `world-display.ts`.
- Task 3: `SwitchWorldDialog` (Switch / Stop and switch with the player count / disabled while starting, stopping or installing; refusals in the dialog; "The game server is stopped." after a stop that worked) and the row's Switch.
- Task 4: `NewWorldDialog`, `createRequestFrom`, `worldNameProblem`, New world disabled while creating, the copy-of-active notice, ready/failed toasts once per world.
- Task 5: `RenameWorldDialog`, Make primary through `ConfirmDialog` (refusal next to the list), `DeleteWorldDialog` (exact name), row actions per kind.
- Task 6: `web/e2e/worlds.spec.ts` (`@worlds`), the `@worlds` run in `scripts/e2e-ci.sh` and its checks, `web/e2e/README.md`, README "Worlds".
- Decisions beyond the story (review them):
  1. World changes invalidate the list in `onSettled` (after a refusal too), not only after success, so a world deleted or switched elsewhere (`WORLD_NOT_FOUND`) shows at once, as the story's error table asks ("the list refetches").
  2. Success toasts the story did not name: `World renamed to "<name>"` and `<name> is now the primary world`, like the other dialogs.
  3. The Switch, Rename and Delete dialogs are mounted only while open (keyed by the world), so each opens fresh; New world stays mounted and gets a new key per opening.
  4. Rows' buttons have accessible names with the world ("Switch to <name>", "Rename <name>", "Make <name> primary", "Delete <name>"); the visible text is as the story says.
  5. "Enter a name." shows once the name field was left or typed in; the name line in the description uses the typed name ("…ends in " - Spring"…", or "its name" while empty).
  6. The "None" item of "Copy whitelist…" has the value `@none`, which no world id can have (Radix Select allows no empty value).
  7. New world is also disabled until the list has loaded and while the list is unreadable (502).
  8. The failed state reads "Failed: <worldErrorText>".
  9. In the Radix Select tests inside a dialog, the select is opened from the keyboard: under jsdom a click does not open it there.
- Task 7 (VSS-n2fn.1, folded in by the maintainer): `ServerStatusBadge` gained `isStale` (opacity 60%, WifiOff icon, spinner stopped, title and accessible name "…, last known, connection lost", "(last known)" as text from md up). `Header` passes it while the status query has an error and earlier data. `WorldBadge` keeps the last world on a failed poll, marked the same way. Below md, "Not primary" is the warning icon only (the text stays in the title and the accessible name).
- Task 7 decisions (review them):
  1. **`WORLDS_INVALID` hides the world badge**, also when a list was read before. A 502 is an answer, not a lost connection: the list cannot be read, and the manager then runs `main` whatever the last list said (README "Worlds"), so the last world could be wrong, not just old. "Main" would need a name the API did not give (only the id `main` is known). The Worlds page explains it. Every other failed poll (network, 5xx, and 401/403) keeps the last value, marked stale, as the pages' `ConnectionLostBanner` does for any error.
  2. **Stale is marked by dimming (opacity 60%), the WifiOff icon (as on the pages' banner), and the title and accessible name** ("…, last known, connection lost"). The visible words "(last known)" are on the status badge from md up. Below md the world badge has no WifiOff icon of its own: an icon more left the name "C…" at 320px, and the status badge's icon sits right beside it.
  3. **The spinner of a stale "Starting", "Stopping" or "Installing" stops**: it would suggest the change is being followed.
  4. **A non-primary world badge has a 4.5rem floor below md** (`min-w-[4.5rem] md:min-w-0`), so the name keeps 38px at 320px and 390px. The primary badge has no floor and is laid out as before. A first try that made the server name shrink faster gave the world name more room at 390px (68px) but broke the existing 60px minimum for the server name at 320px (E2E), so it was reverted.
  5. The world badge's title is now "<name> (Not primary)" for any other world at every width (before: the name only), so hovering shows the text the icon stands for.
- Questions for the maintainer were not answered; built with the story's defaults (badge hidden on a failed read; the `@worlds` pass; "Not primary" as visible text; Worlds after Version). The browser check bears on Question 3: at 320px with "Not primary" the world name gets no room.
- Open for the maintainer: (a) the 3 pre-existing `layout-widths` E2E failures (so `just test-e2e-ci` exits 1 although every story test passes); (b) confirm the manual browser check.

### Review

- **Reviewer:** Antigravity, model gemini-4-neon (read-only review, delegated through T3). **Verdict: changes requested**, 1 medium and 4 low findings. Fixed on 2026-12-18 by an implementation sub-agent (Claude Opus 5.5). Each finding was checked against the code first; all five held.
- **1 (medium): the `@worlds` run overwrote the untagged run's report.** `scripts/e2e-ci.sh` ran it with Playwright's default `playwright-report/` and `test-results/`, so a failed untagged run lost its report and failure artifacts. It now writes to `playwright-report-worlds/` and `test-results-worlds/`, as the `@moddb` pass does. The two folders were added to the CI artifact paths (`.github/workflows/ci.yml`), `.gitignore`, `.dockerignore`, the pin in `scripts/tests/test-check-coverage.sh` and `web/e2e/README.md`. `scripts/tests/test-e2e-ci.sh` checks that one run writes each folder and that it is the `@worlds` run. The root README names neither the moddb nor the worlds folders, so it was left alone. Commit `ci(story-31.4/review)`.
- **3 (low): the E2E clean-up switched back before the creations ended.** `web/e2e/worlds.spec.ts` `afterEach` activated the primary before waiting for `E2E world …` entries still `creating`, and the API refuses a switch while any world is created (`world_service.py`, `WORLD_SWITCH_BLOCKED` `world_creating`), which ended the clean-up at its first `expect`. It now waits, then activates, then deletes. `test-e2e-ci.sh` checks that order in the hook.
- **2 (low): stale "being created" notes next to the damaged-list alert.** On `WORLDS_INVALID` the Worlds page still counted the worlds of the last good read, so "A world is being created…", "…switch when it is done" and "The game server cannot be started until the copy is done." stayed beside the alert. The page now reads an empty list (one shared constant, so the toasts' effect does not run on every render) while the list is invalid. New test: `WorldsPage.test.tsx` "drops the notes of a world being created read earlier when the list turns out damaged".
- **4 (low): "The game server is stopped." after a refusal that says it runs.** After Stop and switch, every refused switch got the sentence appended, also a `WORLD_SWITCH_BLOCKED` with `game_running` or `lifecycle_busy`, which means someone started the game again in between. Those two reasons now show the API's message alone; any other refusal after a stop keeps the sentence (the existing `mod_operation` test). New test: `SwitchWorldDialog.test.tsx` "does not say the game is stopped when it was started again after the stop" (both reasons).
- **5 (low): the player-count error test.** Both points held: it awaited a timeout outside `act` (a React act warning on stderr), and it read no count before the failure, so it passed whatever the guards did. It now reads 3, fails a refetch inside `act`, checks the query is in error and waits for null; no act warning. **The `!isError` guard alone cannot be pinned through a real query:** TanStack Query 5.108.4 marks a query invalidated when a fetch fails (`query-core` `query.js`, the `error` reducer sets `isInvalidated: true`), so `isStale` is true as well and the hook returns null either way. The guard stays as stated intent. The test does fail once a failed read can show a count (both guards removed), where the old test passed. I did not add a test that writes an error state with fresh data into the cache: TanStack never produces that state. `NewWorldDialog.test.tsx` "chooses None again to copy no players" now waits for the dialog to close, so the create answer lands inside the test (its act warning is gone).
- **Mutation checks** (files copied aside and back, never `git checkout`; `git diff` checked afterwards):
  1. The old `@worlds` line put back in `e2e-ci.sh`: `test-e2e-ci.sh` 3 failed (56/59). The worlds paths dropped from `ci.yml`: `test-check-coverage.sh` "ci.yml e2e job uploads the Playwright output" failed.
  2. The spec's old `afterEach` order: `test-e2e-ci.sh` "the @worlds clean-up waits for creations, then activates the primary, then deletes" failed.
  3. The `invalid` check dropped from the page's list: the new `WorldsPage` test failed.
  4. The reason check dropped from `SwitchWorldDialog`: both new tests failed, with the message followed by "The game server is stopped.".
  5. `!isError` removed from `usePlayersOnline`: all 6 tests **still pass** (see 5). Both `!isError` and `!isStale` removed: the new error test and "is null when the count is stale" failed; the old error test passed under the same mutation.
- **Checks after the review:** `just check` (10:32 to 10:34 ET): green. API: ruff and format clean, pyright 0 errors, 5177 pytest passed. Web: Prettier clean, `tsc` (app and e2e) clean, 189 files / 4826 Vitest tests passed (4823 before, so 3 new; the player-count error test was replaced), no act warning in the run. Scripts: ShellCheck, actionlint and every `scripts/tests` suite passed (`test-e2e-ci.sh` 60/60, 4 new; `test-check-coverage.sh` 21/21, 4 new).
- `just test-e2e-ci` (10:34 to 10:35 ET, image cached; exit 1). The six report folders were removed first. First pass, untagged: 268 passed, 3 failed, the same 3 `layout-widths.spec.ts` tests as before (they predate the story, bead VSS-wshu). `@worlds`: 3 passed. API E2E: 4 passed. `@moddb`: 27 passed. Afterwards `web/playwright-report/` and `web/test-results/` still held the untagged run's report and its 3 failure folders, and the `@worlds` run had written `web/playwright-report-worlds/index.html` and `web/test-results-worlds/` (`.last-run.json` only, as nothing failed). The moddb folders were written too. The review adds no E2E failure.

### Maintainer feedback (header)

- **The world badge was taller than the status badge beside it.** Below md the link was 44px with its border drawn at that size, next to the header's 20px status badge. The link stays the 44px tap area (32px from md); a 20px pill (`h-5`, `data-testid="world-badge-pill"`) drawn inside it carries the border, hover and focus ring. `WorldBadge.test.tsx` checks the classes; the `@worlds` phone test measures the pill against the status badge (height and top within 1px) and the link at 44px or more.
- **The world name showed twice.** A new world's `ServerName` carries " - <name>" (31.3, ADR-4 decision 5), and the badge named the world again after the status. The maintainer chose to keep the suffix players see and drop it in the header only: `serverNameWithoutWorld` (`world-display.ts`) removes a trailing " - <active world name>"; the `title` keeps the whole `ServerName`. Nothing is dropped when no badge shows (loading, `WORLDS_INVALID`), when nothing would be left, or after a rename (the suffix keeps the old name, so it no longer matches and stays). The order is now server name, world badge, status. `useHeaderWorld` (`use-worlds.ts`) is the one place that decides which world the header shows, for the badge and the name.
- **Checks** (12:56 to 13:01 ET): the header test for the suffix fails with the name shown unchanged (file copied aside and back). `just check` green: 5177 API tests, 4833 web tests (7 new), every script suite. `just test-e2e-ci e2e/worlds.spec.ts`: `@worlds` 3 passed, API E2E 4 passed, after each change.

### File List

- `.dockerignore`, `.gitignore`, `.github/workflows/ci.yml` (modified, review)
- `README.md` (modified)
- `_bmad-output/implementation-artifacts/31-4-the-web-shows-and-changes-worlds.md` (modified)
- `scripts/e2e-ci.sh` (modified)
- `scripts/tests/test-e2e-ci.sh` (modified)
- `scripts/tests/test-check-coverage.sh` (modified, review)
- `web/e2e/README.md` (modified)
- `web/e2e/worlds.spec.ts` (new)
- `web/src/App.tsx`, `web/src/App.test.tsx` (modified)
- `web/src/api/query-keys.ts`, `web/src/api/types.ts` (modified)
- `web/src/api/worlds.ts`, `web/src/api/worlds.test.ts` (new)
- `web/src/components/ServerStatusBadge.tsx`, `web/src/components/ServerStatusBadge.test.tsx` (modified, Task 7)
- `web/src/components/UnusedFilesNotice.tsx`, `web/src/components/UnusedFilesNotice.test.tsx` (modified)
- `web/src/components/layout/Header.tsx`, `Header.test.tsx`, `Layout.tsx`, `Layout.test.tsx`, `Sidebar.tsx`, `Sidebar.test.tsx` (modified)
- `web/src/components/layout/WorldBadge.tsx`, `WorldBadge.test.tsx` (new)
- `web/src/features/game-server/WorldsPage.tsx`, `WorldsPage.test.tsx`, `world-display.ts`, `world-display.test.ts`, `SwitchWorldDialog.tsx`, `SwitchWorldDialog.test.tsx`, `NewWorldDialog.tsx`, `NewWorldDialog.test.tsx`, `RenameWorldDialog.tsx`, `RenameWorldDialog.test.tsx`, `DeleteWorldDialog.tsx`, `DeleteWorldDialog.test.tsx` (new)
- `web/src/features/key-roles.test.tsx` (modified)
- `web/src/hooks/use-confirmed-restart.ts`, `use-document-title.ts`, `use-document-title.test.ts`, `denied-polling.test.tsx` (modified)
- `web/src/hooks/use-worlds.ts`, `use-worlds.test.tsx`, `use-confirmed-restart.test.tsx` (new; `use-worlds.ts` gained `useHeaderWorld` after the maintainer's feedback)
- `web/src/lib/file-size.ts`, `web/src/lib/file-size.test.ts` (new)
- `web/tests/worlds.ts` (new)

### Change Log

- 2026-12-18: Story 31.4 implemented (Tasks 1 to 6); moved to review with the manual check awaiting confirmation and 3 pre-existing E2E failures reported.
- 2026-12-18: Task 7 added by the maintainer and implemented: the header keeps its last status and world, marked stale, on a failed poll (VSS-n2fn.1, closed); "Not primary" is an icon below md. Back to review; Task 6's manual check still awaits confirmation.
- 2026-12-18: Code review (gemini-4-neon, changes requested): the 5 findings fixed (E2E report folders, E2E clean-up order, the damaged list's notes, the switch refusal after a stop, the player-count test); stays in review.
- 2026-12-18: Maintainer feedback on the header: the world badge's pill is as tall as the status badge inside a 44px tap area, the badge sits between the server name and the status, and the header drops a new world's " - <name>" from the server name; stays in review.
- 2026-12-18: The maintainer confirmed the manual browser check; Task 6 done.
