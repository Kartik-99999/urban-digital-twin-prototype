#!/bin/sh
set -eu
project_root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
engine=${SWMM_RUNSWMM:-runswmm}
if ! command -v "$engine" >/dev/null 2>&1; then
  printf 'Missing EPA SWMM 5.2.4 executable: %s\n' "$engine" >&2
  exit 2
fi
output=${SWMM_OUTPUT_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/urban-twin-swmm.XXXXXX")}
printf 'Retaining SWMM reports, time series and checks in %s\n' "$output"
exec python3 "$project_root/benchmarks/swmm/report.py" "$engine" "$output"
