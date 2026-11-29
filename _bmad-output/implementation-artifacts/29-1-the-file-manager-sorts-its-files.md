# Story 29.1: The File Manager Sorts Its Files

Status: review

<!-- Implements FR383 to FR386, Epic 29 ADR-1 and ADR-2. Bead: VSS-ak3j (UI-106), closes with this story after merge. Branch story/29-1-the-file-manager-sorts-its-files from main; the PR targets main. API and web. -->

## Story

As an **administrator**,
I want **to sort the config files by name or by when they changed**,
so that **I find the file I want, or the one that just changed**.

## Acceptance Criteria

1. **Given** `GET /config/files` or `GET /config/directories`, **then** the response has `modified` (name to ISO 8601 UTC time) beside the unchanged list of names, and the names are listed case-insensitively *(FR383; ADR-1)*
2. **Given** the file manager, **then** a "Sort by" control offers Name and Last modified with an Ascending/Descending button; the default is Name, ascending, case-insensitive; folders stay above files, sorted by the same rule *(FR384; ADR-2)*
3. **Given** a sort is chosen, **when** the page is opened again in that browser, **then** the same sort applies *(FR385)*
4. **Given** a file row, **then** its modification time shows *(FR386)*
5. **(Quality gates.)** `just check` green; E2E for the sort in the CI set.

## Tasks / Subtasks

- [x] Task 1: API: `ConfigFilesService.modified_times` (own `lstat`, ISO 8601 UTC, an unreadable time left out); both listings sorted by `(casefold, name)`; the two routes add `modified`; tests (`test_config_file_times.py`, the route test, the order test updated)
- [x] Task 2: Web: `lib/file-sort.ts` (order, `localStorage` with try/catch), `FileSortControl`, file rows show their time (in the accessible name too), `FileManagerPanel` sorts; tests; `e2e/file-manager-sort.spec.ts` (CI)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-11-29, before the review): exit 0; API 4618 passed, web 4073 passed.
- `just test-e2e-ci e2e/file-manager-sort.spec.ts e2e/file-browser-navigation.spec.ts e2e/config-file-editor.spec.ts`: passed.

### Implementation decisions

- `modified` is a map beside the unchanged name lists, so the file browser, the editor, the history panel and the E2E helpers that read `files`/`directories` are untouched.
- Name order uses `Intl.Collator` with `numeric` and `sensitivity: 'base'`, then the raw name, so names equal but for case keep one order. Last modified ties fall back to name; an item without a time goes last in either direction.
- The direction button says what it means for the column in effect: "A to Z"/"Z to A", "Oldest first"/"Newest first".
- The file row shows the time in the viewer's locale with the relative time as its tooltip; folders show none (their time changes with their contents' names only, which reads oddly), but they sort by it.
- Two existing tests pinned the old order (the service's case-sensitive order and the panel's API order); both now expect the new one.

### Completion Notes List

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only worktree, 2026-11-29): **changes requested**. Findings and what was done:

- **M1** A modification time outside years 1 to 9999 raised in `datetime.fromtimestamp` and made the listing a 500. Fixed: such a time is left out, as an unreadable one; a test gives a file a year past 9999.
- **L1** `modified_times` trusted the names it was given. Fixed: only plain names in the directory that the role may list or read get a time; tests for traversal, sub-paths and an Admin-only folder named to a Monitor.
- **L2** The folders route computed the times outside its `try`. Fixed: inside, as for the files.
- **L3** A time that does not parse would make the row's relative time throw. Fixed: not shown; tested.
- **L4** The API orders names without a locale and the web with the viewer's, so letters outside ASCII can differ. Kept, by design (ADR-1 and ADR-2); said so on `_by_name`.
- Also found while testing 29.2: the Monitor E2E spec read file names from labels that now carry the time, and compared the API's order. Fixed in `test(story-29.1)`.

### File List

- `api/src/vintagestory_api/services/config_files.py`, `api/src/vintagestory_api/routers/config.py`
- `api/tests/test_config_file_times.py` (new), `api/tests/test_config_files.py`, `api/tests/test_routers_config.py`
- `web/src/lib/file-sort.ts` (new), `web/src/lib/file-sort.test.ts` (new)
- `web/src/components/FileSortControl.tsx` (new), `FileSortControl.test.tsx` (new), `FileList.tsx`
- `web/src/features/settings/FileManagerPanel.tsx`, `FileManagerPanel.test.tsx`
- `web/src/api/types.ts`
- `web/e2e/file-manager-sort.spec.ts` (new), `web/e2e/README.md`
