# Story 33.5: Stratum Versions, Updates and Compatibility

Status: review

<!-- Implements Epic 33 ADR-4 (decisions 1 to 4). FR433, FR434. Branch story/33-5-stratum-versions-updates-and-compatibility, from story/33-4-the-api-installs-and-starts-stratum (94a0af88; Story 33.4 is in review, its fix commits are merged in, never rebased). API only, plus the web's API types; Story 33.6 shows all of it (ADR-5 decisions 4 and 5). -->

## Story

As an **administrator**,
I want **to see Stratum's releases and know when a newer one is out**,
so that **I keep the fork up to date**.

## Acceptance Criteria

1. **Given** `GET /versions?build=stratum`, **then** it lists Stratum releases newest first with base version, prerelease flag and date, from the job's cache, leaving out bases below the minimum (ADR-4 decision 1).
2. **Given** `GET /server/status` with Stratum installed, **then** it answers `build` and `build_version` beside `version` (FR433; ADR-4 decision 2).
3. **Given** a newer Stratum release on the installed channel, **then** it is reported as an update; a newer vanilla release than Stratum's newest base is reported as information, not as an update (FR434; ADR-4 decision 3).
4. **Given** Stratum installed, **then** mod compatibility and world options use the base game version (FR433; ADR-4 decision 4).
5. **Given** GitHub unreachable or rate limited, **then** the job logs it and keeps the last list, as for vanilla.
6. `just check` green.

## Tasks / Subtasks

- [x] Task 1: The job reads Stratum's releases into the version cache, throttled + tests (AC 1, 5)
  - [x] `services/stratum_releases.py`: `list_stratum_releases(client)`: one request, `GET {STRATUM_RELEASES_API}?per_page=100` (GitHub's largest page; the repo had 40 releases on 2026-12-20, so one page holds them all). A 404 or an answer that is not a list raises `DownloadServerError` (so the last list is kept, never wiped by a bad answer); errors as `_get_json` already maps them (unreachable, 403/429, other HTTP errors, not JSON).
  - [x] Order (`parse_releases`): by base game version, then `published_at`, newest first; undated last, as today. The base comes first because GitHub dates do not follow the version alone: `v1.22.1-stratum.1` (a prerelease) was published after `v1.22.3-stratum.10`, and `-stratum.N-indev.M` builds are published both before and after `-stratum.N` (`1.22.7-stratum.2-indev.2` came after `1.22.7-stratum.2`), so within a base the date says which is newer. The `unstable` alias (`parse_releases(...)[0]`) then never picks a lower base than one already out (a refinement of Story 33.4's order, recorded under Dev Notes).
  - [x] `models/versions.py`: `StratumVersionInfo` (`version`, `base_version`, `prerelease`, `published_at`, `channel` (`unstable` for a prerelease, else `stable`), `is_latest` (newest of its channel)).
  - [x] `services/versions_cache.py`: the Stratum list, the time it was read (`stratum_cached_at`), and the time of the last attempt (monotonic), reset by `clear()`.
  - [x] `services/stratum_versions.py`: `STRATUM_REFRESH_MIN_SECONDS = 300`; `refresh_stratum_versions(service)`: when the last attempt was less than 300 s ago, nothing (logged at debug); else marks the attempt (before any await, so two callers cannot both pass), reads the list once through `ServerService.list_stratum_releases()`, keeps releases whose base is supported (`is_version_supported`) and which have their one linux-x64 asset (what cannot be installed is not listed, as vanilla skips versions without a CDN URL), and stores it; on `DownloadServerError` logs `stratum_versions_api_error` (warning) and keeps the last list. Logs `new_stratum_version_detected` when the newest stable or unstable release changes, as vanilla does.
  - [x] `jobs/server_versions.py`: after the vanilla channels, `await refresh_stratum_versions(server_service)`; a Stratum failure never touches the vanilla cache, and the reverse. `version_check_summary` gains `stratum` (the newest stable) and `stratum_read` (false when throttled or failed).
  - [x] Rate: the job's interval may be as short as 1 s (`server_versions_refresh_interval`, `ge=0`), so the 300 s throttle, not the interval, keeps GitHub to at most 12 list requests an hour from the job and the route together, inside the 60 unauthenticated requests an hour GitHub allows per IP, with room for installs (two requests each, Story 33.4) and Stratum's own update check from the same address.
  - [x] Tests (respx and fakes, no network): the list request and its parse; base-then-date order (the 1.22.1 and indev cases above); refresh stores supported releases with a linux-x64 asset only, sets `channel` and `is_latest`; throttle (a second call within 300 s makes no request; after it, one); 403, 429, 500, timeout, connect error, not JSON, not a list, 404: logged, last list and its time kept; the job calls the refresh and a Stratum failure leaves the vanilla cache updated; existing job tests stay green; an autouse fixture in `tests/conftest.py` keeps every other test's job and route from asking GitHub (lifespan clients run the job at start).
- [x] Task 2: `GET /versions?build=stratum` + tests (AC 1, 5)
  - [x] `routers/versions.py`: `build: ServerBuild = vanilla` query parameter; vanilla answers exactly as today plus `build: "vanilla"`. Stratum answers `StratumVersionListResponse` (`build: "stratum"`, `versions`, `total`, `cached: true`, `cached_at`: when the list was read from GitHub) from the cache only, filtered by `channel` (`stable`: not prerelease; `unstable`: prerelease, as vanilla's unstable channel). An empty cache (job disabled with interval 0, or not run yet) is filled once through `refresh_stratum_versions` (the same throttle); still empty: 503 `EXTERNAL_API_ERROR` with words to act on.
  - [x] Web: `web/src/api/types.ts` gains `ServerBuild`, `StratumVersionInfo`, `StratumVersionListResponse`, and `build` on `VersionListResponse` (types only; the client's snake-to-camel translation covers the new keys; Story 33.6 uses them).
  - [x] Tests: listing newest first with the fields; channel filters; an unsupported base and a release without linux-x64 left out; served from the cache with no GitHub request when filled; empty cache filled once, then 503 when GitHub fails, and no second request inside the throttle; vanilla unchanged (`build=vanilla` and no `build`); an unknown build 422; Monitor reads it, no key 401.
- [x] Task 3: Status reports the build, updates and newer game versions + tests (AC 2, 3)
  - [x] `ServerStatus` gains `build` (`vanilla`, `stratum`; null when nothing is installed), `build_version` (Stratum's own version, the game version for vanilla), `update_version` and `newer_game_version`; `version` stays the base game version. Set in every state that has a server installed, installing included.
  - [x] `services/server_updates.py` (pure, from the installed build, the vanilla cache and the Stratum list): **vanilla**: `update_version` is the latest stable Vintage Story when newer than the installed version (`compare_game_versions`; the web's rule since Story 21.5), `newer_game_version` null. **Stratum** (ADR-4 decision 3): the installed channel is the cached release's (`unstable` for a prerelease); when the installed release is not in the list, `-indev.` in its version means unstable. Candidates: the listed releases, prereleases only for `unstable`. `update_version` is the newest candidate when it is newer than the installed release, by the list's order (base, then date); for a release not in the list, by base, then Stratum's rev, sub-rev and indev number. `newer_game_version` is the latest stable Vintage Story when its version is above the newest candidate's base (information, never an update); null when the Stratum list is empty.
  - [x] Web: `ServerStatus` in `types.ts` gains `build`, `buildVersion`, `updateVersion`, `newerGameVersion`; test fixtures that build a full `ServerStatus` gain them. No UI change (Story 33.6).
  - [x] Tests: the update rules as a table (stable newer, unstable prerelease newer, a stable install not offered a prerelease, an unstable install offered a newer stable, same version, installed newer than the list, installed not in the list, empty list, a lower-base release published later not offered); `newer_game_version` (vanilla ahead, level, behind, Stratum list empty); vanilla `update_version`; `GET /server/status` with Stratum, vanilla, nothing installed and while installing.
- [x] Task 4: Compatibility uses the base game version with Stratum installed + tests (AC 4)
  - [x] Nothing to change in the code if Story 33.4 holds: `current_version` keeps the base version, and `installed_game_version()` (mod updates and compatibility), `world_options._installed_version` (the catalogue's cache key and answer) and `is_version_supported` at start read it. Tests prove it with a Stratum install on record (`server_build.json`, `.vsmanager-build`, `current_version` `1.22.7`): the mod update check and compatibility read `1.22.7`, `GET /world-options` answers `game_version` `1.22.7`, and a Stratum install whose base is 1.22.x passes the start's version floor. A change only if a test finds a reader of the build's version.
- [x] Task 5: Validation and record (AC 6)
  - [x] ADR-4 gains a "Story 33.5" note: the 300 s throttle and the one fill on an empty cache (why: the job's interval may be 1 s, and a disabled job would leave the list empty forever), and the base-then-date order.
  - [x] `just check` green; counts recorded; Dev Agent Record and File List; story to review.

## Dev Notes

### What Story 33.4 left (branch `story/33-4-the-api-installs-and-starts-stratum`)

- `services/stratum_releases.py`: `STRATUM_RELEASES_API`, `STRATUM_VERSION_PATTERN` (`<x.y.z>-stratum.<rev>[.<n>][-indev.<n>]`), `stratum_base_version`, `StratumRelease(version, base_version, prerelease, published_at, asset)`, `parse_release`, `parse_releases` (drafts and other tags left out), `resolve_stratum_release`, `_get_json` (404 is None; 403/429 "60 requests an hour"; other failures `DownloadServerError`).
- `ServerService.resolve_stratum_release`, `get_installed_build()` (`InstalledBuild(build, version)`, None when not installed), `get_installed_version()` (base version), `is_version_supported(version)` (`MIN_SUPPORTED_VERSION` 1.22), `_get_http_client()` (the one `httpx` client; respx mocks it).
- Records: `vsmanager/current_version` (base), `vsmanager/server_build.json` and `.vsmanager-build` (Stratum only; none means vanilla).
- Tests: `tests/server/stratum_helpers.py` (`STRATUM_VERSION`, `BASE_VERSION`, fake releases), `tests/test_stratum_releases.py` (`github_release(...)` helper), `tests/server/conftest.py` (`test_settings`, `installed_settings`, `close_service`).

### Facts (checked 2026-12-20)

- GitHub's list (`/repos/StratumServer/Stratum/releases?per_page=100`, read once by hand for this story; no test reaches GitHub): 40 releases, bases 1.22.1 to 1.22.7. Indev builds are marked prerelease; so is `v1.22.1-stratum.1`, which has no `-indev`, so the flag is GitHub's, not the tag's. Some older releases have no linux-x64 asset (`v1.22.3-stratum.3`, `.5`). Published dates: see Task 1's order.
- Vanilla today: the `server_versions_check` job (`jobs/server_versions.py`) fills `versions_cache` (latest stable/unstable strings and full lists per channel), runs at API start and every `server_versions_refresh_interval` (default 86400 s, 0 disables, no minimum). `GET /versions` reads `api.vintagestory.at` live and falls back to the cache (`cached: true`). `GET /server/status` gives `available_stable_version`, `available_unstable_version`, `version_last_checked`; the web decides an update (`VersionPage.tsx` `InstalledVersionCard`: latest stable newer than `version`, `compareVersions`).
- `compare_game_versions` (`services/mod_compatibility.py`) compares game versions (base, then stable above pre-release).
- Readers of `current_version`: `mod_updates.installed_game_version`, `world_options._installed_version`, `routers/server.py` status and install, start's version floor.

### Decisions

- The Stratum list is served from the cache only: GitHub's unauthenticated limit (60 an hour per IP) cannot take a request per page view. The vanilla path is unchanged.
- One throttle for job and route (300 s): ADR-4 decision 1 assumed the shortest interval keeps within the limit; the setting allows 1 s, so the throttle does.
- `update_version` for both builds, so Story 33.6 reads one field; for vanilla it repeats the web's own rule, which keeps working unchanged. The web should install `update_version` itself (not an alias): `stable` resolves through GitHub's `/releases/latest`, whose idea of latest is GitHub's.
- `newer_game_version` compares with the latest **stable** Vintage Story; a vanilla pre-release is not news for a Stratum server.

### Guardrails

- No suppressions. No test reaches GitHub or the vintagestory hosts (respx, fakes).
- Existing behaviour: vanilla `GET /versions`, its error answers and the existing status fields unchanged; existing web behaviour unchanged (types only).
- Logging: snake_case events with key=value; no secrets involved.
- Commits: `refactor(story-33.5/task-1)`, `feat(story-33.5/task-2)` (release note: Stratum's releases listed at `GET /versions?build=stratum`), `feat(story-33.5/task-3)` (release note: the server status shows the installed build and whether an update is out), `test(story-33.5/task-4)`, `chore(story-33.5/task-5)`.

### References

- `_bmad-output/planning-artifacts/architecture/epic-33-world-height-and-stratum.md` (ADR-3, ADR-4, ADR-5 decisions 4 and 5)
- `_bmad-output/planning-artifacts/epics.md` (Epic 33, Stories 33.5 and 33.6)
- `_bmad-output/planning-artifacts/prd.md` (FR433, FR434)
- `_bmad-output/implementation-artifacts/33-4-the-api-installs-and-starts-stratum.md`
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**`just check` (Task 5, 2026-12-20, about 12:12 PM ET, at `d15281b8` plus the ADR note):** exit 0. API 5696 passed (80 added by this story: 77 in its four new test files, the status key lists in `test_endpoints.py` and `test_install_safety.py` extended), web 4966 passed, every script test passed, ruff, Prettier and pyright clean (0 errors).

**`just semgrep` (about 12:15 PM ET):** 0 findings (280 rules, 332 files); no `nosemgrep` was added.

**No test reaches GitHub (checked):** the whole API suite was run once with a throwaway pytest plugin (in the session scratchpad, not in the repo) that refuses and records every DNS lookup. Before the conftest fixture below, two lifespan tests (`test_install_recovery.py::TestAtApiStart::test_the_api_starts_when_it_fails`, `test_app_factory.py::TestCreateApp::test_app_starts_with_the_settings_it_was_given`) looked up `api.github.com`, because every lifespan client runs `server_versions_check` once at start; after it, none did. The same run shows 83 lookups of `api.vintagestory.at` by the same lifespan job's vanilla part: older than this story, and harmless offline (the job logs and keeps the cache), so left as it is and reported.

**GitHub's list, read once by hand (2026-12-20, about 11:55 AM ET):** `GET /repos/StratumServer/Stratum/releases?per_page=100`, unauthenticated: 40 releases, the facts under Dev Notes.

### Implementation decisions

- **Throttle and the empty-cache fill (recorded in ADR-4 as a Story 33.5 note; the decisions stand).** `STRATUM_REFRESH_MIN_SECONDS = 300` in `services/stratum_versions.py`, shared by the job and the route through the cache's last-attempt time (monotonic), marked before the request so concurrent callers cannot both ask. A failed read counts, so a rate-limited GitHub is not asked again at once. `GET /versions?build=stratum` fills an empty cache once within the throttle, so the list works with the job disabled; else 503 `EXTERNAL_API_ERROR`.
- **A bad answer never wipes the list.** `list_stratum_releases` raises `DownloadServerError` for a 404 or a non-list answer as well as for the errors `_get_json` already maps; a list (even empty) replaces the cache.
- **Order: base, then date** (`parse_releases`, `release_order`); a change to Story 33.4's date-only order, which the `unstable` alias also uses, so the alias, the list and the update agree. The real list motivated it (Dev Notes, Facts).
- **Update rules** in `services/server_updates.py` (pure): position in the cached list decides "newer" for a listed installed release; an unlisted one is compared by `_stratum_key` (base, rev, sub-rev, release above its indev builds, indev number). `newer_game_version` compares the cached latest stable Vintage Story with the newest base among the channel's candidates (`compare_game_versions`). Vanilla `update_version` repeats the web's Story 21.5 rule, so Story 33.6 can read one field for both builds.
- **Status.** `get_server_status` builds one `ServerStatus` and sets the installed server's fields through `_add_installed_build` (installing over an install included); `version` stays the base game version.
- **Tests never reach GitHub.** An autouse fixture in `tests/conftest.py` (`no_github_stratum_list`) replaces `ServerService.list_stratum_releases` with a read that fails as offline (changed in review, below); the refresh's own tests ask for `real_stratum_refresh` and serve GitHub's answers with respx.
- **Summary log:** `version_check_summary` gains `stratum` (newest stable) and `stratum_read` (false when throttled or failed) rather than a `stratum_error`, since a throttled skip is not an error.
- **Web:** types only (`ServerBuild`, `StratumVersionInfo`, `StratumVersionListResponse`, `VersionListResponse.build`, the four `ServerStatus` fields); the client's generic snake-to-camel translation covers them. Two test fixtures that build a full `ServerStatus` gained the fields. No UI change.
- **No deviation from ADR-4's decisions;** the ADR note records how decisions 1 and 3 were built.

### Review fixes (2026-12-20)

An independent review found one medium and four low findings; all fixed on this branch, the story stays in review.

- **Concurrent refreshes share one read (medium).** With the cache empty, a request (or the start-up job) arriving while another caller read GitHub hit the throttle and answered 503 although the list was about to arrive. `refresh_stratum_versions` now keeps the read in flight as a task; a later caller waits for it (shielded, so a cancelled caller leaves it running) and gets its result. The budget is unchanged: one request per 300 s, failures counted. Tests: two concurrent refreshes both get the list (or both the failure) with one GitHub request; a cancelled first caller; two concurrent `GET /versions?build=stratum` with an empty cache answer 200 (or the same 503) with one request. ADR-4's note updated.
- **One page for the alias and the list.** `RELEASES_PAGE_SIZE` is 100 and `RELEASES_LIST_URL` is read by both `list_stratum_releases` and the `unstable` alias (was 30 for the alias).
- **One Stratum version pattern.** `STRATUM_VERSION_PATTERN` names `rev`, `sub` and `indev`; `server_updates` reads it with `fullmatch` instead of its own copy (which, with `$`, also accepted a trailing newline; installed versions are validated with `fullmatch`, so no reachable version changes).
- **Not-JSON answers logged.** `_get_json` logs `stratum_releases_invalid_json` (status code, content type, error type; no body) before raising.
- **Tests.** The conftest stub moved to the service method every reader goes through, so it no longer depends on how the job and the router import the refresh; `test_no_github_in_tests.py` checks the stub and the opt-out, and the job tests' fake services gained the awaited method. A full run with a throwaway DNS guard plugin (scratchpad, not in the repo) recorded no lookup of api.github.com. `test_server_updates` compares base versions as numbers; every `TestFromTheCache` request runs under `respx.mock`.
- **Accepted as is:** the throttle is in memory and resets when the API restarts.
- **`just check` (about 12:30 PM ET):** exit 0. API 5741 passed, web 4966 passed, every script test passed, ruff, Prettier and pyright clean. **`just semgrep`:** 0 findings (280 rules, 332 files); no `nosemgrep` added.

### Completion Notes List

- AC 1: Tasks 1 and 2. `test_stratum_versions.py` (one request, base-then-date order with the real 1.22.1 and indev cases, installable entries only, `channel` and `is_latest`, cache) and `test_stratum_versions_endpoint.py` (newest first with every field, bases below 1.22 and releases without linux-x64 left out, channel filters, served from the cache with no request, Monitor reads it, 401, 422 for an unknown build, vanilla unchanged).
- AC 2: Task 3. `test_server_updates.py::TestStatus`: `build` and `build_version` beside `version` for Stratum, vanilla, nothing installed and while installing.
- AC 3: Task 3. `TestStratumUpdates` (15 cases: channel rules, unlisted installs, lower base published later, indev after its release), `TestNewerGameVersion` (information, never an update; per channel), `TestVanillaUpdates`, and the status route.
- AC 4: Task 4. `test_stratum_compatibility.py`: with Stratum on record, `installed_game_version()` and a mod compatibility evaluation read `1.22.7`, the world option catalogue's `game_version` is `1.22.7`, the start's version floor reads the base version. No code change was needed.
- AC 5: Tasks 1 and 2. 403, 429, 5xx, timeout, connect error, not JSON, not a list: logged (`stratum_versions_api_error`, warning), last list and its time kept; the job keeps updating the vanilla cache when GitHub fails and the reverse; the route serves the kept list while GitHub fails.
- AC 6: `just check` above.

### File List

- `_bmad-output/implementation-artifacts/33-5-stratum-versions-updates-and-compatibility.md` (new)
- `_bmad-output/planning-artifacts/architecture/epic-33-world-height-and-stratum.md` (ADR-4: Story 33.5 note)
- `api/src/vintagestory_api/jobs/server_versions.py` (reads Stratum's releases)
- `api/src/vintagestory_api/models/server.py` (`ServerStatus.build`, `build_version`, `update_version`, `newer_game_version`)
- `api/src/vintagestory_api/models/versions.py` (`StratumVersionInfo`, `StratumVersionListResponse`, `VersionListResponse.build`)
- `api/src/vintagestory_api/routers/versions.py` (`?build=stratum`)
- `api/src/vintagestory_api/services/server.py` (`list_stratum_releases`, status fields)
- `api/src/vintagestory_api/services/server_updates.py` (new)
- `api/src/vintagestory_api/services/stratum_releases.py` (`list_stratum_releases`, base-then-date order; review: one list page, the shared pattern, not-JSON log)
- `api/src/vintagestory_api/services/stratum_versions.py` (new; review: concurrent callers share one read)
- `api/src/vintagestory_api/services/versions_cache.py` (Stratum list, times)
- `api/tests/conftest.py` (`no_github_stratum_list`, `real_stratum_refresh`)
- `api/tests/jobs/test_server_versions.py` (fake services read Stratum's list; review)
- `api/tests/server/stratum_helpers.py` (`listed_release`, `GITHUB_LIST`)
- `api/tests/server/test_endpoints.py` (status keys)
- `api/tests/server/test_install_safety.py` (status keys)
- `api/tests/server/test_no_github_in_tests.py` (new; review)
- `api/tests/server/test_server_updates.py` (new)
- `api/tests/server/test_stratum_compatibility.py` (new)
- `api/tests/server/test_stratum_versions.py` (new)
- `api/tests/server/test_stratum_versions_endpoint.py` (new)
- `api/tests/test_stratum_releases.py` (one list page, the pattern's parts, not-JSON log; review)
- `web/src/api/types.ts`
- `web/src/features/dashboard/Dashboard.test.tsx`
- `web/src/features/game-server/SettingsPage.test.tsx`
