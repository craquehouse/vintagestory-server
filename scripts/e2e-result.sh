#!/usr/bin/env bash
# Decides CI's required check "E2E tests" from the jobs before it (Story 37.5, Epic 37 ADR-5).
#
# Passes when both E2E parts passed, or when they were skipped because the changes job said
# the change does not need them (scripts/e2e-needed.sh). Anything else fails: a part that
# failed or was cancelled, and a skip nobody justified.
#
# From the environment:
#   CHANGES_RESULT  the changes job's result: success, failure, cancelled or skipped
#   E2E_NEEDED      its answer: true or false, or empty when it gave none
#   E2E_RESULT      the result of the E2E jobs together
set -euo pipefail

changes=${CHANGES_RESULT:?}
needed=${E2E_NEEDED-}
e2e=${E2E_RESULT:?}

echo "Changed files: $changes, E2E needed: ${needed:-no answer}, E2E parts: $e2e"
if [[ $e2e == success ]]; then
    echo "Both E2E parts passed"
elif [[ $e2e == skipped && $changes == success && $needed == false ]]; then
    echo "This change does not need the E2E tests"
else
    echo "The E2E tests did not pass; see the E2E part jobs" >&2
    exit 1
fi
