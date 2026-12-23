#!/usr/bin/env bash
# Which runner each job uses (Story 36.6, Epic 36 ADR-5): only three jobs of ci.yml may use
# our own, and not for a fork's code. Every other job of every workflow stays on GitHub's.
set -uo pipefail
# shellcheck source=scripts/tests/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

workflows="$SCRIPTS_DIR/../.github/workflows"
chosen="\${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository && 'ubuntu-latest' || vars.CI_RUNNER || 'ubuntu-latest' }}"

for job in api web scripts; do
    assert_eq "ci.yml $job may use our runner, a fork's may not" "$chosen" \
        "$(yq ".jobs.$job.runs-on" "$workflows/ci.yml")"
done
# Jobs are read from the files, so a new job or workflow is checked too
for workflow in "$workflows"/*.y*ml; do
    name=$(basename "$workflow")
    while IFS= read -r job; do
        [[ $name == ci.yml && $job =~ ^(api|web|scripts)$ ]] && continue
        assert_eq "$name $job stays on GitHub's runner" "ubuntu-latest" \
            "$(job=$job yq '.jobs[strenv(job)].runs-on' "$workflow")"
    done < <(yq '.jobs | keys | .[]' "$workflow")
done

finish
