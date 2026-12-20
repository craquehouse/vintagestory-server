# Sprint Change Proposal: World Height and Stratum (Epic 33)

**Date:** 2026-12-20
**Trigger:** the maintainer, in conversation
**Scope:** a new epic, seven stories (one preparation story)

## 1. Issue Summary

**Trigger:** the maintainer asked whether a new world's height can be set. It cannot: the New world dialog offers only the options the game lists, and height (`MapSizeY`) is not one of them. The maintainer wanted it added, with the values worldgen mods recommend (448 for Terra Prety) as well as any height, which became `VSS-i9jx`. The maintainer then asked for Stratum support (`VSS-qr73`) and for one epic covering both (2026-12-20).

**Decided by the maintainer on `VSS-i9jx` (2026-12-20):**

1. Recommendations ship in the repo, and operators add or replace entries with a file in the data volume.
2. When two mods recommend different values, the dialog shows every value with a warning.
3. Whether a reset takes a new height on an existing world folder is researched first.

**Evidence:** `architecture/epic-33-world-height-and-stratum.md`, facts checked at `4b07ce45`, in the installed game 1.22.7, on Terra Prety's page and zip, and in Stratum's source and `v1.22.7-stratum.3` release. Four facts shape the design:

- No machine-readable source of recommendations exists: Terra Prety's figure is only in its page's description, and it has changed between versions. So the list is kept by hand, and the operator file lets a server keep up without a release.
- A reset already starts a new save and empties `Cache/` (Epic 32 ADR-3). So "a new height on an existing world folder" is narrower than it first looked: Story 33.0 checks that nothing else kept in the folder holds the old height.
- Stratum's launcher loads the game into its own process, so the manager must start the game through `StratumServer`, not `dotnet VintagestoryServer.dll`. Its `--stratum-prepare-only` mode lets the install download and patch everything before the swap, and `--stratum-skip-bootstrap` keeps a start off the network.
- Stratum's release binary is built for .NET 10, the runtime the image already has. Its base download uses the same `api.vintagestory.at` and `cdn.vintagestory.at` hosts as a vanilla install.

## 2. Impact Analysis

**Epic impact:** none invalidated. Epic 26 (login, backlog) is unaffected. Epic 32's world generation and reset are extended with one field. The install path gains a second build beside vanilla.

**Artifact conflicts:** none in the PRD.

**Technical impact:**

- New routes: `GET /worldgen-recommendations`. Changed: `POST /worlds` and `POST /worlds/{id}/reset` (`map_size_y`), `GET /world-options` (current height), `POST /server/install` (`build`), `GET /versions` (`?build=stratum`), `GET /server/status` (`build`, `build_version`). No new error code: `WORLD_OPTION_INVALID`, `CHECKSUM_MISMATCH` and `INSTALLATION_FAILED` are reused.
- New files: `templates/worldgen-recommendations.json` in the API package; optional `/data/vsmanager/worldgen-recommendations.json`; `vsmanager/server_build.json` and `.vsmanager-build` for a Stratum install.
- New outside host: `github.com` and `api.github.com` for Stratum releases, already used for mods from GitHub (Epic 28). No new dependency. No Docker or compose change expected (Story 33.0 confirms the runtime).
- Disk: a Stratum install holds the base game plus its cache, unless Story 33.0 finds `.vanilla-cache/` can be deleted.

**Docs:** the README gains world height, recommended settings and the operator file, and Stratum (Story 33.6).

## 3. Recommended Approach

**Direct adjustment:** a new epic, seven stories. 33.0 (research) first. Then two tracks that can run in parallel: 33.1 (API height), 33.2 (API recommendations), 33.3 (web height and recommendations); and 33.4 (API Stratum install and start), 33.5 (Stratum versions and updates), 33.6 (web build choice and README). Each PR to `main`.

**Effort:** 33.0 medium (Docker work on both questions), 33.1 small to medium, 33.2 medium, 33.3 medium, 33.4 large, 33.5 medium, 33.6 medium.

**Risks:**

- **Stratum changes how it starts or prepares.** The manager pins to its documented flags, checks the files after prepare, and fails the install, not the start, when they are wrong. A Stratum release that breaks this fails its install and leaves the running server alone.
- **Stratum changes console output the manager reads.** Story 33.0 lists the lines readiness and player tracking need; Story 33.4 tests them with Stratum running.
- **Saves may not move back from Stratum to vanilla.** Story 33.0 finds out; the install dialog warns before a switch if so.
- **A recommendation goes stale when a mod changes its advice.** Each entry records the mod version it was checked against and links its page, and operators can replace it.
- **GitHub rate limits.** One unauthenticated request per refresh, within 60 an hour; on failure the last list is kept.

## 4. Detailed Change Proposals

- `prd.md`: FR425 to FR434 under "Epic 33: World Height and Stratum".
- `epics.md`: the FR coverage rows, Epic 33 with Stories 33.0 to 33.6.
- `architecture/epic-33-world-height-and-stratum.md`: ADR-1 to ADR-5, indexed in `architecture/index.md`.
- `sprint-status.yaml`: `epic-33` and its seven stories, backlog, added with `just sprint`.

**Deferred:**

- A server build per world (with a game version per world, deferred since Epic 31).
- Stratum's own settings (`stratum*.json`) in the Game Config page; the file manager edits them.
- An arm64 image, though Stratum ships arm64.
- Reading recommendations from mod pages automatically.

## 5. Implementation Handoff

**Decided by the maintainer (2026-12-20):** the scope, `VSS-i9jx` and `VSS-qr73` in one epic; recommendations in the repo with operator overrides in the data volume (ADR-2 decision 2); conflicts shown with a warning (ADR-2 decision 5); the reset question researched first (ADR-1 decision 5).

**Planner decisions not reviewed yet:**

- Height is written to both `MapSizeY` keys, unless Story 33.0 finds the game reads only one (ADR-1 decision 2).
- The API refuses only heights the game cannot use; heights it warns about are accepted, and the web shows the warning (ADR-1 decision 3).
- An operator entry replaces a shipped entry for the same modid whole, not key by key (ADR-2 decision 2).
- Recommendations follow the world's installed mods, enabled or not; a blank world gets none (ADR-2 decisions 4 and 6).
- One server build for every world (ADR-3 decision 1).
- `current_version` keeps the base game version; the build is recorded beside it (ADR-3 decision 5).
- Stratum starts with `--stratum-skip-bootstrap`, so a start never downloads or rewrites the install (ADR-3 decision 6).
- With Stratum installed, a newer vanilla release is information, not an update (ADR-4 decision 3).
- The install dialog, not a setting, chooses the build (ADR-5 decision 4).

**Open for the maintainer:** the release this targets.

**Success criteria:** `just check` and the CI E2E set pass on each PR. On the dev stack, a world created with Terra Prety's recommendations applied starts with height 448. A Stratum install starts the primary world and answers `/stratum`. Switching back to vanilla starts the same world.

**Beads (proposed, not yet done):** an epic bead groups the stories, opened and closed with the epic (net 0). `VSS-i9jx` closes with Stories 33.1 to 33.3, `VSS-qr73` with Stories 33.4 to 33.6: a net decrease of 2. No other open bead shares these files (`bd list`, 2026-12-20; no open RETRO items). No new bead is needed.
