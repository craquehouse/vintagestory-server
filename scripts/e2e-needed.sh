#!/usr/bin/env bash
# Prints "true" when a change needs the E2E tests, "false" when it only touches docs.
#
# Reads the changed paths, one per line, on stdin (from `git diff --name-only`). The E2E
# tests take about 9 minutes and cannot be affected by documentation or planning files, so
# CI skips them when every changed path is one of those. Anything else, or no paths at all,
# prints "true": when in doubt, the tests run.
set -euo pipefail

docs_only() {
    case "$1" in
        *.md | LICENSE) return 0 ;;
        _bmad/* | _bmad-output/* | agentdocs/* | .beads/* | .claude/*) return 0 ;;
        *) return 1 ;;
    esac
}

seen=0
# `|| [[ -n $path ]]` keeps a last path that has no newline after it
while IFS= read -r path || [[ -n $path ]]; do
    [[ -z $path ]] && continue
    seen=1
    if ! docs_only "$path"; then
        echo true
        exit 0
    fi
done

if ((seen)); then echo false; else echo true; fi
