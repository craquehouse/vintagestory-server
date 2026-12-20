# Story 33.4: The API Installs and Starts Stratum

Status: in-progress

<!-- Implements Epic 33 ADR-3 (decisions 1 to 10; decisions 4, 6, 7, 8 and 9 as updated by Story 33.0). FR431, FR432, FR434. Branch story/33-4-the-api-installs-and-starts-stratum, from story/33-0-epic-33-technical-preparation (79a9655a). API only, apart from one install stage label in the web; Story 33.5 adds the Stratum version list, the status fields and updates, Story 33.6 the web's build choice and README. Open maintainer question, not decided here: whether the manager turns off Stratum's anonymous stats reporting; this story leaves `stratum.json` untouched, as ADR-3 decision 6 says. -->

## Story

As an **administrator**,
I want **to install Stratum instead of vanilla Vintage Story**,
so that **a busy server runs on the faster fork**.

## Acceptance Criteria

1. **Given** `POST /server/install` with `build: "stratum"` and a Stratum version or alias, **then** the linux-x64 asset is downloaded and checked against the release's sha256 digest, prepared in staging with `--stratum-prepare-only`, checked, its `.vanilla-cache/` and empty `Data/` removed, and swapped in as ADR-3 decisions 3 and 4 say; without `build`, the install is vanilla as today (FR431, FR432).
2. **Given** a missing or wrong digest, a prepare that exits non-zero or times out, or missing files after prepare, **then** the install fails with `CHECKSUM_MISMATCH` or `INSTALLATION_FAILED` and the installed server is untouched.
3. **Given** a Stratum install, **then** `current_version` holds the base game version and `server_build.json` and `.vsmanager-build` record the build, and an install interrupted at any step is recovered at API start as today (ADR-3 decision 5).
4. **Given** Stratum installed, **then** start runs `StratumServer --stratum-skip-bootstrap --stratum-no-banner --dataPath <world>`, and stop, restart, console, readiness and player tracking work as with vanilla (ADR-3 decision 6; the lines Story 33.0 found).
5. **Given** a switch from Stratum to vanilla or back, **then** it is an install with `force`, and every world, mod and config is kept; on a switch from vanilla to Stratum each world's leftover `serverroles.json` is renamed to `serverroles.json.bak`, so Stratum takes the roles from `serverconfig.json`; a Stratum-to-Stratum upgrade or reinstall leaves `serverroles.json` alone (FR434; ADR-3 decision 8).
6. Unit tests use a fake `StratumServer` and a zip built in the test; the E2E question is settled as ADR-3 decision 9 says.
7. **Given** the dev stack, **then** a Stratum install starts the primary world, and `/stratum` answers in the console (Docker check, recorded in the story).
8. `just check` green.

## Tasks / Subtasks

- [x] Task 1: The installed build is recorded and recovered with the version + tests (AC 3)
  - [x] `ServerBuild` (`StrEnum`: `vanilla`, `stratum`) in `models/server.py`. `InstalledBuild` (frozen dataclass: `build`, `version`, the build's own version: `1.22.7-stratum.3` for Stratum, the game version for vanilla) in `services/install_recovery.py`.
  - [x] `install_recovery.py`: `BUILD_MARKER = ".vsmanager-build"` and `vsmanager/server_build.json`, both `{"build": "stratum", "version": "1.22.7-stratum.3"}`. `write_build_marker(server_dir, build)` (nothing for vanilla: no file means vanilla), `read_build_marker(server_dir)`, `save_installed_build(settings, build)` (writes the file for Stratum, removes it for vanilla), `read_installed_build(settings)` (no file, or a file that is not that shape, reads as vanilla with `current_version` as its version; a damaged file is logged, never raised). Atomic writes as the version's.
  - [x] Recovery: wherever the version on record is confirmed or corrected (`_ensure_working_server`) or a server is put in place (`_put_in_place`), the build on record is set from that server's `.vsmanager-build` (none: vanilla). In a staged server the build marker is written before the version marker, so a marked server always carries its build.
  - [x] `ServerService`: `get_installed_build()`; `_swap_and_record_version(staged, backup, version, build)` saves the version and then the build, and on a failure puts the previous version and build back on record along with the files; `uninstall_server` removes `server_build.json`. A vanilla install records vanilla (removes the file), so a switch back to vanilla reads vanilla.
  - [x] Tests: round trips; missing and damaged `server_build.json`; vanilla removes the file; recovery after a kill between each step of a Stratum install (staged server marked, live moved to backup, swapped, version saved but not the build) ends with the right files and the right version and build on record; a pre-33.4 server with no build marker reads vanilla; uninstall removes the record; a failed record write rolls back both records.
- [x] Task 2: Read Stratum releases from GitHub + tests (AC 1, 2)
  - [x] `services/stratum_releases.py`: `STRATUM_RELEASES_API = "https://api.github.com/repos/StratumServer/Stratum/releases"`; `STRATUM_VERSION_PATTERN` (`<x.y.z>-stratum.<rev>[.<n>][-indev.<n>]`, the tag without `v`); `stratum_base_version("1.22.7-stratum.3") == "1.22.7"`; `StratumRelease` (`version`, `base_version`, `prerelease`, `published_at`, `asset: ReleaseAsset | None` (the one `*-linux-x64.zip`)).
  - [x] `resolve_stratum_release(client, version)`: a version reads `/releases/tags/v<version>` (404: None); `stable` reads `/releases/latest` (GitHub's newest that is neither a draft nor a prerelease); `unstable` the newest of `/releases?per_page=30` by `published_at`, drafts skipped, prereleases included. A tag that does not match the pattern is not a Stratum release (None). Unreachable, a timeout, a non-JSON answer or an HTTP error other than 404 (rate limits included) raise `DownloadServerError` with words to act on (502 `EXTERNAL_API_ERROR`). `parse_release(data)` and `parse_releases(data)` are public, for Story 33.5's list.
  - [x] Reuse Epic 28's reader where it fits: `ReleaseAsset` gains `digest: str | None = None` and `mod_releases.parse_assets(raw)` reads `name`, `browser_download_url` and `digest` for both; `tag_version` strips the `v`. The forge lookup's guarded transport stays for user links; this fixed GitHub host goes through the service's own `httpx` client, as the vintagestory hosts do.
  - [x] Tests (respx, no network): each form; a 404 tag; latest skips prereleases (GitHub does it; the parser keeps the flag); unstable picks a prerelease when newest and skips drafts; a tag that is not Stratum's; no linux-x64 asset; the digest read; 403/500/timeout/connect errors/not JSON raise `DownloadServerError`; `parse_assets` keeps mod release behaviour (Epic 28 tests stay green).
- [x] Task 3: Install Stratum into staging, prepare and check it + tests (AC 1, 2, 3)
  - [x] `services/stratum_install.py`: `download_asset(client, asset, dest_dir, on_progress)` streams the zip into the staging folder hashing as it goes (stall and connect timeouts as the vanilla download), `verify_sha256(actual, digest)` (`sha256:<hex>`; missing or other algorithm or mismatch: `CHECKSUM_MISMATCH`); `unpack(zip, server_dir)` member by member, refusing absolute names, `..`, links and anything outside the folder (`INSTALLATION_FAILED`, "The downloaded Stratum archive is damaged"); `StratumServer` must be in it; `chmod u+x`.
  - [x] `prepare(server_dir, base_version, timeout)` runs `<server_dir>/StratumServer --stratum-prepare-only --stratum-no-banner` with `server_dir` as its working folder, stdin closed, stdout and stderr read line by line into the manager's log (`stratum_prepare_output`), killed after `STRATUM_PREPARE_TIMEOUT_SECONDS` (300). It must exit 0, and `VintagestoryServer.dll`, `VintagestoryLib.dll` and a `.stratum-base` holding the base version must be there; else `StratumPrepareError` with the reason (exit code, timeout, the missing file, a different base). Then `.vanilla-cache/` is deleted and `Data/` removed when empty (kept and logged otherwise).
  - [x] `ServerService.install_server(version, *, force, build=ServerBuild.VANILLA)`: the Stratum path resolves the release before the install state changes (an alias or a version: `VERSION_NOT_FOUND`, `EXTERNAL_API_ERROR`, `INVALID_VERSION` for a version that is not Stratum's shape, `VERSION_NOT_SUPPORTED` below 1.22 by the base version), then the same precondition, already-installed, staging, post-install and swap steps as vanilla. Stages: `downloading` (percentage), `extracting`, new `preparing`, `configuring`. Markers: build then version (`current_version` and `.vsmanager-version` hold the base version, ADR-3 decision 5). Every failure discards the staging folder and leaves the live server and its records alone. The vanilla path is unchanged apart from recording vanilla.
  - [x] Web: `InstallStage` gains `preparing`, labelled "Preparing..." in `InstallProgress`, so the new stage is not shown blank (test beside it).
  - [x] Tests (a fake `StratumServer` shell script in a zip built in the test, served by respx): a full install of a version and of each alias with the files, markers and records; `.vanilla-cache/` and empty `Data/` gone, a non-empty `Data/` kept; the stages seen; missing digest, wrong digest, other algorithm (`CHECKSUM_MISMATCH`); prepare exits 1, times out (killed, short timeout), misses a dll, writes another base, writes no `.stratum-base`; a zip without `StratumServer`, with `..` or an absolute name, not a zip (`INSTALLATION_FAILED`); each failure leaves an installed vanilla server and its records untouched and no staging folder; a reinstall over Stratum with `force`.
- [x] Task 4: Start Stratum, and keep worlds right across a switch + tests (AC 4, 5)
  - [x] Start: with Stratum on record, the command is `[<server_dir>/StratumServer, --stratum-skip-bootstrap, --stratum-no-banner, --dataPath, <world folder relative to /data>]`, from `/data` as today; vanilla unchanged. Stop (SIGTERM, then kill), restart, the console, readiness, entity spawning and player tracking need no change: Stratum prints the same lines (Story 33.0, Task 4).
  - [x] Switch to Stratum: under the lifecycle lock, right before the swap, when the installed build is not Stratum (vanilla, or nothing installed), every world's `serverroles.json` (each registry world's data folder, and `serverdata` when no registry is loaded) is renamed to `serverroles.json.bak`, replacing an older one; a rename that fails fails the install (`INSTALLATION_FAILED`) with the live server untouched (vanilla ignores the file, so a rename already done is harmless). Stratum to Stratum leaves the files alone; to vanilla needs nothing.
  - [x] ADR-3 decision 7: a full copy of a world does not carry Stratum's per-world files (`stratum.json`, `stratum-commands.json`, `stratum-performance.json`, `serverroles.json`): added to `COPY_SKIPPED_DATA`, so a copy gets Stratum's defaults and its own stats `ServerId` on its first start.
  - [x] Tests: the Stratum command and cwd; vanilla's unchanged; a fake `StratumServer` (a real process) prints the ready line, a join and a leave and answers a console command: readiness, the console reply and the player count work, SIGTERM stops it and restart starts it again; `serverroles.json` renamed in every world on vanilla to Stratum and on a fresh Stratum install, an older `.bak` replaced, left alone on Stratum to Stratum and on Stratum to vanilla; worlds' saves, mods and configs unchanged by a switch either way; a failed rename fails the install and leaves the live server; a full copy skips the four files.
- [x] Task 5: `POST /server/install` takes `build` + tests (AC 1, 2, 5, 6)
  - [x] `InstallRequest.build: ServerBuild = vanilla` (`extra` unchanged); `version` also accepts the Stratum shape. Route order for Stratum: 422 `INVALID_VERSION` for a version that is neither the Stratum shape nor an alias; 409s as today (installing, running, already installed without `force`); the release resolved (404 `VERSION_NOT_FOUND`, 502 `EXTERNAL_API_ERROR`, 422 `VERSION_NOT_SUPPORTED` by the base version); 409s again after the network; the background install with the build. The answer adds `build`, and `version` is the Stratum version. Vanilla requests behave exactly as before.
  - [x] E2E (ADR-3 decision 9): decide between a fixture release and the recorded Docker check, and record why under Dev Notes.
  - [x] Tests: a Stratum install accepted with a version and each alias (background task called with the build); the errors above; a vanilla request without `build` unchanged; Monitor 403, no key 401.
- [ ] Task 6: Docker check and validation (AC 7, 8)
  - [ ] Build this branch's image as `vss-33-4`, run it as `vss-33-4-*` on a scratch data folder (host ports 19184 API, 42434 game), install Stratum through the API (`build: "stratum"`, `1.22.7-stratum.3` or an alias), start the primary world, send `/stratum` and record the reply; stop, restart, then switch back to vanilla (`force`) and start: the world is kept. Record the commands and key lines below; remove only what this check made.
  - [ ] `just check` green; record the counts; Dev Agent Record and File List; move the story to review.

## Dev Notes

### What Story 33.0 found (in the image, `v1.22.7-stratum.3`)

- The linux-x64 zip (10.9 MB, `digest` `sha256:32dcfac5...` on the GitHub asset) holds `LICENSE`, `NOTICE.md`, `README.md` and `StratumServer`, a framework-dependent single-file apphost that runs on the image's .NET 10.0.14 as `vsmanager` with no `DOTNET_ROOT`.
- `--stratum-prepare-only --stratum-no-banner` exits 0 in about 24 s; it downloads the base game from `api.vintagestory.at`/`cdn.vintagestory.at`, so a prepare needs those two hosts as well as GitHub. It writes only inside its folder: the vanilla files, 10 patched files, `.stratum-base` (`1.22.7`), `.stratum-patched-files`, `.stratum-patched-files-manifest`, `.vanilla-cache/` (369 MB, deletable) and an empty `Data/`. 345 MB once the cache is gone; the folder can be moved after prepare.
- A start with `--stratum-skip-bootstrap` needs no network. Stratum prints the ready line, the command echo, entity spawning, whitelist and ban replies, and the join, leave and rejoin lines unchanged. It writes `stratum.json`, `stratum-commands.json`, `stratum-performance.json` and `serverroles.json` into the world's data folder on its first start; `serverroles.json` wins over `serverconfig.json`'s roles. It rewrites `serverconfig.json` without null-valued keys (ADR-3 decision 10: readers treat missing as null; this story adds no reader of those keys).
- Saves move both ways; the only switch hazard is `serverroles.json` (AC 5).

### Where things are

- Install: `ServerService.install_server`, `_install_server_locked`, `_swap_and_record_version`, `download_server`, `verify_checksum`, `extract_server`, `setup_post_install`, `_cleanup_failed_install` (`services/server.py`); staging, markers and recovery (`services/install_recovery.py`); failure texts (`services/install_errors.py`: `install_failure_reason`, `DownloadServerError`).
- Start: `_start_server_locked` builds the command (`services/server.py`, "Build command to run server").
- Route: `routers/server.py` `install_server`; models `InstallRequest`, `InstallProgress`, `InstallationStage` (`models/server.py`).
- GitHub releases for mods: `services/mod_releases.py` (`ReleaseAsset`, `_parse_latest`, `tag_version`).
- Worlds: `current_registry()`, `world_for()` (`services/worlds.py`); full copy `_plan` and `COPY_SKIPPED_DATA` (`services/world_create.py`).
- Tests: `tests/server/` (`conftest.py` fixtures `test_settings`, `installed_settings`, `close_service`; `test_install*.py`, `test_install_recovery.py`, `test_lifecycle.py`, `test_install_endpoints.py`); `tests/test_mod_releases.py`; `tests/test_world_create.py`.

### Guardrails

- No suppressions; a semgrep finding on the unzip or the subprocess is first fixed in the code, and only a verified false positive gets `# nosemgrep: <full-rule-id> — <reason>`, named in the Dev Agent Record.
- No test reaches GitHub or the vintagestory hosts (respx); the fake `StratumServer` is a `#!/bin/sh` script written by the test.
- `current_version` stays the base version: mod compatibility, the world option cache and the version floor read it unchanged (ADR-3 decision 5, ADR-4 decision 4).
- `stratum.json` is never written by the manager (open maintainer question on stats reporting); keep the per-world Stratum file names in one place so that a later change has one spot to start from.
- Not in this story: `GET /versions?build=stratum`, status `build`/`build_version`, updates (Story 33.5); the web's build choice and README (Story 33.6).
- Docker: only `vss-33-4*` containers and images, ports 19184 and 42434, a scratch data folder; never `just docker restart`; the maintainer's `data/` read only.
- Commits: `refactor(story-33.4/task-1..4)` (nothing reaches a user before the route), `feat(story-33.4/task-5)` (release note: an admin can install Stratum instead of Vintage Story), `test(story-33.4/task-6)` for the Docker record, `chore(story-33.4)` for bookkeeping.

### References

- `_bmad-output/planning-artifacts/architecture/epic-33-world-height-and-stratum.md` (Facts "Installing and starting the game", "Stratum"; ADR-3)
- `_bmad-output/planning-artifacts/epics.md` (Epic 33, Story 33.4)
- `_bmad-output/planning-artifacts/prd.md` (FR431, FR432, FR434)
- `_bmad-output/implementation-artifacts/33-0-epic-33-technical-preparation.md` (Tasks 3 to 5)
- `_bmad-output/planning-artifacts/sprint-change-proposal-2026-12-20-epic-33.md`
- `project-context.md`

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Implementation decisions

- **E2E (ADR-3 decision 9): left to the recorded Docker check (Task 6); no fixture-release E2E.** A real prepare downloads the base game from `api.vintagestory.at` and `cdn.vintagestory.at`, which the E2E set blocks, and the E2E containers run no game, so an E2E install could only run a fake launcher. The unit tests already do that end to end, the fake launcher a real process: download, digest, unpack, prepare, tidy, swap, records, start, console, players, stop and restart (`tests/server/test_install_stratum.py`, `test_stratum_start_and_switch.py`, `test_install_stratum_endpoint.py`). A fixture release would also need a GitHub API base URL setting that exists only for tests and the replay container to serve a zip and its digest. The Docker check covers what only the real thing shows: the real release and digest, the real prepare in the image, `/stratum` answering, and a switch back to vanilla. Story 33.6, which adds the web's build choice, can revisit this if a web E2E needs it.

### Completion Notes List

### File List
