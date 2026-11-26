#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "PDF intake smoke test requires macOS PDFKit and Vision." >&2
  exit 2
fi

work_dir="$(mktemp -d "${TMPDIR:-/tmp}/urban-pdf-ingest.XXXXXX")"
trap 'rm -rf "$work_dir"' EXIT

swift "$repo_root/tests/fixtures/create-pdf-fixture.swift" "$work_dir/synthetic.pdf"
swift "$repo_root/scripts/ingest-authorized-pdf.swift" \
  --input "$work_dir/synthetic.pdf" \
  --output "$work_dir/text-record.json" \
  --source "Synthetic smoke-test fixture" \
  --license "CC0-1.0 test-only" \
  --location "not a real place" \
  --asset-category drainage \
  --confirm-authorized-for-local-processing \
  --mode text

PDF_INPUT="$work_dir/synthetic.pdf" \
PDF_RECORD="$work_dir/text-record.json" \
PDF_EXPECT="text" \
  node "$repo_root/scripts/assert-pdf-ingest-record.mjs"

if swift "$repo_root/scripts/ingest-authorized-pdf.swift" \
  --input "$work_dir/synthetic.pdf" \
  --output "$work_dir/unauthorized.json" \
  --source "Synthetic fixture" \
  --license "CC0-1.0 test-only" \
  --mode text \
  >/dev/null 2>&1; then
  echo "PDF intake unexpectedly accepted an unconfirmed authorization." >&2
  exit 1
fi
test ! -e "$work_dir/unauthorized.json"

if swift "$repo_root/scripts/ingest-authorized-pdf.swift" \
  --input "$work_dir/synthetic.pdf" \
  --output "$work_dir/text-record.json" \
  --source "Synthetic smoke-test fixture" \
  --license "CC0-1.0 test-only" \
  --confirm-authorized-for-local-processing \
  --mode text \
  >/dev/null 2>&1; then
  echo "PDF intake unexpectedly overwrote an existing output without --overwrite." >&2
  exit 1
fi

if swift "$repo_root/scripts/ingest-authorized-pdf.swift" \
  --input "$work_dir/synthetic.pdf" \
  --output "$work_dir/ocr-record.json" \
  --source "Synthetic smoke-test fixture" \
  --license "CC0-1.0 test-only" \
  --confirm-authorized-for-local-processing \
  --mode auto \
  >"$work_dir/ocr.log" 2>&1; then
  PDF_INPUT="$work_dir/synthetic.pdf" \
  PDF_RECORD="$work_dir/ocr-record.json" \
  PDF_EXPECT="auto" \
    node "$repo_root/scripts/assert-pdf-ingest-record.mjs"
  echo "PDF intake OCR path passed on this Mac."
elif grep -Fq "sandbox_extension_issue_file failed" "$work_dir/ocr.log" && \
     grep -Fq "Operation not permitted" "$work_dir/ocr.log"; then
  test ! -e "$work_dir/ocr-record.json"
  echo "OCR verification skipped: this execution sandbox denied Vision access to its model cache."
else
  cat "$work_dir/ocr.log" >&2
  exit 1
fi

echo "PDF intake text/provenance and safety checks passed."
