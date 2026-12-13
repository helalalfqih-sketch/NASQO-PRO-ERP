#!/bin/bash
set -eu
ROOT="$(pwd)"
D="$(mktemp -d)"
trap 'git worktree remove --force "$D/old" >/dev/null 2>&1 || true; rm -rf "$D"' EXIT
git worktree add --detach --no-checkout "$D/old" 9ae8f637194756f70732cace64e47dcdcce60870
(cd "$D/old"; git checkout HEAD -- server src package.json tsconfig.json; ln -s "$ROOT/node_modules" node_modules)
env -u NASQO_SQLITE_PATH NODE_ENV=test node --import tsx ../web-catalog-populated-old-producer.mjs "$D"
env -u NASQO_SQLITE_PATH NODE_ENV=test node --import tsx ../web-catalog-populated-old-reader.mjs "$D" "$D/old"
rm -f "$D"/target-{json,sqlite}.sqlite*
printf 'Current reader %s\n' "$(git rev-parse origin/agent/dot-erp-master-360-20261213)"
env -u NASQO_SQLITE_PATH NODE_ENV=test node --import tsx ../web-catalog-populated-old-reader.mjs "$D" "$ROOT"
