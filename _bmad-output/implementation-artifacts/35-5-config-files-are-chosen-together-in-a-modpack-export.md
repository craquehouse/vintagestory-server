# Story 35.5: Config Files Are Chosen Together in a Modpack Export

Status: in-progress

<!-- Implements Epic 35 ADR-7, FR453, VSS-64d0. Branch story/35-5-config-files-are-chosen-together-in-a-modpack-export, from plan/epic-35 at 74cdc734. Web only: no API change. -->

## Story

As an **administrator**,
I want **to choose all config files at once, or all but a few**,
so that **an export with many files is quick**.

## Acceptance Criteria

1. **Given** the listed config files, **then** "Select all" chooses every one and, when all are chosen, clears them; it shows the mixed state and the count when some are chosen (FR453; ADR-7 decision 1).
2. **Given** some files ticked, **when** "Invert selection" is used, **then** exactly the others are chosen (FR453; ADR-7 decision 2).
3. **Given** any of these actions, **then** the warning about passwords and keys has the right count, and the download holds exactly the ticked files.
4. **Given** skipped files or a cut-off list, **then** they are unaffected and never chosen (ADR-7 decision 4).
5. `just check` green, with tests for select all, clear and invert in `ExportModpackDialog.test.tsx`. Closes `VSS-64d0`.

## Tasks / Subtasks

- [x] Task 1: One shared group checkbox + tests (AC: 1)
  - [x] Move `GroupCheckbox`, which `CopyModsDialog.tsx` and `ModpackPreview.tsx` each define with the same code, to `web/src/features/mods/GroupCheckbox.tsx`; both import it. No behaviour change.
  - [x] Tests: checked, clear and mixed states as assistive technology reads them, an empty group is not checked, a click on a mixed one asks for all.
- [x] Task 2: "Select all" and "Invert selection" above the config files + tests (AC: 1, 2, 3, 4, 5)
  - [x] `ConfigFilesOption`: a row above the scrolling list with the group checkbox, labelled "Select all (3 of 41)", and an "Invert selection" button; both off while the preview loads or a download runs.
  - [x] The chosen keys that the preview lists are worked out in one place; the count, the header, the warning and the request all use that list.
  - [x] Select all, clear and invert replace the whole selection, so a key the preview no longer lists is not kept behind the user's back.
  - [x] Tests: select all, clear, mixed state and count, invert (some, none, all), keyboard, warning count and request keys after each, skipped and cut-off lists, a preview whose files change while a selection exists, disabled while loading.
- [x] Task 3: The export E2E chooses files together (AC: 2, 3, 4)
  - [x] `modpack-export.spec.ts`: the test world gets three config files and one that cannot be included; tick one, invert, and the downloaded file holds exactly the other two. `web/e2e/README.md` says so.
- [ ] Task 4: Check in a real browser and validate (AC: 1, 2, 3, 4, 5)
  - [ ] Playwright on the dev server: narrow width and desktop, light and dark theme, a long list, keyboard only, the mixed state in the accessibility tree.
  - [ ] `just check`; the export specs with `just test-e2e-ci` under the epic's lock.

## Dev Notes

### What exists

- `web/src/features/mods/ExportModpackDialog.tsx`: `ConfigFilesOption` draws one native checkbox per file; `ExportModpackContent` holds `chosenConfigs` (a `Set` of keys) and `requestOf`, which sends only chosen keys the shown preview lists. The set outlives a change of variant, which reads the preview again: a chosen key can leave the list and come back.
- `useModpackExportPreview` never refetches on focus or reconnect. The list changes only when the variant changes. While a cached answer is read again, `isExtrasDisabled` turns the extras off.
- `GroupCheckbox` sets the DOM property `indeterminate` in an effect. A native checkbox with it is exposed as "mixed"; no `aria-checked` is needed. A click on a mixed checkbox reports checked.

### Rules for this story

- The dialog can hand out passwords: ticks, header count, warning count and request keys always agree. Derive them; keep no second copy of a count.
- A tick keeps one meaning: included. No exclude mode (ADR-7 decision 3).
- `configFilesSkipped` entries have a `path` and a reason, not a key; no action touches them. A cut-off list (`configFilesTruncated`) counts only the listed files; the note under the list already says it is cut off.
- The request does not change (ADR-7 decision 4), and neither does the API.
- File checkboxes keep `aria-label={file.key}`, which the unit tests and the E2E find them by.

### Checked while writing this story

`GET /mods/modpack` takes each file as a `configs=` parameter, and the preview lists up to 2000 files, so "Select all" can make a long URL. Measured against the dev API with 1999 files with keys of about 31 characters: 1500 files (62 KB) exported all 1500; 1700 files (71 KB) were refused with 400 "Invalid HTTP request received."; nothing was dropped silently. A reverse proxy can have a lower limit (nginx's default is 8 KB, about 200 such files). The limit is older than this story, which only makes it easier to reach. It is reported to the coordinator, not changed here.

### Testing Requirements

- Tests in the same commit as the code; `user-event` for clicks and keys; `toBePartiallyChecked` for the mixed state.
- Run touched test files once with `env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web <file>` to see `act(...)` warnings.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.5]
- [Source: _bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md#ADR-7]
- [Source: _bmad-output/implementation-artifacts/34-5-the-web-exports-a-modpack.md]
- [Source: project-context.md]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6).

### Debug Log References

### Completion Notes List

### File List

- `_bmad-output/implementation-artifacts/35-5-config-files-are-chosen-together-in-a-modpack-export.md` (new: this story)
- `web/src/features/mods/GroupCheckbox.tsx`, `web/src/features/mods/GroupCheckbox.test.tsx` (new)
- `web/src/features/mods/CopyModsDialog.tsx`, `web/src/features/mods/ModpackPreview.tsx` (modified: import the shared `GroupCheckbox`)
- `web/src/features/mods/ExportModpackDialog.tsx`, `web/src/features/mods/ExportModpackDialog.test.tsx` (modified: "Select all", "Invert selection", one list of chosen keys)
- `web/e2e/modpack-export.spec.ts`, `web/e2e/README.md` (modified: three config files and one that cannot be included; all but one chosen by inverting)
