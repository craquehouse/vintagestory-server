#!/usr/bin/env bash
# Which runner each job uses (Story 36.6, Epic 36 ADR-5): a fork's code and every job that
# needs Docker or publishes something stay on GitHub's runners.
set -uo pipefail
# shellcheck source=scripts/tests/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

workflows="$SCRIPTS_DIR/../.github/workflows"
chosen="\${{ github.event.pull_request.head.repo.fork && 'ubuntu-latest' || vars.CI_RUNNER || 'ubuntu-latest' }}"

for job in api web scripts; do
    assert_eq "ci.yml $job may use our runner, a fork's may not" "$chosen" \
        "$(yq ".jobs.$job.runs-on" "$workflows/ci.yml")"
done
for job in docker changes e2e semgrep; do
    assert_eq "ci.yml $job stays on GitHub's runner" "ubuntu-latest" \
        "$(yq ".jobs.$job.runs-on" "$workflows/ci.yml")"
done
assert_eq "release.yml stays on GitHub's runners" "ubuntu-latest" \
    "$(yq '.jobs[].runs-on' "$workflows/release.yml" | sort -u)"

finish
