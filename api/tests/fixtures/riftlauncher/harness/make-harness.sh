#!/usr/bin/env bash
# Builds the scratch harness that generated the Story 34.1 fixtures, from a RiftLauncher
# checkout at 0938cdb7 (v1.7.0-beta.16). RiftLauncher's code is copied by line range,
# unchanged; glue.ts and generate.ts are this repository's. Nothing is installed: Node 22.18+
# runs the TypeScript directly (type stripping).
#
#   git clone https://github.com/StratumServer/RiftLauncher.git rift && git -C rift checkout 0938cdb7
#   ./make-harness.sh rift out-harness && (cd out-harness && node generate.ts ../out)
set -euo pipefail
rift=$1
out=$2
here=$(cd "$(dirname "$0")" && pwd)
test "$(git -C "$rift" rev-parse HEAD)" = 0938cdb701ac14b9630621cd29e04dc5ebe2f0b0
mkdir -p "$out"
cp "$rift/src/domain/servers/bookmarks.ts" "$out/bookmarks.ts"
cp "$rift/src/domain/mods/modConfigs.ts" "$out/domainModConfigs.ts"
cp "$rift/src/domain/records.ts" "$out/records.ts"
{
  echo '// Verbatim excerpts from RiftLauncher 0938cdb7 (v1.7.0-beta.16), joined for a scratch harness. MIT.'
  echo 'import { isRecord } from "./records.ts"'
  echo 'import { normalizeServerBookmarks } from "./bookmarks.ts"'
  echo 'import { assertModConfigKey } from "./domainModConfigs.ts"'
  echo 'import { createHash } from "node:crypto"'
  echo 'import { isUtf8 } from "node:buffer"'
  echo 'export const MAX_IPC_STRING_LENGTH = 8_192'
  echo '// src/ipc/validation.ts:159-180'
  sed -n 159,180p "$rift/src/ipc/validation.ts"
  echo '// src/ipc/handlers/modConfigs.ts:29,38'
  sed -n 29p "$rift/src/ipc/handlers/modConfigs.ts"
  sed -n 38p "$rift/src/ipc/handlers/modConfigs.ts"
  echo '// src/ipc/handlers/modConfigs.ts:74-132'
  sed -n 74,132p "$rift/src/ipc/handlers/modConfigs.ts"
  echo '// src/ipc/handlers/modConfigs.ts:167-169'
  sed -n 167,169p "$rift/src/ipc/handlers/modConfigs.ts"
  echo '// src/domain/mods/importModpack.ts:60,72-76'
  sed -n 60p "$rift/src/domain/mods/importModpack.ts"
  sed -n 72,76p "$rift/src/domain/mods/importModpack.ts"
  echo '// src/ipc/handlers/modsHandlers.ts:69-102'
  sed -n 69,102p "$rift/src/ipc/handlers/modsHandlers.ts"
  echo '// src/renderer/src/features/mods/adapters/importModpack.ts:13-25'
  sed -n 13,25p "$rift/src/renderer/src/features/mods/adapters/importModpack.ts"
  echo
  cat "$here/glue.ts"
} > "$out/rift.ts"
cp "$here/generate.ts" "$out/generate.ts"
