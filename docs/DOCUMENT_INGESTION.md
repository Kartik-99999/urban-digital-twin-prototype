# Local PDF document intake

**Status:** a local macOS CLI creates versioned text-candidate records from authorized PDFs. PDF text-layer extraction is verified. Vision OCR is implemented but could not execute in this restricted environment. This is not infrastructure extraction or georeferencing.

## What it does

`scripts/ingest-authorized-pdf.swift` uses PDFKit to read a local PDF and preserve per-page text with page-number anchors. In `auto` mode it runs Vision OCR on pages with no non-whitespace text layer. `--mode text` extracts only native PDF text; `--mode ocr` applies OCR to every page. The JSON record includes a SHA-256 of the original PDF bytes, user-supplied source metadata, extraction method, OCR text blocks and normalized image-space boxes when OCR completes, and `pending-human-review` status.

The output is validated against the shape documented in [`schemas/source-document-record.schema.json`](schemas/source-document-record.schema.json). It is a transcript candidate, not a GIS layer or engineering record. No assets, coordinates, dimensions, depths, topology, coordinate reference system, or vertical datum are inferred. The current output explicitly records CRS and vertical datum as unknown (`null`). The browser also has a local page-review dialog that loads the candidate JSON and original PDF, checks that the PDF's SHA-256 matches the candidate record, and exports a separate review sidecar. It does not edit the original candidate JSON or PDF and does not promote text to map assets.

## Running it

This command requires macOS with Swift, PDFKit, Vision, and Core ML available. Use it only for a document whose local processing is authorized. The authorization flag records an attestation; the tool does not verify ownership, licensing, or permission.

```sh
swift scripts/ingest-authorized-pdf.swift \
  --input /path/to/authorized-document.pdf \
  --output /path/to/document-record.json \
  --source "Publisher or data custodian" \
  --license "License or written authorization reference" \
  --source-date 2024-01-15 \
  --location "User-supplied location label" \
  --asset-category drainage \
  --confirm-authorized-for-local-processing
```

Optional inputs include `--source-url`, `--accuracy-m`, and `--accuracy-basis`. Dates and accuracy values are validated as syntax/range only; their truth is not checked. The default OCR language is `en-US`; `--languages` accepts comma-separated Vision language identifiers. Available language support depends on the host macOS version. Use `--mode text` to avoid OCR when a PDF already contains selectable text.

The input and output paths must differ. Existing output files are protected unless `--overwrite` is supplied. The tool does not create parent directories, modify the source file, upload the PDF, or bundle it into the repository. It limits input to 100 MiB, PDFs to 500 pages, and OCR render dimensions to 4096 pixels on the longest side. The extracted-text JSON can be sensitive and inherits the source document's access restrictions.

## Review and uncertainty

- Every page has a source anchor and starts at `pending-human-review`.
- Native text is copied as a candidate transcript. OCR blocks retain source text, a normalized Vision recognition score, and a normalized bounding box with a bottom-left origin.
- Vision's confidence value is a recognition score, not a probability or calibrated engineering confidence.
- The CLI has no approval, editing, or promotion UI. The separate browser dialog can record whether each candidate transcript matches the fingerprint-matched source page, needs a manual correction, or has no candidate text. It stores the user-declared decision and any correction in a separate JSON sidecar. This is not an authenticated signature or source/legal/engineering verification.
- Text extraction may not retain layout, table structure, engineering symbols, vector geometry, drawing scale, or annotation relationships. OCR is not proof that a character or label was read correctly.
- Scan pages with partial text layers may bypass OCR in `auto` mode. Use `--mode ocr` when a full-page OCR pass is needed, then review the whole document.
- The PDF intake does not derive control points or georeference a drawing automatically. The browser review dialog now accepts a separately rendered page raster and lets a user click control pixels, enter projected coordinates, fit an affine transform, and export a pending-review candidate. The UI computes the raster hash from its exact bytes and carries the fingerprint-matched PDF hash into the candidate; renderer settings, page correspondence, CRS, source coordinates, authorization, and rights remain claims. It does not infer CRS or controls from a title block or filename, render the PDF, reproject, write a georeferenced raster, or promote assets. See [page georeferencing](PAGE_GEOREFERENCING.md).
- Browser interactions for document review and page georeferencing have not been exercised in this environment. Unit tests cover the pure record/fit/pixel-coordinate functions, not the embedded PDF viewer, raster decoding, canvas input, or downloads.

## Verification

Run the generated-fixture check on macOS:

```sh
npm run test:pdf-ingest
```

The test makes a temporary PDF with one searchable-text page and one image-only page; it does not use municipal or user data. It checks native text, PDF fingerprint, page anchors, unknown CRS/datum, pending-review state, and authorization/no-overwrite behavior. It attempts the Vision OCR path. In the current execution sandbox that test is reported as skipped because the operating system denies access to Vision's ANE model-cache path even after a CPU compute device is selected. Therefore OCR output, bounding-box quality, and language behavior still require execution on a macOS environment where Vision model access is permitted. `npm test` also exercises the pure review module, including mismatched-PDF rejection, page decisions, correction records, and sidecar limitations. Browser UI interactions remain unverified. The test does not report a blocked OCR attempt as a passing OCR result.

The review sidecar schema is [`schemas/source-document-review.schema.json`](schemas/source-document-review.schema.json). It links the exact candidate JSON and PDF fingerprints, records per-page text decisions and optional corrections, and always leaves reviewer identity and legal authority unverified. A completed text review is not an approved or validated infrastructure asset.

## References

- [Apple PDFKit `PDFDocument`](https://developer.apple.com/documentation/pdfkit/pdfdocument)
- [Apple PDFKit `PDFPage`](https://developer.apple.com/documentation/pdfkit/pdfpage)
- [Apple Vision `VNRecognizeTextRequest`](https://developer.apple.com/documentation/vision/vnrecognizetextrequest)
- [Apple Vision `VNRecognizedText`](https://developer.apple.com/documentation/vision/vnrecognizedtext)
- [Apple Vision `VNRequest` compute-device configuration](https://developer.apple.com/documentation/vision/vnrequest/setcomputedevice%28_%3Afor%3A%29)
- [Apple Core ML `MLCPUComputeDevice`](https://developer.apple.com/documentation/coreml/mlcpucomputedevice)
