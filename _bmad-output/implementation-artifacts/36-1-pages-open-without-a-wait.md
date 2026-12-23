# Story 36.1: Pages Open Without a Wait

Status: review

<!-- Implements Epic 36 ADR-1. FR456. No bead. Branch story/36-1-pages-open-without-a-wait, from main at 46e492d3; the epic's planning documents are its first commit. -->

## Story

As an **administrator**,
I want **a page to show as soon as it has loaded**,
so that **opening one does not feel slow**.

## Acceptance Criteria

1. **Given** any page's address, **when** it is opened and its code arrives within 300 ms, **then** the page shows without "Loading..." first; the time before and after is recorded in the story (FR456; ADR-1 decisions 1 and 2).
2. **Given** a redirect (`/game-server`, `/mods/...`), **then** the page it leads to opens the same way (ADR-1 decision 3).
3. **Given** a page whose code takes longer, **then** the layout and "Loading..." show in the meantime, as today (ADR-1 decision 4).
4. **Given** a page whose code cannot be loaded, **then** the page reloads once and then shows the error page, as today.
5. **Given** the first download, **then** it holds no other page's code.
6. `just check` green; E2E for AC 1 to 4 in the CI set.

## Tasks / Subtasks

- [x] Task 1: The page's chunk loads before the first render + tests (AC 1, 2, 5)
  - [x] `lib/lazy-page.tsx`: pages that render at once when their chunk is loaded
  - [x] `App.tsx`: one route list for the app and for `preloadPage`
  - [x] `main.tsx`: render once the chunk is there, or after 300 ms
- [x] Task 2: E2E tests for a fast, a slow and a failing page (AC 1 to 4)
- [x] Task 3: Validate and measure (AC 1, 6)

## Dev Notes

### Evidence (2026-12-23)

Production images of `main` and of this branch, throwaway containers, headless Chromium on a 14-core Mac.

| Measured | main | this story |
|---|---|---|
| Version page's heading visible, median of 8 opens | about 830 ms | about 36 ms |
| UI preferences visible on `/config`, median of 8 | about 825 ms | about 40 ms |
| First content other than "Loading...", 8 pages, 6 opens each, medians | 360 to 390 ms | 78 to 111 ms |
| 52 layout tests, 1 worker | 49 s | 17 s |
| Untagged E2E tests, 4 workers | 124 s (468 tests) | 80 s (482 tests) |

### Decisions

- **`React.lazy` alone is not enough.** It suspends on its first render even with its chunk loaded, so `pageChunk` renders the component itself.
- **No top-level `await` in `main.tsx`.** The first version had one. "Loading..." was gone, but every page took about 370 ms: the page chunks import from the entry's chunk, so each waited for the other until the 300 ms limit. The E2E tests open each page with that limit disabled, so this cannot come back unseen.
- **Moving between pages is unchanged.**

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

- Task 1: 5 unit tests for `pageChunk`, 15 addresses for `preloadPage`.
- Task 2: 14 untagged tests. On the image from `main` the 12 that open a page fail; the slow and the failing page pass there too, since that behaviour is unchanged.
- Task 3, 2026-12-23: the parts of `just check` passed side by side: lint, typecheck, `test-api` (6919), `test-web` (5920), `test-scripts`. The CI E2E set passed on an image of this code with no retries: 482 untagged (4 workers), 9 `@worlds`, 4 API, 28 `@moddb`. It ran from a copy of `scripts/e2e-ci.sh` that starts the two passes at the same time. The built `index.html` names only the entry, the libraries and the runtime, no page's chunk (AC 5).

### File List

- `_bmad-output/implementation-artifacts/36-1-pages-open-without-a-wait.md` (new)
- `web/e2e/README.md` (test counts)
- `web/e2e/page-opens-without-a-wait.spec.ts` (new)
- `web/src/App.tsx`
- `web/src/App.test.tsx`
- `web/src/lib/lazy-page.tsx` (new)
- `web/src/lib/lazy-page.test.tsx` (new)
- `web/src/main.tsx`

### Change Log

- 2026-12-23: story created; Tasks 1 and 2 implemented.
- 2026-12-23: validated; story to review.
