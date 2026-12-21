# Sprint Change Proposal: RiftLauncher Modpacks (Epic 34)

**Date:** 2026-12-20
**Trigger:** the maintainer, in conversation
**Scope:** a new epic, six stories

## 1. Issue Summary

**Trigger:** the maintainer asked for export and import of RiftLauncher-compatible mod lists (`VSS-xw1f`). RiftLauncher is a Vintage Story launcher from StratumServer, the same people as Stratum (Epic 33). Its "modpack" is a JSON manifest of mod IDs and versions that players import to install a mod set in one step.

**Decided by the maintainer (2026-12-20):**

1. Export: the Admin chooses all enabled mods (default) or server-side only.
2. Export extras: this server as a bookmark, and chosen mod config files, each opt-in.
3. Import: preview, then choose. Additions, version changes and enabling start chosen; removals start unchosen.
4. Import into the active world and into a new world.

**Evidence:** `architecture/epic-34-riftlauncher-modpacks.md`, with facts checked at `5676a80e` and in RiftLauncher `0938cdb7`. Four facts shape the design:

- The format is small and documented by its reader. Matching RiftLauncher's checks exactly, in both directions, makes compatibility a property the tests can hold.
- RiftLauncher's import is additive and fetches every mod from the mod database. So an export must leave out uploaded and linked mods, which an importer could not fetch.
- Epic 32's compare and copy-from already do preview, fingerprint, choose and apply for two worlds. An import is the same flow, with the mod database as the source.
- A pack's settings are files written into `ModConfig`. That is the one part of the feature that writes paths taken from a file, so it gets its own checks and backups.

## 2. Impact Analysis

**Epic impact:** none invalidated. Epic 32's copy-from logic is reused. World creation gains a fourth kind.

**Artifact conflicts:** none in the PRD.

**Technical impact:**

- New routes: `GET /mods/modpack`, `GET /mods/modpack/preview-export`, `POST /mods/modpack/preview`, `POST /mods/modpack/import`. Changed: `POST /worlds` (`start_from: "modpack"`), and API settings (`public_host`).
- New codes: `MODPACK_INVALID`, `MODPACK_TOO_LARGE`, `MODPACK_SETTING_MISMATCH`, `MODPACK_SETTING_PATH`. Reused: `MODS_CHANGED`, `MODS_BUSY` and the world busy codes.
- No new dependency, no Docker or compose change.
- Disk: each settings import keeps the files it overwrote under `ModConfig/.modpack-backup-<timestamp>/`.

**Docs:** the README gains RiftLauncher modpacks (Story 34.6).

## 3. Recommended Approach

**Direct adjustment:** a new epic, six stories, with no preparation story. The format is known from RiftLauncher's source, and Story 34.2 pins the commit it checked.

**Order:** 34.1 (export) and 34.2 (read and preview) in parallel; 34.3 (import into the active world) after 34.2; 34.4 (new world) after 34.3; 34.5 (web export) after 34.1; 34.6 (web import) after 34.3 and 34.4. Each PR to `main`.

**Effort:** 34.1 medium, 34.2 medium (it carries `VSS-g4uy`), 34.3 medium to large, 34.4 medium, 34.5 medium, 34.6 large (it carries `VSS-cm1p`).

**Risks:**

- **RiftLauncher changes its format.** It adds fields as optional and has kept old packs readable since #379. The model ignores unknown fields, and the fixtures name the RiftLauncher commit, so a change shows up as a failing fixture once they are refreshed.
- **A pack writes files.** Settings keys are checked against RiftLauncher's rules and then confined to `ModConfig` with no symlinked folders, as `copy_mod_config` does. Each file is checked against its sha256 before writing, and overwritten files are backed up. Settings start unchosen.
- **An export leaks a secret.** The bookmark and configs are off by default, and the dialog warns that configs can hold passwords or keys.
- **Many mod database lookups.** One per added or changed entry, cached for 5 minutes (`VSS-g4uy`).

## 4. Detailed Change Proposals

- `prd.md`: FR435 to FR444 under "Epic 34: RiftLauncher Modpacks".
- `epics.md`: the FR coverage rows, Epic 34 with Stories 34.1 to 34.6.
- `architecture/epic-34-riftlauncher-modpacks.md`: ADR-1 to ADR-5, indexed in `architecture/index.md`.
- `sprint-status.yaml`: `epic-34` and its six stories, backlog, added with `just sprint`.

**Deferred:** importing bookmarks; resolving dependencies; exporting mods that are not from the mod database; other launchers' formats and `.zip` modpacks.

## 5. Implementation Handoff

**Decided by the maintainer (2026-12-20):** items 1 to 4 above.

**Planner decisions not reviewed yet:**

- Export is open to Monitor keys, which can already read the mod list and `ModConfig` (ADR-2 decision 1).
- Mods not from the mod database are left out of exports and named (ADR-2 decision 3).
- The bookmark needs a new `public_host` setting, and is refused while it is empty (ADR-2 decision 4).
- An export with a config file that can't be included is refused, not trimmed (ADR-2 decision 4).
- Preview and import are stateless: the client sends the pack each time (ADR-3 decision 1).
- An unpublished version is offered its newest compatible release as a substitute, chosen per mod (ADR-3 decision 2).
- Settings start unchosen, and an overwritten config is backed up inside `ModConfig` (ADR-3 decisions 3 and 6).
- A pack for another game version is imported with a warning, not refused (ADR-3 decision 8).
- A new world from a modpack fails whole if a download fails (ADR-4 decision 3).

**Open for the maintainer:** the release this targets.

**Success criteria:**
- `just check` and the CI E2E set pass on each PR.
- On the dev stack, a pack the manager exports imports in RiftLauncher. This is a manual check by the maintainer; the stories check it against RiftLauncher's rules.
- A pack RiftLauncher exported imports into a world and into a new world, and the game starts with its mods.

**Beads (proposed, not yet done):**
- An epic bead groups the stories, opened and closed with the epic (net 0).
- `VSS-xw1f` closes with Stories 34.1 to 34.6.
- `VSS-g4uy` closes with Story 34.2, and `VSS-cm1p` with Story 34.6, folded in because they share files.
- A net decrease of 3.
