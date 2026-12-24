# E2E tests

Playwright tests against a running Docker stack (the API serving the built web UI).

## Two ways to run them

- `just test-e2e-ci` runs the set CI runs on every pull request, in two passes, and removes
  everything it started afterwards, also after a failure. It never touches the dev stack,
  `./data` or `dev/`, and starts no game server.
  - First pass: the tests with no tag (336, of which 91 run in the `chromium-wide-font`
    project: the width specs once more and the font check, below), then the `@worlds` tests (10) in a Playwright
    run of their own with one worker (its report goes to `playwright-report-worlds/` and
    `test-results-worlds/`), then the API's E2E tests, against a throwaway
    container (`vintagestory-manager-e2e` on `127.0.0.1:18080`) from the image, seeded with
    `fixtures/serverconfig.json`, the empty directories `Logs/Archive` and `ModConfig`, a log file, placeholder keys and
    no game server. It exports `E2E_CONTAINER` for the specs that change it (below).
  - Second pass: the `@moddb` tests that are not `@moddb-live` or `@install` (28), on
    recorded mod database answers (below). It starts a replay container
    (`vintagestory-moddb-replay-e2e`) and a second API container
    (`vintagestory-manager-e2e-moddb` on `127.0.0.1:18081`, seeded like the first) with
    `VS_DEBUG=true` and `VS_MOD_DB_URL` pointed at the replay, on a Docker network of their
    own (`vintagestory-e2e`). Its report goes to `playwright-report-moddb/` and
    `test-results-moddb/`, so a failed first pass keeps its own.

  Neither API container can reach the mod database, its image host
  (`moddbcdn.vintagestory.at`), the vendor's version API or GitHub (`api.github.com`, for the
  Stratum releases and release mods, and `github.com`): they resolve to loopback, so a
  call to one fails at once, and the script fails the run if the second container logs a
  mod database request that did not go to the replay. Pass Playwright arguments through,
  for example `just test-e2e-ci e2e/settings-as-saved.spec.ts`; they go to every
  Playwright run, and a run that then finds no test passes.

  `E2E_PART=layout just test-e2e-ci` and `E2E_PART=rest just test-e2e-ci` run one part of
  it, as CI does ([below](#two-jobs-in-ci)). Arguments narrow the part down.
- `just test-e2e-web` runs every spec, tagged or not, against the dev stack on port 9080 (DOCKER_PORT)
  (`./data`, usually with a game server installed). It starts and stops the stack itself.
  Every `@moddb` test runs against the live mod database here, with no recordings and no
  `VS_MOD_DB_URL`. No workflow runs the tests against the live service on a schedule.

Run `just install-e2e-browsers` once first. On Linux it also installs the system packages
Chromium needs. CI uses `just install-e2e-browsers-ci`, which leaves them out: GitHub's image
has the libraries, and a slow package mirror would hold up the job. It lacks some fonts,
mostly for Asian scripts, so no test may depend on those.

## Two jobs in CI

CI runs `just test-e2e-ci` in two jobs side by side, one for each part (Story 37.5, Epic 37
ADR-5):

| `E2E_PART` | Runs | Tests |
|---|---|---|
| `layout` | the untagged tests of `layout-widths.spec.ts`, in both projects, and the second pass | 164 + 28 |
| `rest` | every other untagged test, the `@worlds` tests and the API's E2E tests | 172 + 10, and the API's |

`rest` is what `layout` leaves out (`E2E_SPECS` in `playwright.config.ts`), so a new spec runs
without being named anywhere. `web/playwright.config.test.ts` checks that every test is in
exactly one part. Tests added to `layout-widths.spec.ts` make the first job longer, any
others the second.

A part that fails does not stop the other. Each uploads its report as
`playwright-report-layout` or `playwright-report-rest`. The required check "E2E tests" is a
third, small job: it passes when both parts passed or the change does not need E2E, and fails
otherwise (`scripts/e2e-result.sh`). On one machine only one run fits at a time, since the
container names and ports are fixed.

## Tags

A test with no tag needs only the stack the first pass starts. A `@moddb` test also needs
mod database answers and runs in the second pass on recorded ones. A `@worlds` test runs in
the first pass too, but alone, after the untagged tests. CI leaves out every test that
carries `@moddb-live`, `@install` or `@game-server`:

| Tag | The test needs | Example |
|---|---|---|
| `@moddb` | mod database answers, recorded or live (runs in CI on recordings) | `mod-browse-name-sort.spec.ts` |
| `@moddb-live` | the live mod database: the test compares with live data (local only) | the live test of `browse-game-version.spec.ts` |
| `@game-server` | a game server that is installed or has run: files it wrote, a running process | `entity-spawning.spec.ts` |
| `@install` | to install or remove a real mod (always with `@moddb`; local only) | the real-API block of `mod-install-release.spec.ts` |
| `@worlds` | to change the active world, or to have it to itself, so it runs alone, after the untagged tests, in the first container (runs in CI) | `worlds.spec.ts`, `modpack-export.spec.ts`, `modpack-import.spec.ts`, the Rescan test of `mods-rescan-and-unused-files.spec.ts` |

`@moddb-live` replaces `@moddb` on a test; the first pass's pattern `@moddb` leaves it out as
well. Of the 381 tests, CI runs 374: 336 untagged, 10 `@worlds` and 28 `@moddb`. The seven that stay
local-only are the live test of `browse-game-version.spec.ts` (`@moddb-live`: on recorded
answers and a stack with no game server its game version is null, so it would check
nothing), the three `@install` tests in `installed-status.spec.ts` and
`mod-install-release.spec.ts` (they install a real mod), and the `@game-server` tests in
`entity-spawning.spec.ts` (Story 25.3: Entity Spawning comes from a game server's reply)
and the two in `players-whitelist-game.spec.ts` (Stories 27.6 and 27.7: whitelisting, banning
and undoing it need a running game and a real player name in `E2E_PLAYER_NAME`).

Story 25.3's `entity-spawning.spec.ts` was the first `@game-server` test. It is the right tag for a test that needs a
running game server process, or files only a game server writes that the CI script cannot
seed (for example a world save or a server log with content). A test that only needs a
directory or a small file gets it seeded in `scripts/e2e-ci.sh` instead.

To tag, use Playwright's `tag` option on a `test.describe` or a single test, with a one-line
reason in a comment next to it:

```ts
// @moddb: checks the order of the browse list
test.describe('Mod browser Name (A-Z) sort', { tag: '@moddb' }, () => { ... });
```

Do not put a tag in a title and do not use `test.skip` instead. A test that fails on the CI
stack gets a tag only when it needs what the tag names. When it needs one answer that the
stack cannot give (for example the mod database's game version list), stub that answer
with `page.route` and say why. Anything else is a bug in the test or in the product.

## Where `test` comes from

Import `test` and `expect` from `./test` (the width specs from `./wide-font`), not from
Playwright. It drops the `page.route` stubs still at work when a test ends, such as the one
for the server's status, which the page asks for again and again. With Playwright's own
`test`, a stub that is reading the API's answer just then fails a test that passed.
`scripts/tests/test-e2e-ci.sh` checks the imports.

## Tests that run at the same time

Untagged tests share one container and run side by side, and so do the `@moddb` tests in
theirs. A test must therefore pass whatever the others do meanwhile (Story 36.2):

- Give what it writes a name of its own, and remove only that.
- Do not compare two readings of something another test can change (worlds, installed mods,
  directories). Stub the answer with `page.route`, or look only for your own entry.
- Hold a stubbed answer with a promise the test releases, not with a delay it must beat.
- A test that changes what every page reads, such as the active world, or that another test's
  change would break and nothing above helps, is `@worlds`.
- Find a sidebar link in the navigation named "Main navigation", by its exact name: pages
  link to each other too, once their data has loaded.

## Recorded mod database answers

`fixtures/moddb/` holds one file per recorded request and `manifest.json`, which gives for
each request its file, its recording date, how it was trimmed and the specs that need it.
The answers are real ones from the mod database's public API, unauthenticated, trimmed
and otherwise unchanged: image and link URLs stay as the mod database returned them, and
nothing about any instance is in them.

- Trimming: the full listing (`/api/mods`, several thousand mods) keeps the mods named in
  `listing.keep_slugs` and every mod whose name, summary, author or a tag contains one of
  `listing.keep_terms` (the fields the API's search reads), so a search for one of those
  terms finds the same mods it found live on the recording day. The listing for one game
  version keeps only the mods in the recorded listing. A mod lookup is kept whole.
- The replay (`scripts/moddb-replay.py`) answers a request from the manifest only: the
  path plus the query with its parameters sorted. A request it has no recording for gets
  404 with a plain-text body that names it, which the API turns into a 502, and a
  `no_recording GET <path>` line in the replay's log; a failed run prints those lines at
  the end. A test that opens a card picked from the grid needs that card's lookup: add the
  request the log names to the manifest and record only it.
  To run it by hand, pass `--host 127.0.0.1` so it listens on loopback only:
  `python3 scripts/moddb-replay.py --dir web/e2e/fixtures/moddb --host 127.0.0.1`
  (its default, `0.0.0.0`, is for the private Docker network of the second pass).
- `just record-moddb` fetches every request of the manifest from the live mod database
  (it needs the network), writes the files with the same trimming and their new dates, and
  prints per request the fields (key paths, list positions collapsed) that appeared (`+`)
  or disappeared (`-`) since the last recording. `just record-moddb --only <request>`
  (repeatable) records only those requests and leaves the others and their dates as they
  are; use it for a new lookup, so the listing and with it the cards do not move.
- Refresh the recordings when a live run (`just test-e2e-web`) fails on data, and before a
  release that changes how the manager handles mod database answers. A refresh is a
  normal pull request; read the field report in it.
- One answer is made, not recorded (Story 34.6): `download-carryon-1.14.3.zip`, the download
  of Carry On's release 113014, is a small zip whose `modinfo.json` names carryon 1.14.3, so a
  test can install a pack's mod without the repository holding a real mod. Its manifest entry
  has the trim `made`; the recorder skips it, and `--only` refuses it.

## Tests that change the throwaway stack

`file-browser-new-directory.spec.ts` creates a uniquely named empty directory under `Logs`
with `docker exec`. It runs only when `E2E_CONTAINER` is `vintagestory-manager-e2e`, and
skips with a message on any other stack, so it never changes a developer's data.
`scripts/tests/test-e2e-ci.sh` checks that the script exports that name and that the spec
names the same container, so CI cannot skip it.

`worlds.spec.ts` (Story 31.4, `@worlds`) creates worlds, switches the active world and
deletes the worlds again; its reset test (Story 32.5) puts a save file into a new world's
folder with `docker exec` and resets that world; its recommendation test (Story 33.3) puts a
small `terraprety` mod archive into a new world's `Mods` folder with `docker exec` and applies
Terra Prety's recommended height in the New world dialog; after each test it makes the primary active and deletes every
world named `E2E world …` through the API, also after a failure. A switch changes what every
other spec reads, and `just test-e2e-ci` runs the untagged tests in parallel, so these run
in their own Playwright run with one worker, after the untagged tests. Like the
new-directory spec, they run only when `E2E_CONTAINER` is `vintagestory-manager-e2e`, and
`scripts/tests/test-e2e-ci.sh` checks that the spec names that container.

`copy-mod-list.spec.ts` (Story 32.6) creates blank worlds named `E2E copy …` through the API,
writes a small mod archive into one's `Mods/` folder with `docker exec`, and copies that mod
onto the active world from the Installed tab. It never switches the active world, so it is
untagged and runs with the others; since they install into the active world in parallel, it
copies only its own mod and chooses again if another spec's change answers `MODS_CHANGED`.
Afterwards, also after a failure, it removes its mod and deletes its worlds. Like the
new-directory spec, it runs only when `E2E_CONTAINER` is `vintagestory-manager-e2e`.

`modpack-export.spec.ts` (Story 34.5, `@worlds`) creates a blank world named `E2E export …`,
fills it with `docker exec` (two mod archives with their `mods.json` entries as mod database
mods, one archive added by hand, `ModConfig` files), records a game version in
`/data/vsmanager/current_version` (the container has no game server, and an export needs a
game version), switches to the world and exports from the Installed tab, once with all
config files but one, chosen by inverting the selection (Story 35.5); it also sets the
public address. Each download is parsed and checked against the modpack rules (Epic 34
ADR-1). A switch, a game version and the public address are read by every other spec, so
it runs in the `@worlds` run. After each test, also after a failure, it makes the primary
active, deletes its worlds and puts the game version file and the public address back as
they were. It runs only when `E2E_CONTAINER` is `vintagestory-manager-e2e`, and
`scripts/tests/test-e2e-ci.sh` checks that the spec names that container and is `@worlds`.

`modpack-import.spec.ts` (Story 34.6, `@worlds`) creates a blank world named `E2E import …`,
fills it with `docker exec` (three mod archives with their `mods.json` entries as mod database
mods, a `ModConfig` file), switches to it, disables one mod through the API and imports a pack
from the Installed tab: it enables, deletes and writes what it ticked, and reads the files
and the backup folder back with `docker exec`. The pack's mod the world does not have needs
the mod database, which this container cannot reach, so it is shown as one that can't be
chosen. A Monitor key previews a pack and is told why a bad one is refused. After each test,
also after a failure, it makes the primary active and deletes its worlds. It runs only when
`E2E_CONTAINER` is `vintagestory-manager-e2e`, and `scripts/tests/test-e2e-ci.sh` checks that
the spec names that container and is `@worlds`.

`modpack-new-world.spec.ts` (Story 34.6, `@moddb`) creates a world from a pack listing Carry On
1.14.3 in the New world dialog and checks, by comparing the active world with it, that the mod
and the pack's `ModConfig` file are there. In the replay run the download of that release is
answered by `download-carryon-1.14.3.zip`, a small archive made for the test (its
`modinfo.json` names carryon 1.14.3), not a recording: its manifest entry has the trim `made`
and `content_type` `application/zip`, and `just record-moddb` never fetches or rewrites it. It
never switches the active world, so it runs with the other `@moddb` tests; it creates a world,
so it runs only in the replay run (`E2E_MODDB_REPLAY=1`) and deletes its world afterwards.

`console-reconnect.spec.ts` (Story 35.1) writes a log file of its own under `Logs` with
`docker exec` and drops the page's connection to it. The file stays until the container is
removed, because the Content-Security-Policy spec streams the first log it finds. That test
runs only when `E2E_CONTAINER` is `vintagestory-manager-e2e`, and
`scripts/tests/test-e2e-ci.sh` checks that the spec names that container. Its live console
tests answer the page's WebSocket themselves, since the stack has no running game.

`console-level-colours.spec.ts` (Story 35.2) answers the page's console WebSocket itself with a
line at every level of the game, and measures the contrast of the text as xterm drew it, in
both themes, selected text included. It writes nothing, so it runs on any stack.

`console-markup.spec.ts` (Story 35.3) does the same with real lines of the game that hold
markup (`web/src/test/console-markup-samples.ts`) and with hostile ones: the contrast of the
markup's colours, and that a line adds no element, script or link to the page.

`console-search.spec.ts` (Story 35.4) searches the console: the contrast of the highlights as
drawn, the keys, new lines while a search is open, and the bar from 320px. Every test fails on
a Content-Security-Policy violation. Its log file test writes a file of its own like
`console-reconnect.spec.ts`, so it runs only in the throwaway container, and
`scripts/tests/test-e2e-ci.sh` checks the name.

`player-records.spec.ts` (Story 30.3) writes private notes through the real API, each on a
made-up player with a UID of the test's own, and removes them afterwards. It touches no other
note, so it also runs on a developer's stack.

## The width specs with a wide font (`wide-font.ts`)

A browser whose default sans-serif font is wider than the stack's first choices made narrow
layouts overflow (VSS-wshu). So `layout-widths.spec.ts` and
`version-sort-and-close-buttons.spec.ts` import `test` from `wide-font.ts` instead of
`@playwright/test`, and run twice: in the `chromium` project as before, and in the
`chromium-wide-font` project (`playwright.config.ts`), which forces Verdana or DejaVu Sans
on every element (Story 32.5, Epic 32 ADR-5 decision 5). Both projects run in every
Playwright run, so CI runs them too. `wide-font.spec.ts`, in that project only, fails when
the machine has neither font, so the second run cannot pass by testing the normal font. In CI it
runs in the `rest` part, for both: the two jobs use the same runner image.

## Several widths in one page load

`layout-widths.spec.ts` loads a page once and resizes it (`atEachWidth`, Story 37.2, Epic 37
ADR-2). Each width is a step, so a failure names its width; the widths after it do not run.

- The first width of a list is the fresh load, the only one that checks the first render. Put
  390 or 1024px first, and give a page that is checked at both two lists.
- Everything checked goes into `check`, also that the page is ready, so it runs at every width.
- What `check` changes on the page (a tab, a dialog) is undone in `restore`.
- After a resize, sizes animate. `atEachWidth` waits until the layout no longer moves.
- A page whose state depends on the width at load, or on what an earlier width stored, gets a
  test for each width.

## Helpers (`config-js.ts`)

`serveConfigKey(page, apiKey)` answers `/config.js` with the key the page should use, so a
spec chooses its key whatever the stack hands the web UI. `pretendServerInstalled(page)`
answers the page's `GET /api/v1alpha1/server/status` as installed when the stack says
`not_installed`, so Game Settings, the Mods pages and the Console render on a stack with no
game server; a stack with a game server is passed through unchanged. Both are routes on
the page, so a test that opens a second page calls them for that page too.
`serveModImagePlaceholders(page)` does nothing unless `E2E_MODDB_REPLAY=1` (the second
pass sets it): then it keeps the browser off the internet. Every image request that does
not go to the manager (`moddbcdn.vintagestory.at`, and the GitHub, image-host and other
images that mod descriptions embed) gets a 1x1 PNG, a request to `mods.vintagestory.at` is
aborted, and so is any other request that does not go to the manager (the host of
`E2E_BASE_URL`, `127.0.0.1` or `localhost`). The manager's own pages, scripts, styles and
API pass untouched. The routes are on the page's browser context, so a second page is
covered too. Every spec with a `@moddb` test calls it in its set-up. A trailer is an
embed that loads only on a click, so no test loads one.

`drawnConsole(page)` (`drawn-console.ts`) reads the console's rows as the browser shows them, each
piece of text with its colours and styles.

`zipOf(files)` (`zip.ts`) builds a small uncompressed zip, for the specs that install or plant
a mod archive.

## The fixture

`fixtures/serverconfig.json` is the manager's own template with made-up values: the server
name `E2E Fixture Server` and the password `e2e-fixture-password`. The password is set so
that the check that a Monitor key never sees it (`monitor-password-redaction.spec.ts`) runs
in CI. It is not a real password, and `scripts/tests/test-e2e-ci.sh` pins it.
