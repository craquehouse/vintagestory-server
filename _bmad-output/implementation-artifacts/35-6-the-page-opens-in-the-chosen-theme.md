# Story 35.6: The Page Opens in the Chosen Theme

Status: done

<!-- Implements Epic 35 ADR-8. FR454. Closes VSS-08c5 (the coordinator closes it). Branch story/35-6-the-page-opens-in-the-chosen-theme, from 74cdc734 (plan/epic-35). -->

## Story

As an **administrator who uses the dark theme**,
I want **the page to open dark**,
so that **it does not flash white**.

## Acceptance Criteria

1. **Given** the current build with the dark theme, **then** the flash is confirmed in a browser and recorded before anything changes; without one, `VSS-08c5` is closed with that evidence and the rest is dropped (ADR-8 decision 1).
2. **Given** a dark, light or system preference, **then** `<html>` has the right class before the first paint, also when the system's setting is the opposite (FR454; ADR-8 decision 2).
3. **Given** no cookie, a broken one, or a `next-themes` copy that disagrees, **then** the script and the app choose the same theme (ADR-8 decision 4).
4. **Given** the enforced Content-Security-Policy, **then** it is unchanged and nothing violates it (ADR-8 decision 3).
5. `just check` green; E2E for the class before the app's script runs in the CI set. Closes `VSS-08c5`.

## Tasks / Subtasks

- [x] Task 1: Confirm the flash in a browser, before changing anything (AC 1)
  - [x] Build the production image from the unchanged code, serve it from a throwaway container, and record what is painted before React mounts
- [x] Task 2: A damaged preferences cookie gives the defaults instead of stopping the app + tests (AC 3)
  - [x] `loadPreferences` reads the cookie inside its `try`, so a value that cannot be decoded is treated like broken JSON
- [x] Task 3: `/theme.js` sets the theme before the first paint + tests (AC 2, 3)
  - [x] `web/public/theme.js`, a classic script in `<head>` before the styles
  - [x] One contract test runs the real file and the real providers over the same cookies and `localStorage` copies, and records every class change while the app mounts
- [x] Task 4: The API serves `/theme.js` so that an upgrade never runs an old copy + tests (AC 2, 4)
- [x] Task 5: E2E in the CI set: the class before the app's script, no change while mounting, no policy violation (AC 2, 3, 4, 5)
- [x] Task 6: Measure again, check the dev server, `just check` and the full `just test-e2e-ci`; story to review (AC 1 to 5)
  - [x] The same measurement on the new image, and the dev server
  - [x] The full `just test-e2e-ci`; `just semgrep`
  - [x] `just check` green, after the shared commit 18bf375f gave the image the bun version .mise.toml pins (see Review)

## Dev Notes

### Evidence: the flash exists (Task 1, 2026-12-22, about 10:44 PM ET)

Image built from `74cdc734`, run as `vss-35-6-before`, opened in Playwright's Chromium with `vs_ui_prefs` = `{"theme":"dark"}` and a light system setting. The corner pixel of each screencast frame, the class changes on `<html>` and the browser's paint entries were recorded; times are milliseconds after navigation.

| Run | First paint | Light frame (`#eff1f5`) from | `dark` class added | First dark frame (`#181825`) |
|---|---|---|---|---|
| No throttling | 60 | 68 | 125 | 151 |
| CPU 6x slower | 60 | 68 | 351 | 418 |
| 150 ms latency, 200 kB/s | 552 | 562 | 1280 | 1312 |
| The same, CPU 4x slower | 572 | 582 | 1430 | 1482 |

With the app's script held back, the page is painted with `class=""`, no `color-scheme`, a body background of `rgb(239, 241, 245)` and an empty `#root`. The screenshots show a full, empty light page. So a dark-theme user sees a light page for about 0.1 s on a fast connection and about 0.8 s on a slow one.

### What the code does today

- `next-themes` 0.4.6 starts from its own `localStorage` copy (key `theme`), and applies it in an effect. `PreferencesProvider` then calls `setTheme` with the cookie's theme. When the two differ, the wrong class is applied first and corrected in a later render.
- The inline script `next-themes` renders never runs: React does not run scripts it creates on the client, and the policy would block it.
- `NoApiKeyScreen` has a `ThemeProvider` but no `PreferencesProvider`, so there the `localStorage` copy alone decides.
- `getCookie` calls `decodeURIComponent`, which throws on a stray `%`. `loadPreferences` called it outside its `try`, so such a cookie stopped the whole app.
- The API serves files at the root of the build with an `ETag` and `Last-Modified` but no `Cache-Control`, so a browser may keep one for a time it guesses.

### Decisions

1. **The script also corrects the `next-themes` copy.** ADR-8 has it set the class and `color-scheme`. Setting only those is not enough for AC 3: `next-themes` would apply its own, different copy while mounting. The script writes the chosen preference (`dark`, `light` or `system`) to `localStorage['theme']` when it differs, so the app starts from the same value. It is what `PreferencesProvider` writes a moment later anyway. ADR-8 decision 2 is amended to say so.
2. **`/theme.js` is served with `Cache-Control: no-cache`.** Its name has no content hash, and it must agree with the app it is served with.
3. **The script is plain JavaScript in `public/`,** not built. Its reading of the cookie repeats `getCookie` and `loadPreferences`; the contract test holds them together.

### Testing

- Tests sit in each task. The contract test uses the real script file, the real `next-themes` and the real cookie functions.
- E2E runs hold `/private/tmp/vss-epic35-e2e.lock`, because other workers use the same container names.

### References

- `_bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md`, ADR-8 and "The other two pages"
- `_bmad-output/planning-artifacts/epics.md`, "Story 35.6"; `prd.md` FR454; `bd show VSS-08c5`
- `project-context.md`; `web/e2e/README.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

- Task 1: the flash was seen; the evidence is in Dev Notes.
- Task 2: found while reading for AC 3. A cookie with a stray `%` threw `URIError` in `loadPreferences` and stopped the app; the test failed with that error first.
- Task 3: the contract test covers 19 cookies, 5 `next-themes` copies and both system settings (190 cases), plus blocked storage, unreadable cookies, a failing `matchMedia`, the page without an API key and a later change of theme. Without the line that corrects the copy, 87 tests fail.
- Task 4: `/theme.js` had no `Cache-Control`; it now has `no-cache`. The policy string is unchanged.
- Task 5: 9 untagged tests. All pass on the new image; all fail on the image from `74cdc734`. The other theme's copy is seeded with Playwright's `storageState`, because `test-e2e-ci.sh` allows no `localStorage.setItem` in the E2E tests.
- Task 6, the measurement of Task 1 on the new image: the class is set at 26, 46, 379 and 371 ms, before the first paint at 48, 64, 580 and 572 ms, and every frame of the page is dark. The only white frame is the browser's blank tab before the page paints; it is in the "before" runs too. In the dev server the only class `<html>` gets is `dark`.
- Task 6, results on 2026-12-22: `just test-e2e-ci` passed (449 untagged, 9 `@worlds`, 4 API, 28 `@moddb`); `just semgrep` 0 findings; `just check`: API 6907 passed, web 5587 passed, lint and type checks clean, script tests all passed but one.
- `just check` first failed on one inherited check: `test-docker-context.sh`, because PR #315 raised bun in `.mise.toml` and not in the Dockerfile. The shared commit `18bf375f` fixes it.
- Known limit: if `localStorage` can be read but not written, a differing `next-themes` copy still shows for a moment while the app mounts.

### File List

- `_bmad-output/implementation-artifacts/35-6-the-page-opens-in-the-chosen-theme.md` (new)
- `_bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md` (ADR-8 decisions 2 and 3)
- `Dockerfile` (shared commit `18bf375f`: bun 1.5.0)
- `api/src/vintagestory_api/main.py`
- `api/tests/test_frontend_routes.py`
- `web/e2e/README.md` (test counts)
- `web/e2e/theme-before-first-paint.spec.ts` (new)
- `web/index.html`
- `web/public/theme.js` (new)
- `web/src/contexts/PreferencesContext.tsx`
- `web/src/contexts/PreferencesContext.test.tsx`
- `web/src/index-html.test.ts`
- `web/src/theme-script.test.tsx` (new)

### Change Log

- 2026-12-22: story created; the flash confirmed.
- 2026-12-22: Tasks 2 to 5 implemented; story to review with one inherited `just check` failure open.
- 2026-12-22: reviewed; story done.

### Review

Independent review (Gemini Helium, medium, 2026-12-22) of `74cdc734..096402ad`: PASS, no critical, high or medium finding.

- Low, fixed: the E2E test left `page.goto` unawaited and could keep the scripts held after a failure. It now awaits both together and always releases. The spec passes again (9 of 9).
- Low, fixed: this file still described the bun failure.
- Not taken: `/theme.js` answers a conditional request with 200, not 304. The file is 1.6 KB.

`just check` at `096402ad`, its five parts run side by side about 10:57 PM ET: lint, typecheck, `test-api` (6907) and `test-scripts` passed; `test-web` had 2 failures in `BanDialog.test.tsx`, where the page was still loading, with the machine overloaded. `test-web` alone at 11:00 PM ET: 5587 of 5587 passed. `lint-web` and `typecheck-web` passed again after the E2E fix.
