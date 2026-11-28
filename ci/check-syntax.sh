#!/usr/bin/env bash
set -euo pipefail

# Restrict checks to repository files, excluding dependencies, virtualenvs and reports.
git ls-files -z -- '*.js' '*.mjs' | xargs -0 -r -n 1 node --check
git ls-files -z -- '*.py' | xargs -0 -r python3 -c '
import pathlib
import sys
for name in sys.argv[1:]:
    compile(pathlib.Path(name).read_bytes(), name, "exec")
'
git ls-files -z -- '*.sh' | xargs -0 -r -n 1 bash -n
git ls-files -z -- '*.sh' | xargs -0 -r shellcheck
