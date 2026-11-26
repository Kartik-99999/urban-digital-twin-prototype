import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const pdf = readFileSync(process.env.PDF_INPUT);
const record = JSON.parse(readFileSync(process.env.PDF_RECORD, 'utf8'));
const expectation = process.env.PDF_EXPECT;

assert.equal(record.format, 'urban-source-document-record');
assert.equal(record.schemaVersion, 1);
assert.equal(record.document.pageCount, 2);
assert.equal(record.document.sourceContentSha256, `sha256:${createHash('sha256').update(pdf).digest('hex')}`);
assert.equal(record.document.horizontalCrs, null);
assert.equal(record.document.verticalDatum, null);
assert.equal(record.document.metadataClaimsVerified, false);
assert.equal(record.document.declaredHorizontalPositionalAccuracy.status, 'unknown-not-supplied');
assert.equal(record.processing.humanReviewStatus, 'pending-human-review');
assert.equal(record.pages.length, 2);

const nativePage = record.pages[0];
assert.equal(nativePage.extractionMethod, 'pdfkit-text-layer');
assert.match(nativePage.extractedTextCandidate, /SYNTHETIC TEXT LAYER ROAD 17/);
assert.equal(nativePage.ocrBlocks.length, 0);

if (expectation === 'text') {
  assert.equal(record.pages[1].extractionMethod, 'no-text-extracted');
  assert.equal(record.pages[1].extractedTextCandidate, '');
} else if (expectation === 'auto') {
  const scannedPage = record.pages[1];
  assert.equal(scannedPage.extractionMethod, 'vision-ocr');
  assert.match(scannedPage.extractedTextCandidate.toUpperCase(), /SYNTHETIC.*OCR.*DRAIN.*42/);
  assert.ok(scannedPage.ocrBlocks.length > 0);
  for (const block of scannedPage.ocrBlocks) {
    assert.ok(block.confidence >= 0 && block.confidence <= 1);
    assert.equal(block.confidenceMeaning, 'Vision normalized recognition score; not a probability or calibrated engineering confidence.');
    assert.equal(block.boundingBoxOrigin, 'bottom-left; normalized to rendered page image');
    const { x, y, width, height } = block.boundingBoxNormalized;
    for (const value of [x, y, width, height]) assert.ok(value >= 0 && value <= 1);
    assert.ok(x + width <= 1.000001);
    assert.ok(y + height <= 1.000001);
  }
  assert.equal(record.processing.pageExtractionMethodCounts['pdfkit-text-layer'], 1);
  assert.equal(record.processing.pageExtractionMethodCounts['vision-ocr'], 1);
} else {
  throw new Error(`Unknown PDF_EXPECT value: ${expectation}`);
}

assert.ok(record.processing.limitations.some((item) => item.includes('No infrastructure assets')));
console.log(`PDF intake ${expectation} record assertions passed.`);
