# Story 33.6: The Web Chooses the Server Build

Status: ready-for-dev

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

- [ ] Task 1: The web knows the build: labels, Stratum's version list and installs that carry the build + tests (AC 1, 2)
  - [ ] `web/src/lib/server-build.ts`: `BUILD_NAMES` (`vanilla`: "Vintage Story", `stratum`: "Stratum"), `STRATUM_SITE_URL` (`https://stratumvs.dev`), `STRATUM_DESCRIPTION` (one line: a server-side fork of Vintage Story, built for performance, that players join with the normal game), `isStratumVersion(version)` (the API's pattern: `<x.y.z>-stratum.<rev>[.<n>][-indev.<n>]`), `buildOfVersion(version)` (`stratum` for that shape, else `vanilla`: Retry of a failed install reads the build from the failed version, since the install status has no build field), `installedBuildLabel({build, buildVersion, version})` ("Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)" for Stratum; the game version alone for vanilla, as today), `buildVersionLabel(build, version, baseVersion?)` for a version about to be installed, `compareStratumVersions(a, b, order?)` (the API's order when both are in the cached list, which is newest first by base then date; else base, rev, sub-rev, a release above its indev builds, indev number, as `server_updates._stratum_key`), and `stratumReleaseUrl(version)` (GitHub release page `https://github.com/StratumServer/Stratum/releases/tag/v<version>`).
  - [ ] `web/src/api/query-keys.ts`: `versions.stratum(channel?)` (`['versions', 'build', 'stratum', channel?]`, under the `['versions']` prefix the install mutation already invalidates). `web/src/hooks/use-versions.ts`: `useStratumVersions({channel, enabled})` reading `GET /versions?build=stratum[&channel=]` (`StratumVersionListResponse`), stale time as vanilla's.
  - [ ] `web/src/api/server.ts`: `InstallServerOptions.build?: ServerBuild`, sent when given (the API defaults to vanilla, so a call without it is unchanged).
  - [ ] Tests: `server-build.test.ts` (labels; the Stratum pattern with indev and sub-rev cases, a vanilla pre-release not taken for Stratum; `compareStratumVersions` by list order, including an indev published after its release, and by key for versions not in the list); `use-versions.test.tsx` (the Stratum path with and without a channel, camelCased fields, its own query key); `server.test.ts` or the hook's test (the install body carries `build` when given and not otherwise).
- [ ] Task 2: The Version page and the dashboard show the build, and updates follow ADR-4 decision 3 + tests (AC 2, 4)
  - [ ] `VersionPage` `InstalledVersionCard`: "Installed Version" shows `installedBuildLabel`; the update banner reads `updateVersion` (the API's, for both builds since Story 33.5) instead of comparing `availableStableVersion` with `version`: "Update Available: Stratum 1.22.7-stratum.4" / "A newer version of Stratum is available." for Stratum, the vanilla text unchanged. With Stratum, `newerGameVersion` shows as information, never as an update: "Vintage Story 1.22.8 is out; Stratum has not caught up yet." (`role="status"`, muted, not the update banner).
  - [ ] `QuickInstallButton`: installed, it offers `updateVersion` of the installed build ("Update to 1.21.6" / "Update to Stratum 1.22.7-stratum.4") and installs that exact version with the installed build and `force` (never an alias: Stratum's `stable` resolves through GitHub's `/releases/latest`); nothing when `updateVersion` is null. Not installed, it offers the latest stable Vintage Story as today. The Story 21.5 precedence rule moved to the API with Story 33.5 (`TestVanillaUpdates`); the web tests now check that the button and the banner follow `updateVersion`.
  - [ ] `UpdateErrorCard`: "Stratum … (Vintage Story …) is still installed." for Stratum; Retry (both cards) installs the failed version with the build read from it (`buildOfVersion`), so a failed Stratum install retries as Stratum.
  - [ ] Dashboard `ServerStatusCard`: Stratum reads "Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)"; vanilla "Version 1.22.7" as today. The header and sidebar show no game version (checked), so nothing changes there.
  - [ ] Monitor: the build shows on both pages; the quick button, Select and Remove stay Admin-only, as today.
  - [ ] Tests: `VersionPage.test.tsx` (Stratum installed: the label, the Stratum update banner from `updateVersion`, `newerGameVersion` as information and no update banner when `updateVersion` is null, a vanilla `availableStableVersion` newer than the base no longer offered with Stratum; vanilla banner from `updateVersion`; Monitor sees the label and no install controls); `QuickInstallButton.test.tsx` (update body `{version, force: true, build}` for each build; hidden without `updateVersion`; fresh install unchanged); `InstallErrorCard` tests (Stratum retry body, still-installed label); `ServerStatusCard.test.tsx` (Stratum label, vanilla unchanged). Existing status fixtures gain `build`, `build_version`, `update_version`, `newer_game_version`.
- [ ] Task 3: The version list and the install dialog offer Vintage Story or Stratum + tests (AC 1, 3, 4)
  - [ ] `components/ServerBuildChoice.tsx`: a radio fieldset ("Server": Vintage Story / Stratum), with `STRATUM_DESCRIPTION` and a link to Stratum's site (new tab, `OPENS_IN_NEW_TAB` label) under the Stratum option, test IDs by prefix so the page and the dialog can both use it.
  - [ ] Version page "Available Versions": the build choice beside the channel filter, starting at the installed build (vanilla when none); the table follows the build and the channel (`useVersions` or `useStratumVersions`); the Stratum list's error (503 when GitHub cannot be read and nothing is cached) shows in the existing error box with Retry. "Installed" and "newer" marks compare with the installed build's own version, and only for the installed build's list (a vanilla 1.22.7 row is not "Installed" when Stratum 1.22.7-stratum.3 is).
  - [ ] `VersionTable`: also takes Stratum rows (a discriminated `build` prop, so the vanilla call and its tests are unchanged): the third column is "Base game" (the Vintage Story version) instead of "Size", the link goes to the GitHub release, and the order is the API's (newest first by base, then date) instead of the vanilla version order.
  - [ ] `InstallVersionDialog`: starts at the row's build and version; offers `ServerBuildChoice`; below it a version select that lists the chosen build's versions (all channels, labelled "1.22.7-stratum.3 (Vintage Story 1.22.7, latest)") and follows the choice (on a build change it picks that build's latest stable, else its newest); the details show the channel and size (vanilla) or base game and release date (Stratum). The action is `switch` when the chosen build differs from the installed one ("Switch to Stratum" / "Switch to Vintage Story", button "Switch", `force`), with the notice "Worlds, mods and configs are kept. Saves move between Vintage Story and Stratum both ways." and no move-back warning; on a switch from vanilla to Stratum it adds that each world's `serverroles.json` is set aside as `serverroles.json.bak` so Stratum takes the roles from `serverconfig.json` (ADR-3 decision 8). Within a build: install, upgrade, reinstall or downgrade as today (Stratum compared with `compareStratumVersions`); a switch to a lower base game version also shows the downgrade warning and its checkbox, since the game version goes down. The request sends the exact version and the build. A 409 `SERVER_ALREADY_INSTALLED` (only when the page's status is stale, since the web sends `force` whenever a server is installed; its message names the base game version) reads "A server is already installed. Refresh the page to see it, then choose again." and refreshes the status.
  - [ ] Tests: `ServerBuildChoice.test.tsx` (both options, the description and link, change callback); `VersionTable.test.tsx` (Stratum rows: base game column, GitHub link, API order kept, installed mark); `InstallVersionDialog.test.tsx` (the choice with description and link; the select lists the chosen build's versions and follows a change; the body carries the build and exact version; switch title, notice, no move-back warning, the `serverroles.json` line only for vanilla to Stratum; Stratum upgrade and downgrade; a switch to a lower base asks for confirmation; the 409 text); `VersionPage.test.tsx` (the table follows the build choice; the Stratum error box; a Stratum row opens the dialog at Stratum; Monitor can switch the list and has no Select).
- [ ] Task 4: The README gains world height, recommended settings and Stratum (AC 5)
  - [ ] Under "Worlds": world height (`map_size_y` on create and reset, 32 to 16384 in steps of 32, both `MapSizeY` keys, the dialogs' warnings, `GET /world-options`' current height; a changed `MapSizeY` on a kept save does nothing, silently, until a reset; a reset keeps the roles' `DefaultSpawn`/`ForcedSpawn` points, which a lower height can leave above the new world's top), from Stories 33.1 and 33.3.
  - [ ] Recommended settings: `GET /worldgen-recommendations[?world=]`, the shipped entries (Terra Prety), the operator file `/data/vsmanager/worldgen-recommendations.json` (same shape; adds entries, replaces a shipped entry whole by modid; read on each request; a bad file or entry is reported in `override_error` and the log, the rest still served), options or heights the game does not allow listed under `ignored`, conflicts shown and never picked, nothing applied without Apply; from Story 33.2.
  - [ ] Stratum: what it is (link), installing and switching (an install with the build; worlds, mods and configs kept; saves move both ways; `serverroles.json` set aside on a switch to Stratum), the version and update rules (an update is a newer Stratum release on the installed channel; a newer Vintage Story is information), each world's own `stratum.json`, `stratum-commands.json`, `stratum-performance.json` and `serverroles.json` (written on the world's first start under Stratum, not copied into new worlds; edit them in the file manager; roles live in `serverroles.json` under Stratum and win over `serverconfig.json`'s), Stratum's update check (`UpdateChecker.Enabled`) and anonymous stats reporting (`ServerStats.Enabled`, what a report holds), both on by default, and how to turn them off in each world's `stratum.json` (with the server stopped). Features list and the Configuration note on choosing the game updated.
- [ ] Task 5: E2E for the build choice in the install dialog, in the CI set + test (AC 6)
  - [ ] `web/e2e/fixtures/versions/vanilla.json` and `stratum.json`: `GET /versions` answers in the API's shape (snake_case), made up but realistic (1.22.7 stable latest, a 1.22.8-rc unstable; Stratum 1.22.7-stratum.3 stable latest, an older one, an indev prerelease).
  - [ ] `web/e2e/server-build-choice.spec.ts` (untagged): served the two lists with `page.route` (the CI containers block the vintagestory hosts, and the Stratum list comes from GitHub, so the browser's requests are answered from the fixtures; no production setting is added), the server status rewritten to an installed vanilla 1.22.7, every other write refused. It selects a version, checks the dialog's choice, Stratum's description and link, switches to Stratum and sees the select list Stratum's fixture versions, sees the switch notice and no move-back warning, confirms, and checks the install request's body (`build: "stratum"`, the exact version, `force: true`) at the route, which refuses it so nothing changes on the stack. Also: switching back to Vintage Story lists the vanilla fixture again.
  - [ ] Run with `just test-e2e-ci web/e2e/server-build-choice.spec.ts` (after checking `docker ps -a --filter name=vintagestory-manager-e2e` is empty); `web/e2e/README.md` counts updated if they change.
- [ ] Task 6: Validation and record (AC 6)
  - [ ] `just check` green; the whole `just test-e2e-ci` once; counts recorded; Dev Agent Record and File List; story to review.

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

### Debug Log References

### Completion Notes List

### File List
