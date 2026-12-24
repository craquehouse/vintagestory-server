#!/usr/bin/env bash
# The required check "E2E tests" (Story 37.5, Epic 37 ADR-5): scripts/e2e-result.sh for every
# combination of results, and the job in ci.yml that runs it.
set -uo pipefail
# shellcheck source=scripts/tests/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# The four results GitHub gives a job, for both jobs, with each answer of the changes job.
# Passes: both parts passed, or a skip that the changes job justified
for changes in success failure cancelled skipped; do
    for needed in true false ""; do
        for e2e in success failure cancelled skipped; do
            case "$changes/$needed/$e2e" in
                */success | success/false/skipped) want=0 ;;
                *) want=1 ;;
            esac
            CHANGES_RESULT=$changes E2E_NEEDED=$needed E2E_RESULT=$e2e script e2e-result.sh >/dev/null 2>&1
            assert_eq "changes $changes, needed '$needed', e2e $e2e" "$want" "$?"
        done
    done
done
# A result that did not arrive, such as after a job is renamed, fails
for missing in CHANGES_RESULT E2E_RESULT; do
    if env CHANGES_RESULT=success E2E_NEEDED=false E2E_RESULT=skipped "$missing=" \
        "$SCRIPTS_DIR/e2e-result.sh" >/dev/null 2>&1; then
        fail "an empty $missing fails"
    else
        pass
    fi
done

ci="$SCRIPTS_DIR/../.github/workflows/ci.yml"
# The ruleset "main: CI must pass" names the check; two jobs with the name would be ambiguous
assert_eq "one job is named E2E tests" "e2e-result" \
    "$(yq '.jobs | to_entries | map(select(.value.name == "E2E tests")) | .[].key' "$ci")"
assert_eq "it waits for the changes job and the E2E parts" "changes e2e" \
    "$(yq '.jobs.e2e-result.needs | join(" ")' "$ci")"
# always(): with !cancelled() a cancelled run would skip the check, which counts as passed
assert_eq "it runs whatever happened before, except for a release commit" \
    "\${{ always() && !startsWith(github.event.head_commit.message, 'chore(release): ') }}" \
    "$(yq '.jobs.e2e-result.if' "$ci")"
assert_eq "it runs the script" "./scripts/e2e-result.sh" "$(yq '.jobs.e2e-result.steps[-1].run' "$ci")"
assert_eq "it passes on the results" \
    "$(printf '%s\n' "CHANGES_RESULT: \${{ needs.changes.result }}" \
        "E2E_NEEDED: \${{ needs.changes.outputs.e2e }}" "E2E_RESULT: \${{ needs.e2e.result }}")" \
    "$(yq '.jobs.e2e-result.steps[-1].env | ... comments=""' "$ci")"
# A job or step that may fail counts as passed
assert_eq "no E2E job or step may fail unnoticed" "0" \
    "$(yq '.jobs.e2e, .jobs.e2e-result' "$ci" | grep -c 'continue-on-error')"

finish
