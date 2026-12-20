# Story 33.6: The Web Chooses the Server Build

Status: review

<!-- Implements Epic 33 ADR-5 decisions 4 to 6, with ADR-3 (install, switching, serverroles.json, stats) and ADR-4 decision 3 (updates). FR431, FR433, FR434. Branch story/33-6-the-web-chooses-the-server-build, from story/33-5-stratum-versions-updates-and-compatibility (8820c28e; Story 33.5 is in review, its fix commits are merged in, never rebased). Web and README only; the API shapes come from Stories 33.4 and 33.5. The height track (Stories 33.1 to 33.3) is on other branches: the README documents it from those stories' files, without merging them. Open maintainer question, not decided here: whether the manager turns off Stratum's anonymous stats reporting; the README says it is on by default and how an operator turns it off. -->

## Story

As an **administrator**,
I want **to pick Vintage Story or Stratum when I install, and see which one is running**,
so that **I always know what my players are on**.

## Acceptance Criteria

1. **Given** the Version page's install dialog, **then** it offers Vintage Story or Stratum with a description of Stratum and a link to its site, and the version list follows the choice (FR431; ADR-5 decision 4).
2. **Given** Stratum installed, **then** the Version page and the dashboard's server card read "Stratum <version> (Vintage Story <base>)", and update notices follow ADR-4 decision 3 (FR433, FR434; ADR-5 decision 5).
3. **Given** a switch between builds, **then** the dialog says that worlds, mods and configs are kept; no move-back warning is shown, since Story 33.0 found that saves move both ways (FR434).
4. **Given** a Monitor key, **then** the build shows and nothing can be installed (ADR-5 decision 6).
5. The README gains world height (with a warning that changing `MapSizeY` on a world that keeps its save does nothing until a reset, and that a reset keeps the roles' `DefaultSpawn`/`ForcedSpawn` points in `serverconfig.json`, which a lower height can leave above the new world's top), recommended settings (with the operator file) and Stratum (each world's own `stratum*.json`; roles in `serverroles.json` under Stratum; Stratum's update check and anonymous stats reporting, on by default, and how to turn them off).
6. `just check` green; E2E for the build choice in the install dialog in the CI set, with the version lists from fixtures.

## Tasks / Subtasks

- [x] Task 1: The web knows the build: labels, Stratum's version list and installs that carry the build + tests (AC 1, 2)
  - [x] `web/src/lib/server-build.ts`: `BUILD_NAMES` (`vanilla`: "Vintage Story", `stratum`: "Stratum"), `STRATUM_SITE_URL` (`https://stratumvs.dev`), `STRATUM_DESCRIPTION` (one line: a server-side fork of Vintage Story, built for performance, that players join with the normal game), `isStratumVersion(version)` (the API's pattern: `<x.y.z>-stratum.<rev>[.<n>][-indev.<n>]`), `buildOfVersion(version)` (`stratum` for that shape, else `vanilla`: Retry of a failed install reads the build from the failed version, since the install status has no build field), `installedBuildLabel({build, buildVersion, version})` ("Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)" for Stratum; the game version alone for vanilla, as today), `buildVersionLabel(build, version, baseVersion?)` for a version about to be installed, `compareStratumVersions(a, b, order?)` (the API's order when both are in the cached list, which is newest first by base then date; else base, rev, sub-rev, a release above its indev builds, indev number, as `server_updates._stratum_key`), and `stratumReleaseUrl(version)` (GitHub release page `https://github.com/StratumServer/Stratum/releases/tag/v<version>`).
  - [x] `web/src/api/query-keys.ts`: `versions.stratum(channel?)` (`['versions', 'build', 'stratum', channel?]`, under the `['versions']` prefix the install mutation already invalidates). `web/src/hooks/use-versions.ts`: `useStratumVersions({channel, enabled})` reading `GET /versions?build=stratum[&channel=]` (`StratumVersionListResponse`), stale time as vanilla's.
  - [x] `web/src/api/server.ts`: `InstallServerOptions.build?: ServerBuild`, sent when given (the API defaults to vanilla, so a call without it is unchanged).
  - [x] Tests: `server-build.test.ts` (labels; the Stratum pattern with indev and sub-rev cases, a vanilla pre-release not taken for Stratum; `compareStratumVersions` by list order, including an indev published after its release, and by key for versions not in the list); `use-versions.test.tsx` (the Stratum path with and without a channel, camelCased fields, its own query key); `server.test.ts` or the hook's test (the install body carries `build` when given and not otherwise).
- [x] Task 2: The Version page and the dashboard show the build, and updates follow ADR-4 decision 3 + tests (AC 2, 4)
  - [x] `VersionPage` `InstalledVersionCard`: "Installed Version" shows `installedBuildLabel`; the update banner reads `updateVersion` (the API's, for both builds since Story 33.5) instead of comparing `availableStableVersion` with `version`: "Update Available: Stratum 1.22.7-stratum.4" / "A newer version of Stratum is available." for Stratum, the vanilla text unchanged. With Stratum, `newerGameVersion` shows as information, never as an update: "Vintage Story 1.22.8 is out; Stratum has not caught up yet." (`role="status"`, muted, not the update banner).
  - [x] `QuickInstallButton`: installed, it offers `updateVersion` of the installed build ("Update to 1.21.6" / "Update to Stratum 1.22.7-stratum.4") and installs that exact version with the installed build and `force` (never an alias: Stratum's `stable` resolves through GitHub's `/releases/latest`); nothing when `updateVersion` is null. Not installed, it offers the latest stable Vintage Story as today. The Story 21.5 precedence rule moved to the API with Story 33.5 (`TestVanillaUpdates`); the web tests now check that the button and the banner follow `updateVersion`.
  - [x] `UpdateErrorCard`: "Stratum … (Vintage Story …) is still installed." for Stratum; Retry (both cards) installs the failed version with the build read from it (`buildOfVersion`), so a failed Stratum install retries as Stratum.
  - [x] Dashboard `ServerStatusCard`: Stratum reads "Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)"; vanilla "Version 1.22.7" as today. The header and sidebar show no game version (checked), so nothing changes there.
  - [x] Monitor: the build shows on both pages; the quick button, Select and Remove stay Admin-only, as today.
  - [x] Tests: `VersionPage.test.tsx` (Stratum installed: the label, the Stratum update banner from `updateVersion`, `newerGameVersion` as information and no update banner when `updateVersion` is null, a vanilla `availableStableVersion` newer than the base no longer offered with Stratum; vanilla banner from `updateVersion`; Monitor sees the label and no install controls); `QuickInstallButton.test.tsx` (update body `{version, force: true, build}` for each build; hidden without `updateVersion`; fresh install unchanged); `InstallErrorCard` tests (Stratum retry body, still-installed label); `ServerStatusCard.test.tsx` (Stratum label, vanilla unchanged). Existing status fixtures gain `build`, `build_version`, `update_version`, `newer_game_version`.
- [x] Task 3: The version list and the install dialog offer Vintage Story or Stratum + tests (AC 1, 3, 4)
  - [x] `components/ServerBuildChoice.tsx`: a radio fieldset ("Server": Vintage Story / Stratum), with `STRATUM_DESCRIPTION` and a link to Stratum's site (new tab, `OPENS_IN_NEW_TAB` label) under the Stratum option, test IDs by prefix so the page and the dialog can both use it.
  - [x] Version page "Available Versions": the build choice beside the channel filter, starting at the installed build (vanilla when none); the table follows the build and the channel (`useVersions` or `useStratumVersions`); the Stratum list's error (503 when GitHub cannot be read and nothing is cached) shows in the existing error box with Retry. "Installed" and "newer" marks compare with the installed build's own version, and only for the installed build's list (a vanilla 1.22.7 row is not "Installed" when Stratum 1.22.7-stratum.3 is).
  - [x] `VersionTable`: also takes Stratum rows (a discriminated `build` prop, so the vanilla call and its tests are unchanged): the third column is "Base game" (the Vintage Story version) instead of "Size", the link goes to the GitHub release, and the order is the API's (newest first by base, then date) instead of the vanilla version order.
  - [x] `InstallVersionDialog`: starts at the row's build and version; offers `ServerBuildChoice`; below it a version select that lists the chosen build's versions (all channels, labelled "1.22.7-stratum.3 (Vintage Story 1.22.7, latest)") and follows the choice (on a build change it picks that build's latest stable, else its newest); the details show the channel and size (vanilla) or base game and release date (Stratum). The action is `switch` when the chosen build differs from the installed one ("Switch to Stratum" / "Switch to Vintage Story", button "Switch", `force`), with the notice "Worlds, mods and configs are kept. Saves move between Vintage Story and Stratum both ways." and no move-back warning; on a switch from vanilla to Stratum it adds that each world's `serverroles.json` is set aside as `serverroles.json.bak` so Stratum takes the roles from `serverconfig.json` (ADR-3 decision 8). Within a build: install, upgrade, reinstall or downgrade as today (Stratum compared with `compareStratumVersions`); a switch to a lower base game version also shows the downgrade warning and its checkbox, since the game version goes down. The request sends the exact version and the build. A 409 `SERVER_ALREADY_INSTALLED` (only when the page's status is stale, since the web sends `force` whenever a server is installed; its message names the base game version) reads "A server is already installed. Refresh the page to see it, then choose again." and refreshes the status.
  - [x] Tests: `ServerBuildChoice.test.tsx` (both options, the description and link, change callback); `VersionTable.test.tsx` (Stratum rows: base game column, GitHub link, API order kept, installed mark); `InstallVersionDialog.test.tsx` (the choice with description and link; the select lists the chosen build's versions and follows a change; the body carries the build and exact version; switch title, notice, no move-back warning, the `serverroles.json` line only for vanilla to Stratum; Stratum upgrade and downgrade; a switch to a lower base asks for confirmation; the 409 text); `VersionPage.test.tsx` (the table follows the build choice; the Stratum error box; a Stratum row opens the dialog at Stratum; Monitor can switch the list and has no Select).
- [x] Task 4: The README gains world height, recommended settings and Stratum (AC 5)
  - [x] Under "Worlds": world height (`map_size_y` on create and reset, 32 to 16384 in steps of 32, both `MapSizeY` keys, the dialogs' warnings, `GET /world-options`' current height; a changed `MapSizeY` on a kept save does nothing, silently, until a reset; a reset keeps the roles' `DefaultSpawn`/`ForcedSpawn` points, which a lower height can leave above the new world's top), from Stories 33.1 and 33.3.
  - [x] Recommended settings: `GET /worldgen-recommendations[?world=]`, the shipped entries (Terra Prety), the operator file `/data/vsmanager/worldgen-recommendations.json` (same shape; adds entries, replaces a shipped entry whole by modid; read on each request; a bad file or entry is reported in `override_error` and the log, the rest still served), options or heights the game does not allow listed under `ignored`, conflicts shown and never picked, nothing applied without Apply; from Story 33.2.
  - [x] Stratum: what it is (link), installing and switching (an install with the build; worlds, mods and configs kept; saves move both ways; `serverroles.json` set aside on a switch to Stratum), the version and update rules (an update is a newer Stratum release on the installed channel; a newer Vintage Story is information), each world's own `stratum.json`, `stratum-commands.json`, `stratum-performance.json` and `serverroles.json` (written on the world's first start under Stratum, not copied into new worlds; edit them in the file manager; roles live in `serverroles.json` under Stratum and win over `serverconfig.json`'s), Stratum's update check (`UpdateChecker.Enabled`) and anonymous stats reporting (`ServerStats.Enabled`, what a report holds), both on by default, and how to turn them off in each world's `stratum.json` (with the server stopped). Features list and the Configuration note on choosing the game updated.
- [x] Task 5: E2E for the build choice in the install dialog, in the CI set + test (AC 6)
  - [x] `web/e2e/fixtures/versions/vanilla.json` and `stratum.json`: `GET /versions` answers in the API's shape (snake_case), made up but realistic (1.22.7 stable latest, a 1.22.8-rc unstable; Stratum 1.22.7-stratum.3 stable latest, an older one, an indev prerelease).
  - [x] `web/e2e/server-build-choice.spec.ts` (untagged): served the two lists with `page.route` (the CI containers block the vintagestory hosts, and the Stratum list comes from GitHub, so the browser's requests are answered from the fixtures; no production setting is added), the server status rewritten to an installed vanilla 1.22.7, every other write refused. It selects a version, checks the dialog's choice, Stratum's description and link, switches to Stratum and sees the select list Stratum's fixture versions, sees the switch notice and no move-back warning, confirms, and checks the install request's body (`build: "stratum"`, the exact version, `force: true`) at the route, which refuses it so nothing changes on the stack. Also: switching back to Vintage Story lists the vanilla fixture again.
  - [x] Run with `just test-e2e-ci web/e2e/server-build-choice.spec.ts` (after checking `docker ps -a --filter name=vintagestory-manager-e2e` is empty); `web/e2e/README.md` counts updated if they change.
- [x] Task 6: Validation and record (AC 6)
  - [x] `just check` green; the whole `just test-e2e-ci` once; counts recorded; Dev Agent Record and File List; story to review.

## Dev Notes

### What Stories 33.4 and 33.5 left (API, on this branch)

- `POST /server/install` `{version, force, build}`: `build` `vanilla` (default) or `stratum`; for Stratum, `version` is a Stratum version (`1.22.7-stratum.3`) or `stable`/`unstable`. The answer echoes `version` and `build`. Install stages gain `preparing` (labelled already). 409 `SERVER_ALREADY_INSTALLED` names `get_installed_version()`, the base game version (`routers/server.py` `_refuse_installed_without_force`).
- `GET /versions?build=stratum[&channel=stable|unstable]`: `{build: "stratum", versions: [{version, base_version, prerelease, published_at, channel, is_latest}], total, cached: true, cached_at}`, newest first by base then date, from the cache only; 503 `EXTERNAL_API_ERROR` when empty and GitHub fails. Vanilla `GET /versions` answers `build: "vanilla"` beside the old fields.
- `GET /server/status`: `version` (base game version), `build` (`vanilla`/`stratum`/null), `build_version` (Stratum's own version, else the game's), `update_version` (the installed build's newer release, vanilla included: latest stable when newer), `newer_game_version` (Stratum only: a stable Vintage Story above the newest base on the installed channel).
- `GET /server/install/status` has no `build`: its `version` is the requested version (a Stratum version for a Stratum install, once resolved). Retry infers the build from the version's shape.
- Web types already exist (`ServerBuild`, `StratumVersionInfo`, `StratumVersionListResponse`, `ServerStatus.build/buildVersion/updateVersion/newerGameVersion`), translated by the generic client.

### The bug this story fixes before it ships (Story 33.5's implementer)

`InstalledVersionCard` compared `version` (the base) with `availableStableVersion`, and `QuickInstallButton` offered the vanilla list's latest stable over the base version: with Stratum 1.22.7-stratum.3 installed and Vintage Story 1.22.8 out, the page would offer "Update to 1.22.8" and the button would install vanilla. Both read `updateVersion` now, and the button sends the installed build with the exact version. Not a released bug (Stratum installs are unreleased), so the commits are `feat`.

### Design decisions

- **The choice lives in the dialog and on the list.** ADR-5 decision 4 puts the choice in the install dialog with a version list that follows it; the page's "Available Versions" table is where a version is picked, so it gets the same choice (the shared `ServerBuildChoice`), or Stratum's releases could never be browsed or marked "Installed". The dialog keeps its own choice, started from the row, so it works on its own (and its tests do).
- **Updates come from the API.** `updateVersion` is the one source for both builds, so the web holds no update rule of its own; the vanilla text and behaviour are unchanged.
- **Display.** Stratum: "Stratum <buildVersion> (Vintage Story <version>)" everywhere the version shows (Version page, dashboard card, the still-installed line). Vanilla keeps its current text, so nothing changes for vanilla users.
- **Switch.** An install with `force` (ADR-3 decision 8); the dialog says what is kept, and, for vanilla to Stratum, what happens to `serverroles.json`. No move-back warning (Story 33.0: saves move both ways).

### Guardrails

- TanStack Query for server state; query keys only in `query-keys.ts`; camelCase only through `client.ts`.
- Mutation errors: `useInstallServer` silences the default (`onError: () => {}`), so every caller of `mutate` shows its own toast (dialog, quick button, retry) — keep that.
- No suppressions; Prettier (`just format-web`) on every changed file; tests next to the components; browser globals stubbed as `project-context.md` says.
- E2E: no test reaches GitHub or the vintagestory hosts; writes are refused at the route; no production setting only for tests.
- Docker: only `just test-e2e-ci` (check for other runs first); no `just docker restart`.
- Commits: `refactor(story-33.6/task-1)`, `feat(story-33.6/task-2)` (release note: the Version page and dashboard show the installed build, and updates follow it), `feat(story-33.6/task-3)` (release note: choose Vintage Story or Stratum when installing), `docs(story-33.6/task-4)`, `test(story-33.6/task-5)`, `chore(story-33.6/task-6)`.

### References

- `_bmad-output/planning-artifacts/architecture/epic-33-world-height-and-stratum.md` (ADR-3, ADR-4 decision 3, ADR-5 decisions 4 to 6)
- `_bmad-output/planning-artifacts/epics.md` (Epic 33, Story 33.6)
- `_bmad-output/planning-artifacts/prd.md` (FR431, FR433, FR434)
- `_bmad-output/implementation-artifacts/33-0-epic-33-technical-preparation.md` (Stratum's files, update check, stats)
- `_bmad-output/implementation-artifacts/33-4-the-api-installs-and-starts-stratum.md`, `33-5-stratum-versions-updates-and-compatibility.md`
- Stories 33.1 and 33.2 on `story/33-2-the-api-serves-worldgen-mods-recommended-settings` (the README's height and recommendations)
- `web/e2e/README.md`, `scripts/e2e-ci.sh`, `web/e2e/version-sort-and-close-buttons.spec.ts` (the stubbing pattern)
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**`just check` (Task 6, 2026-12-20, 12:41 to 12:43 PM ET, at `a058efe0`):** exit 0. API 5724 passed (no API change in this story), web 5018 passed (52 added by this story: 4966 at the branch point), every script test passed (`test-e2e-ci.sh` 61/61), ruff, Prettier and pyright clean (0 errors).

**E2E, the new spec alone (Task 5, 2026-12-20, about 12:38 PM ET):** `just test-e2e-ci e2e/server-build-choice.spec.ts`: exit 0, `2 passed` (the `@worlds` and `@moddb` passes find no test in it and pass, as the README says); no `vintagestory-manager-e2e*` container was there before the run, and the script removed its own afterwards.

**E2E, the whole CI set (Task 6):** `just test-e2e-ci` (2026-12-20, 12:45 to 12:47 PM ET, at `a058efe0`): exit 0. First pass: 440 untagged passed (the two new ones included), 4 `@worlds` passed, 4 API E2E tests passed; second pass: 27 `@moddb` passed on the recordings. A first attempt at 12:43 PM ET found another worker's `vintagestory-manager-e2e` container running and was stopped during its image build, before it touched any container; the run above started once no `vintagestory-manager-e2e*` container or `e2e-ci.sh` process was left. The script removed its own containers afterwards.

### Implementation decisions

- **The choice in the dialog and on the list (ADR-5 decision 4).** The install dialog has the choice (`ServerBuildChoice`: two radio buttons, a line about Stratum and a link to stratumvs.dev) and a version select that lists the chosen build's versions, all channels, and follows a change (picking that build's latest stable, else its newest). The page's "Available Versions" list has the same choice beside the channel filter, starting at the installed build, since that list is where a version is picked: without it Stratum's releases could not be browsed or marked "Installed". The dialog keeps its own state, started from the row it was opened for (remounted per row by `key`), so it works on its own; the page's choice only decides the list. No ADR decision changed.
- **Updates come from the status.** The Version page's banner and the quick button read `updateVersion` (Story 33.5) for both builds, and the button installs that exact version with the installed build and `force`, never an alias. With Stratum, `newerGameVersion` shows as information ("Vintage Story 1.22.8 is out; Stratum has not caught up yet."), never as an update. The Story 21.5 precedence tests on the web side were replaced by tests that the page and button follow `updateVersion`; the rule itself is the API's since Story 33.5 (`TestVanillaUpdates`).
- **Display.** `installedBuildLabel`: "Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)" on the Version page, the dashboard card and the update-failed card; Vintage Story keeps its old text ("1.22.7", "Version 1.22.7"). The header and the sidebar show no game version, so nothing changed there (checked).
- **Retry of a failed install** reads the build from the failed version's shape (`buildOfVersion`), since `GET /server/install/status` names the version but not the build; a failed Stratum install retries as Stratum.
- **Requests carry the build.** `installServer` sends `build` when given; every web caller now gives it (`vanilla` included), so the request bodies in tests gained `build`.
- **Stratum in the version table.** `VersionTable` takes a discriminated `build` prop (the vanilla call and its tests unchanged): "Base game" instead of "Size", the GitHub release link, and the API's order (newest first by base, then date) instead of the vanilla version sort. "Installed" and "newer" are marked only in the installed build's list, by that build's own version (a vanilla 1.22.7 row is not "Installed" under Stratum 1.22.7-stratum.3).
- **Action types.** A different build is a `switch` ("Switch to Stratum" / "Switch to Vintage Story", button "Switch", `force`), with the notice that worlds, mods and configs are kept and saves move both ways (no move-back warning, Story 33.0), plus the `serverroles.json` line for a switch to Stratum (ADR-3 decision 8). A switch to a lower base game version also shows the downgrade warning and its checkbox. Within Stratum, upgrade/reinstall/downgrade use `compareStratumVersions` (the API's list order, else the numbers, as `server_updates._stratum_key`).
- **The install 409.** `SERVER_ALREADY_INSTALLED` happens only from a stale page (the web sends `force` whenever a server is installed) and its message names the base game version; the dialog shows "A server is already installed. Refresh the page to see it, then choose again." and invalidates the status. The quick button and retry keep the API's message (they only send `force: false` when the page says nothing is installed).
- **E2E fixtures.** Both lists are files under `web/e2e/fixtures/versions/`, served with `page.route`; no production setting was added. The install request is recorded at the route and refused, so nothing changes on the stack.
- **Small differences from the story text:** `buildVersionLabel` takes no base version (the base shows in the details and the select's labels instead); the retry and still-installed tests sit in `VersionPage.test.tsx` (there is no `InstallErrorCard` test file).

### Completion Notes List

- AC 1: Task 3 (`ServerBuildChoice`, the dialog's choice and select, the page's list choice) on Task 1's hooks. Tests: `ServerBuildChoice.test.tsx` (options, description, link, change, disabled); `InstallVersionDialog.test.tsx` "the server build" (choice and link, the select follows a change both ways, exact version and build sent, starts at Stratum for a Stratum row, Stratum's list error); `VersionPage.test.tsx` "the build of the version list" (list follows the choice and the channel, Stratum's error box with retry, a Stratum row opens the dialog at Stratum); E2E `server-build-choice.spec.ts`.
- AC 2: Task 2. Tests: `VersionPage.test.tsx` "update offer follows the status" (Stratum label and update banner, newer Vintage Story as information with no update, no update without `updateVersion`, Stratum retry), `QuickInstallButton.test.tsx` (exact version and build for each build), `ServerStatusCard.test.tsx` and `Dashboard.test.tsx` (Stratum label, vanilla unchanged), `server-build.test.ts` (labels, order).
- AC 3: Task 3. Tests: `InstallVersionDialog.test.tsx` (switch title and notice both ways, the roles line only to Stratum, no move-back text, a lower base asks for confirmation, Stratum upgrade/reinstall/downgrade) and the E2E.
- AC 4: Tasks 2 and 3. Tests: `VersionPage.test.tsx` (a Monitor sees the Stratum label and the update banner, browses either list, no Select, quick button, Remove or dialog); `key-roles.test.tsx` unchanged in behaviour.
- AC 5: Task 4. README: features list and configuration note; "World height" (field, API, bounds, both keys, warnings, kept save does nothing until a reset, spawn points kept by a reset), "Recommended world settings" (route, shipped entries, the operator file with its shape, replacement by modid, limits and error reporting from Story 33.2, `ignored`, conflicts, Apply), "Stratum" (install and switch, versions and updates, each world's `stratum*.json`, roles in `serverroles.json` and the `.bak` set-aside, update check and anonymous stats on by default with what a report holds, and how to turn them off in each world's `stratum.json`). The stats question stays open for the maintainer.
- AC 6: `just check` above; E2E above.

### Review fixes

An independent review (2026-12-20) found one medium and six low findings; all seven are fixed on the branch, each with its tests, and `buildOfVersion` relying on the Stratum tag pattern stays as accepted. A follow-up found while fixing them, the table's cells remounting, is fixed too.

- **The CI E2E containers reached GitHub (medium).** Since Story 33.5 the start-up version job reads Stratum's releases from `api.github.com`, which `BLOCKED_HOSTS` in `scripts/e2e-ci.sh` did not list. It now lists `api.github.com` and `github.com` (GitHub release mods and Stratum downloads); `scripts/tests/test-e2e-ci.sh` asserts the new list and `web/e2e/README.md` names GitHub. A blocked GitHub logs `stratum_releases_unreachable`, which the moddb log check does not match, and no E2E test reaches GitHub (`server-build-choice.spec.ts` uses fixtures). Commit `5fcf7ab4`.
- **The vanilla update rule's edge cases (low).** `TestVanillaUpdates.test_update` gained the cases the removed web tests covered: `1.21.9` over `1.21.10` (numeric), and `unknown`, `beta` and `""` installed (no offer). They passed without an API change. Commit `90df224f`.
- **Stratum's "newer" highlight under a channel filter (low).** With an installed indev build published after its release, the Stable list no longer held the installed build, and the number fallback marked the release newer. `VersionTable` takes `releaseOrder` (every release, in the API's order) for Stratum, and the Version page passes the unfiltered list's order (the same query as the list when no filter is set). Tests: `VersionTable.test.tsx` (whole-list order under a filter; numbers for a release the list no longer holds) and `VersionPage.test.tsx` (an installed `1.22.7-stratum.3-indev.1` on the Stable filter does not highlight `1.22.7-stratum.3`; fails without the fix). Commit `02580972`.
- **The install dialog before a version exists (low).** While the chosen build's list loads or has failed, the dialog said "Reinstall Server Version" (same build) or showed the switch notice (other build). It is now titled "Change Server Version" with a server installed, and the switch notice waits for a target version. Test: `InstallVersionDialog.test.tsx`, with Vintage Story and with Stratum installed, while loading and after the failure (fails without the fix). Commit `a74888a3`.
- **`ServerInstallCard` named no build (low).** It installs with `{ version, build: 'vanilla' }`, so every web caller names the build, as "Requests carry the build" says; its two request-body tests expect `force: false` and `build`. Commit `bbb1dd06`.
- **README precision (low).** "World height": any other whole number answers `422 WORLD_OPTION_INVALID` naming `map_size_y`, and a value that is not a whole number gets FastAPI's standard 422 (`StrictInt`, Story 33.1). "Recommended world settings": a height that is not a multiple of 32 from 32 to 16384 is `ignored` (`check_map_size_y`, Story 33.2), and one that is not a whole number leaves the entry out. Commit `2e187889`.
- **The stable versions query (low, optional).** It served only the install button for an uninstalled server (an update comes from `updateVersion`), so it now runs only once the status says nothing is installed (`installedVersion === null`, the button's own rule). Test: `VersionPage.test.tsx`, no `channel=stable` request with a server installed. Commit `196e7e35`.
- **The table's cells remounted on every page re-render (follow-up to the stable versions fix).** The Version page built a new `onVersionSelect` handler each render, and `VersionTable` builds its columns from it, so a status poll (or the stable list arriving) remounted every cell and could replace a Select button under a click; the not-installed dialog test had worked around it by waiting for the install button. The handler is now a `useCallback` on the list's build and versions, with shared empty lists while nothing has loaded, and `VersionTable`'s handler prop says to keep it stable. Tests: `VersionPage.test.tsx`, a Select button keeps its element across a status poll that changes the update offer (fails without the fix, as does the not-installed dialog test, now a plain click again); `VersionTable.test.tsx`, cells keep their elements across a re-render with the same props (fails without the columns' `useMemo`). Commit `0dc51c83`.

**Checks after the fixes (2026-12-20):** `just check` (1:01 to 1:03 PM ET, at `196e7e35`): exit 0; API 5745 passed, web 5024 passed (195 files), every script test passed (`test-e2e-ci.sh` 61/61), ruff, Prettier and pyright clean. `just test-e2e-ci` (1:04 to 1:06 PM ET, at `196e7e35`): exit 0; first pass 440 untagged, 4 `@worlds` and 4 API E2E tests passed; second pass 27 `@moddb` passed on the recordings. No `vintagestory-manager-e2e*` container existed before the run, and the script removed its own.

**Checks after the follow-up (2026-12-20):** `just check` (1:10 to 1:12 PM ET, at `0dc51c83`): exit 0; API 5745 passed, web 5026 passed (195 files), every script test passed (`test-e2e-ci.sh` 61/61), ruff, Prettier and pyright clean. The E2E suite was not run again; the change is to the web's render behaviour only, covered by the unit tests above.

### File List

- `README.md`
- `_bmad-output/implementation-artifacts/33-6-the-web-chooses-the-server-build.md` (new)
- `api/tests/server/test_server_updates.py` (review fixes)
- `scripts/e2e-ci.sh` (review fixes)
- `scripts/tests/test-e2e-ci.sh` (review fixes)
- `web/e2e/README.md` (test counts; GitHub blocked, review fixes)
- `web/e2e/fixtures/versions/stratum.json` (new)
- `web/e2e/fixtures/versions/vanilla.json` (new)
- `web/e2e/server-build-choice.spec.ts` (new)
- `web/src/api/query-keys.ts`
- `web/src/api/server.test.ts`
- `web/src/api/server.ts`
- `web/src/components/InstallErrorCard.tsx`
- `web/src/components/InstallVersionDialog.test.tsx`
- `web/src/components/InstallVersionDialog.tsx`
- `web/src/components/QuickInstallButton.test.tsx`
- `web/src/components/QuickInstallButton.tsx`
- `web/src/components/ServerBuildChoice.test.tsx` (new)
- `web/src/components/ServerBuildChoice.tsx` (new)
- `web/src/components/ServerInstallCard.test.tsx` (review fixes)
- `web/src/components/ServerInstallCard.tsx` (review fixes)
- `web/src/components/VersionTable.test.tsx` (review fixes)
- `web/src/components/VersionTable.tsx` (review fixes)
- `web/src/features/dashboard/Dashboard.test.tsx`
- `web/src/features/dashboard/Dashboard.tsx`
- `web/src/features/dashboard/ServerStatusCard.test.tsx`
- `web/src/features/dashboard/ServerStatusCard.tsx`
- `web/src/features/game-server/VersionPage.test.tsx` (review fixes)
- `web/src/features/game-server/VersionPage.tsx` (review fixes)
- `web/src/features/key-roles.test.tsx`
- `web/src/hooks/use-versions.test.tsx`
- `web/src/hooks/use-versions.ts`
- `web/src/lib/server-build.test.ts` (new)
- `web/src/lib/server-build.ts` (new)
