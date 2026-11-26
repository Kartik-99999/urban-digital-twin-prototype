import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDocumentReviewRecord,
  isDocumentPageDecisionValid,
  matchesRecordedDocumentPageReview,
  parseDocumentCandidateRecord,
  validateDocumentCandidateRecord,
} from '../src/document-review.js';

const pdfHash = `sha256:${'a'.repeat(64)}`;
const recordHash = `sha256:${'b'.repeat(64)}`;

function candidateRecord() {
  return {
    format: 'urban-source-document-record',
    schemaVersion: 1,
    document: {
      sourceDocument: 'authorized-source.pdf',
      sourceContentSha256: pdfHash,
      contentType: 'application/pdf',
      pageCount: 2,
      sourceName: 'Synthetic fixture publisher',
      sourceUrl: null,
      licenseOrAuthorization: 'Authorized synthetic test fixture',
      publicationDate: null,
      sourceLocationLabel: 'test fixture only',
      assetCategory: 'drainage',
      declaredHorizontalPositionalAccuracy: { valueMeters: null, status: 'unknown-not-supplied', basis: null },
      horizontalCrs: null,
      verticalDatum: null,
      rightsStatus: 'user-attested-for-local-processing; not independently verified',
      metadataClaimsVerified: false,
    },
    processing: {
      engine: 'Apple PDFKit + Vision',
      mode: 'auto',
      ocrLanguagesRequested: ['en-US'],
      processedAt: '2026-11-27T12:00:00Z',
      pageExtractionMethodCounts: { 'pdfkit-text-layer': 1, 'no-text-extracted': 1 },
      humanReviewStatus: 'pending-human-review',
      dataClassification: 'user-supplied-local-document',
      limitations: ['No infrastructure assets, coordinates, dimensions, depths, topology, or georeferencing are inferred.'],
    },
    pages: [
      {
        pageNumber: 1,
        pageLabel: '1',
        sourceAnchor: { type: 'pdf-page', pageNumber: 1, pageLabel: '1' },
        extractionMethod: 'pdfkit-text-layer',
        nativeTextLayer: 'Drain 17',
        extractedTextCandidate: 'Drain 17',
        ocrBlocks: [],
        reviewStatus: 'pending-human-review',
      },
      {
        pageNumber: 2,
        pageLabel: '2',
        sourceAnchor: { type: 'pdf-page', pageNumber: 2, pageLabel: '2' },
        extractionMethod: 'no-text-extracted',
        nativeTextLayer: '',
        extractedTextCandidate: '',
        ocrBlocks: [],
        reviewStatus: 'pending-human-review',
      },
    ],
  };
}

function createReview(overrides = {}) {
  const record = candidateRecord();
  return createDocumentReviewRecord({
    record,
    recordFileName: 'candidate.json',
    recordFileSha256: recordHash,
    sourcePdfFileName: 'authorized-source.pdf',
    sourcePdfSha256: pdfHash,
    reviewerAttestation: true,
    createdAt: '2026-11-27T12:30:00Z',
    pageReviews: [
      { pageNumber: 1, decision: 'matches-source', correctedText: '', reviewerNote: '', reviewedAt: '2026-11-27T12:10:00Z' },
      { pageNumber: 2, decision: 'no-text-to-review', correctedText: '', reviewerNote: 'No machine-readable text.', reviewedAt: '2026-11-27T12:20:00Z' },
    ],
    ...overrides,
  });
}

test('candidate record parser accepts the versioned, provenance-first page contract', () => {
  const record = candidateRecord();
  const parsed = parseDocumentCandidateRecord(JSON.stringify(record));
  assert.equal(parsed.format, record.format);
  assert.equal(parsed.pages[0].extractedTextCandidate, 'Drain 17');
});

test('candidate record parser rejects malformed metadata, page anchors, OCR boxes, and oversize JSON', () => {
  const badHash = candidateRecord();
  badHash.document.sourceContentSha256 = 'not-a-hash';
  assert.throws(() => validateDocumentCandidateRecord(badHash), /SHA-256/);

  const badAnchor = candidateRecord();
  badAnchor.pages[1].sourceAnchor.pageNumber = 1;
  assert.throws(() => validateDocumentCandidateRecord(badAnchor), /page anchor/);

  const badBox = candidateRecord();
  badBox.pages[0].ocrBlocks.push({
    text: 'Drain 17',
    confidence: 0.9,
    confidenceMeaning: 'Vision normalized recognition score; not a probability or calibrated engineering confidence.',
    boundingBoxNormalized: { x: 0.8, y: 0.1, width: 0.4, height: 0.2 },
    boundingBoxOrigin: 'bottom-left; normalized to rendered page image',
  });
  assert.throws(() => validateDocumentCandidateRecord(badBox), /outside its page/);
  assert.throws(() => parseDocumentCandidateRecord('x'.repeat(20_000_001)), /character/);
});

test('review sidecar binds both inputs and records text decisions without changing the candidate', () => {
  const source = candidateRecord();
  const sourceSnapshot = JSON.stringify(source);
  const result = createReview();
  assert.equal(JSON.stringify(source), sourceSnapshot);
  assert.equal(result.format, 'urban-source-document-review');
  assert.equal(result.sourceRecord.recordFileSha256, recordHash);
  assert.equal(result.sourceRecord.sourcePdfSha256, pdfHash);
  assert.equal(result.reviewStatus, 'completed-user-review');
  assert.equal(result.reviewerClaimsVerified, false);
  assert.equal(result.pages[0].transcriptDecision, 'matches-source');
  assert.equal(result.pages[1].transcriptDecision, 'no-text-to-review');
  assert.match(result.limitations.join(' '), /does not verify coordinates/);
});

test('review sidecar rejects a mismatched PDF, missing attestation, incomplete pages, and inconsistent corrections', () => {
  assert.throws(() => createReview({ sourcePdfSha256: `sha256:${'c'.repeat(64)}` }), /does not match/);
  assert.throws(() => createReview({ reviewerAttestation: false }), /Confirm/);
  assert.throws(() => createReview({ pageReviews: [] }), /Every source page/);
  assert.throws(() => createReview({ pageReviews: [
    { pageNumber: 1, decision: 'corrected', correctedText: 'Drain 17', reviewerNote: '', reviewedAt: '2026-11-27T12:10:00Z' },
    { pageNumber: 2, decision: 'no-text-to-review', correctedText: '', reviewerNote: '', reviewedAt: '2026-11-27T12:20:00Z' },
  ] }), /must be non-empty and differ/);
});

test('page review decisions validate against available candidate text and edits invalidate prior decisions', () => {
  const pageWithText = { extractedTextCandidate: 'Drain 17' };
  const pageWithoutText = { extractedTextCandidate: '' };
  const recorded = { decision: 'matches-source', correctedText: '', reviewerNote: '' };
  assert.equal(isDocumentPageDecisionValid(pageWithText, recorded), true);
  assert.equal(isDocumentPageDecisionValid(pageWithoutText, { decision: 'no-text-to-review', correctedText: '', reviewerNote: '' }), true);
  assert.equal(isDocumentPageDecisionValid(pageWithText, { decision: 'no-text-to-review', correctedText: '', reviewerNote: '' }), false);
  assert.equal(isDocumentPageDecisionValid(pageWithoutText, { decision: 'matches-source', correctedText: '', reviewerNote: '' }), false);
  assert.equal(isDocumentPageDecisionValid(pageWithText, { decision: 'corrected', correctedText: 'Drain 18', reviewerNote: '' }), true);
  assert.equal(isDocumentPageDecisionValid(pageWithText, { decision: 'corrected', correctedText: 'Drain 17', reviewerNote: '' }), false);
  assert.equal(matchesRecordedDocumentPageReview(recorded, { ...recorded }), true);
  assert.equal(matchesRecordedDocumentPageReview(recorded, { ...recorded, reviewerNote: 'changed' }), false);
});
