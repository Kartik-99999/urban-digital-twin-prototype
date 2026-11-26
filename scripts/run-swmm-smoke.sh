#!/bin/sh
set -eu

PROJECT_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
SWMM_RUNSWMM=${SWMM_RUNSWMM:-runswmm}

if ! command -v "$SWMM_RUNSWMM" >/dev/null 2>&1; then
  printf '%s\n' "SWMM command-line engine not found: $SWMM_RUNSWMM" >&2
  printf '%s\n' "Install/build EPA SWMM 5.2.4, then set SWMM_RUNSWMM to its runswmm executable." >&2
  exit 2
fi

OUTPUT_DIR=$(mktemp -d "${TMPDIR:-/tmp}/urban-twin-swmm.XXXXXX")
REPORT="$OUTPUT_DIR/single_subcatchment.rpt"
OUTPUT="$OUTPUT_DIR/single_subcatchment.out"

printf 'Working directory: %s\n' "$OUTPUT_DIR"
"$SWMM_RUNSWMM" \
  "$PROJECT_ROOT/benchmarks/swmm/single_subcatchment.inp" \
  "$REPORT" \
  "$OUTPUT"

if [ ! -s "$REPORT" ]; then
  printf '%s\n' "SWMM did not produce a non-empty report: $REPORT" >&2
  exit 1
fi

for section in 'Runoff Quantity Continuity' 'Flow Routing Continuity' 'Continuity Error'; do
  if ! grep -q "$section" "$REPORT"; then
    printf 'Expected SWMM report section not found: %s\n' "$section" >&2
    printf 'Inspect report: %s\n' "$REPORT" >&2
    exit 1
  fi
done

printf '\nSWMM report: %s\n' "$REPORT"
printf 'Confirm the reported runoff and flow-routing continuity errors are acceptably small for this smoke case.\n'
cat "$REPORT"
