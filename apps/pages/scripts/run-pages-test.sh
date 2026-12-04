#!/usr/bin/env bash
# npm appends extra args to the end of a script. A `vitest run && node --test`
# chain therefore hands `--run <paths>` to the relay runner as well. With any
# argument, run vitest only. With none, run vitest and then the relay suite.
set -euo pipefail
cd "$(dirname "$0")/.."
if (($# > 0)); then
  exec vitest run "$@"
fi
vitest run
npm run test:relay
