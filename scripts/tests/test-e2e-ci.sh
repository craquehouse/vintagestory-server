#!/usr/bin/env bash
# Guards the E2E set-up that CI runs (Story 19.7): specs take their key from the /config.js
# helper, the fixture holds made-up values, and the script and workflow hold no real key.
set -uo pipefail
# shellcheck source=scripts/tests/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

ROOT="$SCRIPTS_DIR/.."

# No spec sets the localStorage key the web stopped reading in Story 17.5 (FR230)
stale=$(grep -rnI "localStorage.setItem" "$ROOT/web/e2e" "$ROOT/api/tests/e2e" || true)
assert_eq "no E2E spec or fixture sets a localStorage key" "" "$stale"

# The seeded serverconfig.json holds made-up values only (Story 19.7 AC 5)
fixture="$ROOT/web/e2e/fixtures/serverconfig.json"
if yq -p json -e '.' "$fixture" >/dev/null 2>&1; then pass; else fail "the fixture parses as JSON"; fi
assert_eq "fixture ServerName" "E2E Fixture Server" "$(yq -p json '.ServerName' "$fixture" 2>/dev/null)"
assert_eq "fixture ServerDescription" "null" "$(yq -p json '.ServerDescription' "$fixture" 2>/dev/null)"
assert_eq "fixture Ip" "null" "$(yq -p json '.Ip' "$fixture" 2>/dev/null)"
assert_eq "fixture Password is the made-up one" "e2e-fixture-password" "$(yq -p json '.Password' "$fixture" 2>/dev/null)"

# The CI script and web/e2e/README.md name the same tags (Story 19.7 AC 4, 7), the README
# explains @moddb-live (Story 20.6 AC 16), and @worlds runs in a pass of its own (Story 31.4)
e2e_script="$ROOT/scripts/e2e-ci.sh"
e2e_readme="$ROOT/web/e2e/README.md"
script_tags=$(grep -E '^TAGS=' "$e2e_script" 2>/dev/null)
assert_eq "the script leaves out the four tags" "TAGS='@moddb|@game-server|@install|@worlds'" "$script_tags"
for tag in @moddb @moddb-live @game-server @install @worlds; do
    if grep -qF -- "\`$tag\`" "$e2e_readme" 2>/dev/null; then pass; else fail "web/e2e/README.md explains $tag"; fi
done

# Placeholder keys only: constants in the script, never a VS_API_KEY* the caller set (mise
# loads a developer's .env, which holds real keys)
assert_eq "Admin key is the placeholder constant" 'ADMIN_KEY="e2e-admin-placeholder-key"' \
    "$(grep -E '^ADMIN_KEY=' "$e2e_script" 2>/dev/null)"
assert_eq "Monitor key is the placeholder constant" 'MONITOR_KEY="e2e-monitor-placeholder-key"' \
    "$(grep -E '^MONITOR_KEY=' "$e2e_script" 2>/dev/null)"
expanded=$(grep -nE '\$\{?VS_API_KEY' "$e2e_script" 2>/dev/null || true)
assert_eq "the script expands no VS_API_KEY* variable" "" "$expanded"
if [[ -f $e2e_script ]]; then pass; else fail "scripts/e2e-ci.sh exists"; fi

# The API E2E tests skip (and pytest passes) when the address does not answer, so the script
# checks /healthz again right before them and fails the run if the container is gone
# (the first Playwright run, the first pass's /healthz re-check, then pytest; Story 20.6 adds
# a second run after them)
web_line=$(grep -n 'test:e2e' "$e2e_script" 2>/dev/null | head -1 | cut -d: -f1)
health_line=$(grep -nF "curl -sf \"\$BASE_URL/healthz\"" "$e2e_script" 2>/dev/null | tail -1 | cut -d: -f1)
pytest_line=$(grep -n 'pytest tests/e2e' "$e2e_script" 2>/dev/null | tail -1 | cut -d: -f1)
if [[ -n $web_line && -n $health_line && -n $pytest_line ]] \
    && ((web_line < health_line && health_line < pytest_line)); then
    pass
else
    fail "the script re-checks /healthz before the API E2E tests"
fi

# The @worlds tests switch the active world, so they run alone with one worker, after the
# untagged tests and before the API's E2E tests, in the first container (Story 31.4)
worlds_run=$(grep -n "test:e2e --grep '@worlds' " "$e2e_script" 2>/dev/null | cut -d: -f1)
if [[ -n $worlds_run && -n $web_line && -n $pytest_line ]] \
    && ((web_line < worlds_run && worlds_run < pytest_line)); then
    pass
else
    fail "the script runs @worlds alone, after the untagged tests and before the API E2E tests"
fi
# After the caller's arguments, so none of them can give it more
assert_eq "the @worlds run always has one worker" "1" \
    "$(grep -cF -- "--output test-results-worlds \"\${no_tests[@]}\" \"\$@\" --workers=1)" "$e2e_script" 2>/dev/null)"
assert_eq "the @worlds run is the only one with --grep '@worlds'" "1" \
    "$(grep -c "grep '@worlds'" "$e2e_script" 2>/dev/null)"
# The @worlds run writes its own report and results, so a failed untagged run keeps its own
# (Story 31.4 review); CI uploads both, and git and the image ignore them
# (scripts/tests/test-check-coverage.sh)
assert_eq "one run writes the @worlds report" "1" \
    "$(grep -c 'PLAYWRIGHT_HTML_OUTPUT_DIR=playwright-report-worlds' "$e2e_script" 2>/dev/null)"
assert_eq "one run writes the @worlds results" "1" \
    "$(grep -c -- '--output test-results-worlds' "$e2e_script" 2>/dev/null)"
worlds_report=$(grep -n 'PLAYWRIGHT_HTML_OUTPUT_DIR=playwright-report-worlds' "$e2e_script" 2>/dev/null | head -1 | cut -d: -f1)
worlds_output=$(grep -n -- '--output test-results-worlds' "$e2e_script" 2>/dev/null | head -1 | cut -d: -f1)
if [[ -n $worlds_report && -n $worlds_output && -n $worlds_run ]] \
    && ((worlds_report <= worlds_run && worlds_run <= worlds_output && worlds_output - worlds_report <= 3)); then
    pass
else
    fail "the @worlds run writes to playwright-report-worlds and test-results-worlds"
fi
worlds_spec="$ROOT/web/e2e/worlds.spec.ts"
worlds_container=$(sed -nE "s/^const THROWAWAY_CONTAINER = '([^']*)';.*/\\1/p" "$worlds_spec" 2>/dev/null)
# The spec's clean-up waits for the worlds being created, then switches back to the primary,
# then deletes: a switch is refused while a world is created (409 world_creating), which
# would end the clean-up early (Story 31.4 review)
cleanup_hook=$(sed -n '/test\.afterEach(/,/^  });$/p' "$worlds_spec" 2>/dev/null)
wait_at=$(grep -n "w.state === 'creating'" <<<"$cleanup_hook" | head -1 | cut -d: -f1)
activate_at=$(grep -nF '/activate`' <<<"$cleanup_hook" | head -1 | cut -d: -f1)
delete_at=$(grep -nF 'request.delete(' <<<"$cleanup_hook" | head -1 | cut -d: -f1)
if [[ -n $wait_at && -n $activate_at && -n $delete_at ]] \
    && ((wait_at < activate_at && activate_at < delete_at)); then
    pass
else
    fail "the @worlds clean-up waits for creations, then activates the primary, then deletes"
fi

# The throwaway container's serverdata holds a directory inside another, so the file
# browser's navigation tests run in CI (Story 20.5 AC 1)
assert_eq "the script seeds a nested directory" 'SEEDED_DIR="Logs/Archive"' \
    "$(grep -E '^SEEDED_DIR=' "$e2e_script" 2>/dev/null)"

# ModConfig exists from the start: two specs write into it while another compares two readings
# of the directory list (Story 36.2)
assert_eq "the script seeds ModConfig" "1" \
    "$(grep -cE '^ +docker exec .*mkdir -p /data/serverdata/ModConfig$' "$e2e_script" 2>/dev/null)"
assert_eq "no spec creates the seeded ModConfig" "" \
    "$(grep -rnE 'mkdir.*SERVERDATA.*ModConfig|mkdir.*serverdata/ModConfig' "$ROOT/web/e2e" --include='*.ts' || true)"
# The Content-Security-Policy spec streams a log file; without one it only notes the gap
assert_eq "the script seeds a log file" "1" \
    "$(grep -cE '^ +docker exec .*>/data/serverdata/Logs/e2e-seeded\.log' "$e2e_script" 2>/dev/null)"
# Copying mods ends with the sync Rescan does, so the Rescan test runs alone; and the Worlds
# page is measured on worlds of its own, not on those another spec deletes (Story 36.2)
assert_eq "the Rescan test is a @worlds test" "1" \
    "$(grep -cE "^  test\(rescan, \{ tag: '@worlds' \}" "$ROOT/web/e2e/mods-rescan-and-unused-files.spec.ts" 2>/dev/null)"
assert_eq "the Worlds page's layout test has worlds of its own" "1" \
    "$(grep -cE '^ +\? route\.fulfill\(.*rawWorldsData\(' "$ROOT/web/e2e/layout-widths.spec.ts" 2>/dev/null)"

# The new-directory spec runs only in the throwaway container: the script exports its name
# before Playwright starts, and the spec names the same container, so CI cannot skip it
# (Story 20.5 AC 5)
export_line=$(grep -nxF "export E2E_CONTAINER=\"\$CONTAINER\"" "$e2e_script" 2>/dev/null | cut -d: -f1)
if [[ -n $export_line && -n $web_line ]] && ((export_line < web_line)); then
    pass
else
    fail "the script exports E2E_CONTAINER before the Playwright tests"
fi
script_container=$(sed -nE 's/^CONTAINER="([^"]*)"$/\1/p' "$e2e_script" 2>/dev/null)
if [[ -n $script_container ]]; then pass; else fail "the script names its container in CONTAINER=\"...\""; fi
new_dir_spec="$ROOT/web/e2e/file-browser-new-directory.spec.ts"
spec_container=$(sed -nE "s/^const THROWAWAY_CONTAINER = '([^']*)';.*/\\1/p" "$new_dir_spec" 2>/dev/null)
assert_eq "the new-directory spec names the script's container" "$script_container" "$spec_container"
assert_eq "the worlds spec names the script's container" "$script_container" "$worlds_container"
# Story 32.6: the copy spec plants a mod in /data/worlds/<id> of the same container
copy_spec="$ROOT/web/e2e/copy-mod-list.spec.ts"
copy_container=$(sed -nE "s/^const THROWAWAY_CONTAINER = '([^']*)';.*/\\1/p" "$copy_spec" 2>/dev/null)
assert_eq "the copy spec names the script's container" "$script_container" "$copy_container"
# Story 35.1: the console reconnect spec writes a log file in the same container
reconnect_spec="$ROOT/web/e2e/console-reconnect.spec.ts"
reconnect_container=$(sed -nE "s/^const THROWAWAY_CONTAINER = '([^']*)';.*/\\1/p" "$reconnect_spec" 2>/dev/null)
assert_eq "the console reconnect spec names the script's container" "$script_container" "$reconnect_container"
# Story 35.4: so does the console search spec
search_spec="$ROOT/web/e2e/console-search.spec.ts"
search_container=$(sed -nE "s/^const THROWAWAY_CONTAINER = '([^']*)';.*/\\1/p" "$search_spec" 2>/dev/null)
assert_eq "the console search spec names the script's container" "$script_container" "$search_container"
# Story 34.5: the modpack export spec fills a world of the same container and runs in the
# @worlds run, since it switches the active world and records a game version
export_spec="$ROOT/web/e2e/modpack-export.spec.ts"
export_container=$(sed -nE "s/^const THROWAWAY_CONTAINER = '([^']*)';.*/\\1/p" "$export_spec" 2>/dev/null)
assert_eq "the modpack export spec names the script's container" "$script_container" "$export_container"
assert_eq "the modpack export spec is a @worlds spec" "1" \
    "$(grep -cF "{ tag: '@worlds' }" "$export_spec" 2>/dev/null)"
# The specs' /data/serverdata and /data/worlds depend on it
assert_eq "the script still sets VS_DATA_DIR=/data" "1" \
    "$(grep -cE '^ +-e VS_DATA_DIR=/data \\$' "$e2e_script" 2>/dev/null)"

# The recorded mod database answers the second pass replays (Story 20.6 AC 12): the manifest
# names every recording once, each with its date and the specs that need it, and the
# answers were not rewritten. Story 34.6: an entry with the trim "made" is a mod archive made
# for the tests (a download's answer), which must be a zip holding a modinfo.json
moddb_dir="$ROOT/web/e2e/fixtures/moddb"
moddb_problems=$(python3 - "$moddb_dir" "$ROOT/web/e2e" <<'PY'
import json, re, sys, zipfile
from pathlib import Path

moddb, specs = Path(sys.argv[1]), Path(sys.argv[2])
problems = []
try:
    manifest = json.loads((moddb / "manifest.json").read_text())
    entries = manifest["requests"]
except Exception as e:
    print(f"the manifest does not parse: {e}")
    sys.exit()
named = []
for entry in entries:
    request = entry.get("request", "?")
    for key in ("request", "file", "trim"):
        if not isinstance(entry.get(key), str) or not entry[key]:
            problems.append(f"{request}: no {key}")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(entry.get("recorded", ""))):
        problems.append(f"{request}: recorded is not YYYY-MM-DD")
    if not entry.get("specs"):
        problems.append(f"{request}: names no spec")
    for spec in entry.get("specs", []):
        if not (specs / f"{spec}.spec.ts").is_file():
            problems.append(f"{request}: no spec web/e2e/{spec}.spec.ts")
    name = entry.get("file", "")
    named.append(name)
    if entry.get("trim") == "made":
        try:
            with zipfile.ZipFile(moddb / name) as archive:
                json.loads(archive.read("modinfo.json"))
        except Exception:
            problems.append(f"{request}: {name} is not a zip holding a modinfo.json")
        if entry.get("content_type") != "application/zip":
            problems.append(f"{request}: a made archive is served as application/zip")
        continue
    try:
        body = (moddb / name).read_text()
        json.loads(body)
    except Exception:
        problems.append(f"{request}: {name} is missing or does not parse")
        continue
    for address in ("vintagestory-moddb-replay-e2e", "localhost", "127.0.0.1"):
        if address in body:
            problems.append(f"{name} holds {address}")
    if entry.get("trim") == "listing" and len(json.loads(body).get("mods", [])) < 41:
        problems.append(f"{name} holds fewer than 41 mods")
for path in sorted(moddb.iterdir()):
    if path.name != "manifest.json" and named.count(path.name) != 1:
        problems.append(f"{path.name} is named {named.count(path.name)} times in the manifest")
print("\n".join(problems))
PY
)
assert_eq "the mod database recordings match their manifest" "" "$moddb_problems"

# Story 34.6: the modpack import spec switches the active world of the same container, so it
# runs in the @worlds run; the new-world spec runs in the replay run only
import_spec="$ROOT/web/e2e/modpack-import.spec.ts"
import_container=$(sed -nE "s/^const THROWAWAY_CONTAINER = '([^']*)';.*/\\1/p" "$import_spec" 2>/dev/null)
assert_eq "the modpack import spec names the script's container" "$script_container" "$import_container"
assert_eq "the modpack import spec is a @worlds spec" "1" \
    "$(grep -cF "{ tag: '@worlds' }" "$import_spec" 2>/dev/null)"
assert_eq "the modpack new-world spec is a @moddb spec" "1" \
    "$(grep -cF "{ tag: '@moddb' }" "$ROOT/web/e2e/modpack-new-world.spec.ts" 2>/dev/null)"

# The second pass runs the @moddb tests on recorded answers (Story 20.6 AC 9, 10, 15)
assert_eq "the live-only tags" "LIVE_ONLY_TAGS='@moddb-live|@install'" \
    "$(grep -E '^LIVE_ONLY_TAGS=' "$e2e_script" 2>/dev/null)"
second_run=$(grep -n "test:e2e --grep '@moddb' --grep-invert \"\$LIVE_ONLY_TAGS\"" "$e2e_script" 2>/dev/null | cut -d: -f1)
if [[ -n $second_run ]]; then pass; else fail "the second run selects @moddb and leaves out \$LIVE_ONLY_TAGS"; fi
# The two docker create calls: the first container's, then the second's
first_start="^start_api_container \"\\\$CONTAINER\""
second_start="^start_api_container \"\\\$MODDB_CONTAINER\""
# Each call runs from its first line to the first line that does not end in a backslash
first_call=$(sed -n "\#$first_start#,/[^\\]\$/p" "$e2e_script" 2>/dev/null)
second_call=$(sed -n "\#$second_start#,/[^\\]\$/p" "$e2e_script" 2>/dev/null)
assert_eq "the first API container is started once" "1" "$(grep -c "$first_start" "$e2e_script")"
assert_eq "the second API container is started once" "1" "$(grep -c "$second_start" "$e2e_script")"
assert_contains "the second API container gets VS_DEBUG=true" "-e VS_DEBUG=true" "$second_call"
assert_contains "the second API container's VS_MOD_DB_URL is the replay" \
    "-e VS_MOD_DB_URL=\"http://\$REPLAY_CONTAINER:" "$second_call"
assert_contains "the second API container is on the replay's network" "--network \"\$NETWORK\"" "$second_call"
if [[ -n $first_call && $first_call != *VS_DEBUG* && $first_call != *VS_MOD_DB_URL* ]]; then
    pass
else
    fail "the first API container has neither VS_DEBUG nor VS_MOD_DB_URL" "$first_call"
fi
create_block=$(sed -n '/^start_api_container() {/,/^}/p' "$e2e_script" 2>/dev/null)
assert_contains "both API containers are created with the blocked hosts" "\"\${add_hosts[@]}\"" "$create_block"
for word in VS_DEBUG VS_MOD_DB_URL; do
    if [[ $create_block != *$word* ]]; then pass; else fail "the shared docker create sets no $word"; fi
done
assert_eq "the blocked hosts" \
    "BLOCKED_HOSTS=(mods.vintagestory.at api.vintagestory.at cdn.vintagestory.at moddbcdn.vintagestory.at api.github.com github.com)" \
    "$(grep -E '^BLOCKED_HOSTS=' "$e2e_script" 2>/dev/null)"
remove_block=$(sed -n '/^remove_all() {/,/^}/p' "$e2e_script" 2>/dev/null)
assert_contains "cleanup removes the three containers" \
    "docker rm -f \"\$CONTAINER\" \"\$MODDB_CONTAINER\" \"\$REPLAY_CONTAINER\"" "$remove_block"
assert_contains "cleanup removes the network" "docker network rm \"\$NETWORK\"" "$remove_block"
cleanup_block=$(sed -n '/^cleanup() {/,/^}/p' "$e2e_script" 2>/dev/null)
assert_contains "the exit trap runs remove_all" "remove_all" "$cleanup_block"
assert_eq "E2E_MODDB_REPLAY=1 is set once, for the second run" "1" \
    "$(grep -c 'E2E_MODDB_REPLAY=1' "$e2e_script")"
replay_line=$(grep -n 'E2E_MODDB_REPLAY=1' "$e2e_script" | head -1 | cut -d: -f1)
if [[ -n $replay_line && -n $second_run && -n $web_line ]] \
    && ((web_line < replay_line && replay_line <= second_run && second_run - replay_line <= 3)); then
    pass
else
    fail "E2E_MODDB_REPLAY=1 is set on the second Playwright run only"
fi
# In the replay run the browser reaches nothing but the manager: a context route answers
# every other image with the placeholder and aborts every other request (Story 20.6 review)
helper=$(sed -n '/^export async function serveModImagePlaceholders/,/^}/p' "$ROOT/web/e2e/config-js.ts")
for needle in "context.route('**/*'" "local.has(url.hostname)" "route.fallback()" \
    "request.resourceType() === 'image'" "return route.abort();"; do
    assert_contains "the replay helper routes every non-local request: $needle" "$needle" "$helper"
done
if grep -qF "process.env.E2E_MODDB_REPLAY !== '1'" "$ROOT/web/e2e/config-js.ts"; then
    pass
else
    fail "web/e2e/config-js.ts reads E2E_MODDB_REPLAY"
fi
# No workflow runs the E2E tests on a schedule (against the live mod database)
scheduled=$(grep -lE '^\s*schedule:' "$ROOT"/.github/workflows/*.yml 2>/dev/null \
    | xargs -r grep -lE 'test-e2e|playwright' 2>/dev/null || true)
assert_eq "no scheduled workflow runs E2E tests" "" "$scheduled"

# The e2e job exists, has a timeout, and the workflow reads no secret (Story 19.7 AC 1, 2, 10)
ci="$ROOT/.github/workflows/ci.yml"
assert_eq "ci.yml e2e job has a timeout" "30" "$(yq '.jobs.e2e.timeout-minutes' "$ci")"
assert_eq "ci.yml e2e job runs just test-e2e-ci" "1" \
    "$(yq '[.jobs.e2e.steps[] | select(.run == "just test-e2e-ci")] | length' "$ci")"

# The e2e job restores the Playwright browsers from a cache keyed by the two Playwright
# versions, before it installs them (Story 20.5 AC 7)
cache_index=$(yq '.jobs.e2e.steps | to_entries | map(select(.value.uses | test("^actions/cache@"))) | .[0].key // ""' "$ci")
install_index=$(yq '.jobs.e2e.steps | to_entries | map(select(.value.run == "just install-e2e-browsers-ci")) | .[0].key // ""' "$ci")
if [[ -n $cache_index && -n $install_index ]] && ((cache_index < install_index)); then
    pass
else
    fail "ci.yml e2e job restores the browser cache before just install-e2e-browsers-ci"
fi
assert_eq "the browser cache holds ~/.cache/ms-playwright" "true" \
    "$(i=${cache_index:-0} yq '.jobs.e2e.steps[env(i)].with.path == "~/.cache/ms-playwright"' "$ci")"
assert_eq "the browser cache key comes from the playwright step" "true" \
    "$(i=${cache_index:-0} want="\${{ steps.playwright.outputs.key }}" \
        yq '.jobs.e2e.steps[env(i)].with.key == strenv(want)' "$ci")"
# The e2e job installs no system packages: a slow package mirror would hold up the pull
# request. A developer's recipe still does (Story 37.3). recipe_commands prints what a recipe
# would run, dependencies included, and runs nothing
recipe_commands() { just --justfile "$ROOT/Justfile" --dry-run "$@" 2>&1; }
job_commands=$(yq '.jobs.e2e.steps[].run // ""' "$ci")
while read -r -a recipe; do
    commands=$(recipe_commands "${recipe[@]:1}") || fail "just --dry-run ${recipe[*]:1}" "$commands"
    job_commands+=$'\n'"$commands"
done < <(grep -E '^just ' <<<"$job_commands")
assert_eq "the ci.yml e2e job installs no system packages" "" \
    "$(grep -E -- '--with-deps|install-deps|apt(-get)? ' <<<"$job_commands")"
for tool in "bunx" "uv run"; do
    assert_contains "the ci.yml e2e job installs Chromium with $tool" \
        "$tool playwright install chromium" "$job_commands"
done
assert_contains "just install-e2e-browsers installs the system packages" \
    "playwright install --with-deps chromium" "$(recipe_commands install-e2e-browsers)"
# Several workers, a number a run started by hand can choose, and a test that passed only on
# a retry shown on the pull request with its trace kept (Story 36.3)
pw_config="$ROOT/web/playwright.config.ts"
assert_eq "4 workers unless E2E_WORKERS says otherwise" "1" \
    "$(grep -cxF "  const value = process.env.E2E_WORKERS || '4';" "$pw_config")"
assert_eq "a test leaves a trace only when it is retried" "1" \
    "$(grep -cxF "    trace: 'on-first-retry'," "$pw_config")"
assert_eq "a run started by hand can choose the number" "string" \
    "$(yq '.on.workflow_dispatch.inputs.e2e_workers.type' "$ci")"
assert_contains "runs started by hand do not cancel each other" \
    "github.event_name == 'workflow_dispatch' && github.run_id || github.ref" \
    "$(yq '.concurrency.group' "$ci")"
assert_eq "CI runs that many E2E tests side by side" "1" \
    "$(grep -cxF "  workers: process.env.CI ? ciWorkers() : undefined," "$pw_config")"
assert_eq "CI reports failed and flaky tests on the pull request" "1" \
    "$(grep -cxF "  reporter: process.env.CI ? [['list'], ['github'], ['html']] : 'html'," "$pw_config")"
assert_eq "ci.yml passes the number of a run started by hand" "\${{ inputs.e2e_workers }}" \
    "$(yq '.jobs.e2e.env.E2E_WORKERS' "$ci")"
assert_eq "ci.yml keeps the report of a failed or flaky run" \
    "\${{ !cancelled() && (failure() || hashFiles('web/test-results*/**/trace.zip') != '') }}" \
    "$(yq '.jobs.e2e.steps[] | select(.uses | test("^actions/upload-artifact@")) | .if' "$ci")"
secrets=$(grep -n 'secrets\.' "$ci" || true)
assert_eq "ci.yml reads no secret" "" "$secrets"

# E2E_PART runs one part, as each of CI's two E2E jobs does (Story 37.5, Epic 37 ADR-5). The
# script runs here with stand-ins for docker, curl, bun and uv that write down each call, so
# this checks what it does, not how it is written. web/playwright.config.test.ts checks which
# specs E2E_SPECS chooses
stand_ins=$(make_tmp)
calls="$stand_ins/calls"
for tool in docker curl bun uv; do
    # A call that contains $FAIL_ON fails. A container's log is empty
    cat >"$stand_ins/$tool" <<'SH'
#!/usr/bin/env bash
[[ $1 == logs ]] && exit 0
call="$(basename "$0") $* [specs=${E2E_SPECS:-} replay=${E2E_MODDB_REPLAY:-}]"
printf '%s\n' "$call" >>"$CALLS"
[[ -z ${FAIL_ON:-} || $call != *"$FAIL_ON"* ]]
SH
    chmod +x "$stand_ins/$tool"
done
# run_part <part> [playwright args...]: run the script; its status is in $part_status, the
# calls in $calls, and the test runs among them in $part_runs
run_part() {
    local part=$1
    shift
    : >"$calls"
    PATH="$stand_ins:$PATH" CALLS="$calls" E2E_PART="$part" E2E_IMAGE=stand-in E2E_SPECS=inherited \
        "$e2e_script" "$@" >"$stand_ins/output" 2>&1
    part_status=$?
    part_runs=$(grep -E '^(bun|uv) ' "$calls" || true)
}
untagged="bun run test:e2e --grep-invert @moddb|@game-server|@install|@worlds"
worlds="bun run test:e2e --grep @worlds --output test-results-worlds --workers=1 [specs= replay=]"
api="uv run pytest tests/e2e [specs= replay=]"
recorded="bun run test:e2e --grep @moddb --grep-invert @moddb-live|@install --output test-results-moddb [specs= replay=1]"

run_part ""
assert_eq "no part: every run, in order" \
    "$(printf '%s\n' "$untagged [specs= replay=]" "$worlds" "$api" "$recorded")" "$part_runs"
assert_eq "no part: passes when every run passes" "0" "$part_status"
run_part layout
assert_eq "part layout: the layout spec and the second pass" \
    "$(printf '%s\n' "$untagged [specs=layout replay=]" "$recorded")" "$part_runs"
assert_eq "part layout: passes when every run passes" "0" "$part_status"
run_part rest
assert_eq "part rest: the other untagged tests, @worlds and the API's" \
    "$(printf '%s\n' "$untagged [specs=rest replay=]" "$worlds" "$api")" "$part_runs"
assert_eq "part rest: passes when every run passes" "0" "$part_status"
assert_eq "part rest starts no container of the second pass" "" \
    "$(grep -E '^docker (network create|(create|start) .*vintagestory-(moddb-replay-e2e|manager-e2e-moddb) )' "$calls" || true)"

# A caller's arguments reach every run of a part
run_part layout e2e/a.spec.ts -g "a b"
assert_eq "part layout passes the arguments on" "2" \
    "$(grep -c -- '--pass-with-no-tests e2e/a.spec.ts -g a b \[' <<<"$part_runs")"
run_part rest e2e/a.spec.ts -g "a b"
assert_eq "part rest passes the arguments on" "2" \
    "$(grep -cE -- '--pass-with-no-tests e2e/a.spec.ts -g a b (--workers=1 )?\[' <<<"$part_runs")"

# Each run that fails fails its part, after the runs behind it
for case in "layout|--grep-invert @moddb|" "layout|--grep @moddb" "rest|--grep-invert @moddb|" \
    "rest|--grep @worlds" "rest|pytest"; do
    part=${case%%|*}
    run_part "$part"
    want_runs=$part_runs
    FAIL_ON="${case#*|}" run_part "$part"
    assert_eq "part $part fails when '${case#*|}' fails" "1" "$part_status"
    assert_eq "part $part goes on when '${case#*|}' fails" "$want_runs" "$part_runs"
done

# A name that is no part fails before anything is started, built or removed
for part in layuot Layout "layout rest" " "; do
    run_part "$part"
    if ((part_status != 0)); then pass; else fail "part '$part' is refused"; fi
    assert_contains "part '$part' is named in the error" "not \"$part\"" "$(cat "$stand_ins/output")"
    assert_eq "part '$part' touches nothing" "" "$(cat "$calls")"
done

# The e2e job runs once for each part (Story 37.5), and its parts together run what the script
# runs without one, the untagged tests in two halves (web/playwright.config.test.ts)
assert_eq "ci.yml e2e job passes its part on" "\${{ matrix.part }}" "$(yq '.jobs.e2e.env.E2E_PART' "$ci")"
assert_eq "ci.yml e2e job varies the part only" "part" "$(yq '.jobs.e2e.strategy.matrix | keys | join(" ")' "$ci")"
ci_runs=$(while IFS= read -r part; do
    run_part "$part"
    printf '%s\n' "$part_runs"
done < <(yq '.jobs.e2e.strategy.matrix.part[]' "$ci"))
assert_eq "ci.yml's parts together run everything, each once" \
    "$(printf '%s\n' "$untagged [specs=layout replay=]" "$untagged [specs=rest replay=]" \
        "$worlds" "$api" "$recorded" | sort)" "$(sort <<<"$ci_runs")"
assert_eq "one part's failure does not cancel the other" "false" "$(yq '.jobs.e2e.strategy.fail-fast' "$ci")"
assert_eq "each part uploads its report under its own name" "playwright-report-\${{ matrix.part }}" \
    "$(yq '.jobs.e2e.steps[] | select(.uses | test("^actions/upload-artifact@")) | .with.name' "$ci")"

# Every spec takes `test` from web/e2e/test.ts or wide-font.ts, which drop the stubs still at
# work when a test ends; with Playwright's own, such a stub fails a test that passed. Types
# may come from Playwright
own_test=$(perl -0ne 'print "$ARGV\n" if /^(?:import|export)\b(?! type\b)[^;]*?["\x27]\@playwright\/test["\x27]/m
    || /\b(?:await\s+import|require)\(\s*["\x27]\@playwright\/test["\x27]/' "$ROOT"/web/e2e/*.spec.ts)
assert_eq "no spec imports test from Playwright itself" "" "$own_test"

# A pull request that only changes docs skips E2E; anything else, or no paths, runs it
needed="$ROOT/scripts/e2e-needed.sh"
e2e_needed() { printf '%s' "$1" | "$needed"; }
assert_eq "docs and planning only: E2E skipped" "false" \
    "$(e2e_needed $'README.md\n_bmad-output/planning-artifacts/prd.md\nagentdocs/x.md\n.beads/issues.jsonl\n')"
assert_eq "a nested markdown file is docs" "false" "$(e2e_needed $'web/e2e/README.md\n')"
assert_eq "the .claude folder and LICENSE are docs" "false" "$(e2e_needed $'.claude/skills/a/SKILL.md\nLICENSE\n')"
assert_eq "one code file among docs: E2E runs" "true" "$(e2e_needed $'README.md\napi/src/vintagestory_api/main.py\n')"
assert_eq "a workflow change runs E2E" "true" "$(e2e_needed $'.github/workflows/ci.yml\n')"
assert_eq "a markdown-like name that is not .md runs E2E" "true" "$(e2e_needed $'docs.mdx\n')"
assert_eq "no paths: E2E runs" "true" "$(e2e_needed '')"
assert_eq "blank lines only: E2E runs" "true" "$(e2e_needed $'\n\n')"
assert_eq "a last path without a newline is read" "true" "$(e2e_needed $'README.md\nDockerfile')"

# The e2e job takes the decision from the changes job, and runs if that job did not succeed
assert_eq "the e2e job needs the changes job" "changes" "$(yq '.jobs.e2e.needs' "$ci")"
e2e_if=$(yq '.jobs.e2e.if' "$ci")
for part in "!cancelled()" "needs.changes.result != 'success'" "needs.changes.outputs.e2e == 'true'"; do
    if [[ $e2e_if == *"$part"* ]]; then pass; else fail "the e2e job's if has: $part"; fi
done
assert_eq "the changes job runs scripts/e2e-needed.sh" "1" \
    "$(yq '[.jobs.changes.steps[] | select(.run | test("scripts/e2e-needed.sh"))] | length' "$ci")"

finish
