export const DOCUMENT_RECORD_FORMAT = "urban-source-document-record";
export const DOCUMENT_REVIEW_FORMAT = "urban-source-document-review";
export const DOCUMENT_REVIEW_LIMITS = Object.freeze({
  recordCharacters: 20_000_000,
  pdfBytes: 100 * 1024 * 1024,
  pages: 500,
  reviewerNoteCharacters: 1000,
  correctedTextCharacters: 20_000,
  reviewJsonCharacters: 20_000_000,
});

const hashPattern = /^sha256:[a-f0-9]{64}$/;
const extractionMethods = new Set(["pdfkit-text-layer", "vision-ocr", "no-text-extracted"]);
const accuracyStatuses = new Set(["unknown-not-supplied", "user-declared-unverified"]);
const reviewDecisions = new Set(["matches-source", "corrected", "no-text-to-review"]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireString(value, label, { nonEmpty = false, maxLength = Infinity } = {}) {
  if (typeof value !== "string" || (nonEmpty && value.trim().length === 0) || value.length > maxLength) {
    throw new TypeError(`${label} must be ${nonEmpty ? "a non-empty " : "a "}string no longer than ${maxLength} characters.`);
  }
}

function requireHash(value, label) {
  if (typeof value !== "string" || !hashPattern.test(value)) {
    throw new TypeError(`${label} must be a SHA-256 fingerprint.`);
  }
}

function requireFiniteRange(value, label, minimum, maximum) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new RangeError(`${label} must be between ${minimum} and ${maximum}.`);
  }
}

export function validateDocumentCandidateRecord(record) {
  if (!isRecord(record) || record.format !== DOCUMENT_RECORD_FORMAT || record.schemaVersion !== 1) {
    throw new TypeError("Unsupported source-document record format or version.");
  }
  const document = record.document;
  const processing = record.processing;
  if (!isRecord(document) || !isRecord(processing) || !Array.isArray(record.pages)) {
    throw new TypeError("Source-document record is missing document, processing, or page data.");
  }
  requireString(document.sourceDocument, "Document filename", { nonEmpty: true, maxLength: 255 });
  requireHash(document.sourceContentSha256, "Source PDF fingerprint");
  requireString(document.sourceName, "Source name", { nonEmpty: true, maxLength: 1000 });
  requireString(document.licenseOrAuthorization, "License or authorization reference", { nonEmpty: true, maxLength: 1000 });
  if (document.contentType !== "application/pdf" || document.metadataClaimsVerified !== false ||
      document.horizontalCrs !== null || document.verticalDatum !== null ||
      document.rightsStatus !== "user-attested-for-local-processing; not independently verified") {
    throw new TypeError("Source-document record has unsupported or misleading verification metadata.");
  }
  if (!Number.isInteger(document.pageCount) || document.pageCount < 1 || document.pageCount > DOCUMENT_REVIEW_LIMITS.pages ||
      record.pages.length !== document.pageCount) {
    throw new RangeError("Source-document page count is invalid or does not match the page records.");
  }
  const accuracy = document.declaredHorizontalPositionalAccuracy;
  if (!isRecord(accuracy) || !accuracyStatuses.has(accuracy.status) ||
      (accuracy.valueMeters !== null && (!Number.isFinite(accuracy.valueMeters) || accuracy.valueMeters < 0 || accuracy.valueMeters > 1_000_000)) ||
      (accuracy.basis !== null && typeof accuracy.basis !== "string")) {
    throw new TypeError("Declared positional accuracy metadata is invalid.");
  }
  if (processing.engine !== "Apple PDFKit + Vision" ||
      !["auto", "text", "ocr"].includes(processing.mode) ||
      processing.humanReviewStatus !== "pending-human-review" ||
      processing.dataClassification !== "user-supplied-local-document" ||
      !Array.isArray(processing.ocrLanguagesRequested) ||
      !processing.ocrLanguagesRequested.every((language) => typeof language === "string" && language.length > 0) ||
      !Array.isArray(processing.limitations)) {
    throw new TypeError("Source-document processing metadata is invalid.");
  }

  for (let index = 0; index < record.pages.length; index += 1) {
    const page = record.pages[index];
    const expectedNumber = index + 1;
    if (!isRecord(page) || page.pageNumber !== expectedNumber ||
        !isRecord(page.sourceAnchor) || page.sourceAnchor.type !== "pdf-page" ||
        page.sourceAnchor.pageNumber !== expectedNumber || page.sourceAnchor.pageLabel !== page.pageLabel ||
        !extractionMethods.has(page.extractionMethod) || page.reviewStatus !== "pending-human-review" ||
        !Array.isArray(page.ocrBlocks)) {
      throw new TypeError(`Page ${expectedNumber} is missing a valid page anchor, extraction method, or review state.`);
    }
    requireString(page.pageLabel, `Page ${expectedNumber} label`, { nonEmpty: true, maxLength: 255 });
    requireString(page.nativeTextLayer, `Page ${expectedNumber} native text`);
    requireString(page.extractedTextCandidate, `Page ${expectedNumber} candidate text`);
    for (let blockIndex = 0; blockIndex < page.ocrBlocks.length; blockIndex += 1) {
      const block = page.ocrBlocks[blockIndex];
      if (!isRecord(block) || !isRecord(block.boundingBoxNormalized)) {
        throw new TypeError(`Page ${expectedNumber} OCR block ${blockIndex + 1} is invalid.`);
      }
      requireString(block.text, `Page ${expectedNumber} OCR text`);
      requireFiniteRange(block.confidence, `Page ${expectedNumber} OCR score`, 0, 1);
      if (block.confidenceMeaning !== "Vision normalized recognition score; not a probability or calibrated engineering confidence." ||
          block.boundingBoxOrigin !== "bottom-left; normalized to rendered page image") {
        throw new TypeError(`Page ${expectedNumber} OCR score or box semantics are missing.`);
      }
      const box = block.boundingBoxNormalized;
      for (const key of ["x", "y", "width", "height"]) requireFiniteRange(box[key], `Page ${expectedNumber} OCR box ${key}`, 0, 1);
      if (box.x + box.width > 1.000001 || box.y + box.height > 1.000001) {
        throw new RangeError(`Page ${expectedNumber} OCR bounding box falls outside its page.`);
      }
    }
  }
  return record;
}

export function parseDocumentCandidateRecord(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > DOCUMENT_REVIEW_LIMITS.recordCharacters) {
    throw new RangeError(`Candidate record must contain between 1 and ${DOCUMENT_REVIEW_LIMITS.recordCharacters} characters.`);
  }
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw new SyntaxError("Candidate record is not valid JSON.");
  }
  return validateDocumentCandidateRecord(record);
}

export function isDocumentPageDecisionValid(page, draft) {
  if (!isRecord(page) || !isRecord(draft) || typeof page.extractedTextCandidate !== "string") return false;
  const hasCandidateText = page.extractedTextCandidate.trim().length > 0;
  if (typeof draft.correctedText !== "string") return false;
  if (draft.decision === "matches-source") return hasCandidateText && draft.correctedText.length === 0;
  if (draft.decision === "corrected") {
    return hasCandidateText && draft.correctedText.trim().length > 0 &&
      draft.correctedText.length <= DOCUMENT_REVIEW_LIMITS.correctedTextCharacters &&
      draft.correctedText !== page.extractedTextCandidate;
  }
  if (draft.decision === "no-text-to-review") return !hasCandidateText && draft.correctedText.length === 0;
  return false;
}

export function matchesRecordedDocumentPageReview(review, draft) {
  return isRecord(review) && isRecord(draft) && review.decision === draft.decision &&
    (review.correctedText ?? "") === draft.correctedText &&
    (review.reviewerNote ?? "") === draft.reviewerNote;
}

export function createDocumentReviewRecord({
  record,
  recordFileName,
  recordFileSha256,
  sourcePdfFileName,
  sourcePdfSha256,
  pageReviews,
  reviewerAttestation,
  createdAt = new Date().toISOString(),
}) {
  validateDocumentCandidateRecord(record);
  requireString(recordFileName, "Candidate record filename", { nonEmpty: true, maxLength: 255 });
  requireString(sourcePdfFileName, "Source PDF filename", { nonEmpty: true, maxLength: 255 });
  requireHash(recordFileSha256, "Candidate record fingerprint");
  requireHash(sourcePdfSha256, "Source PDF fingerprint");
  if (sourcePdfSha256 !== record.document.sourceContentSha256) {
    throw new TypeError("Selected PDF does not match the source PDF fingerprint in the candidate record.");
  }
  if (reviewerAttestation !== true) {
    throw new TypeError("Confirm that the selected source PDF was reviewed and the review record may be retained locally.");
  }
  if (!Array.isArray(pageReviews) || pageReviews.length !== record.document.pageCount) {
    throw new TypeError("Every source page must have one review decision.");
  }
  const pages = pageReviews.map((review, index) => {
    const sourcePage = record.pages[index];
    if (!isRecord(review) || review.pageNumber !== sourcePage.pageNumber || !reviewDecisions.has(review.decision)) {
      throw new TypeError(`Page ${index + 1} must have a supported review decision.`);
    }
    const reviewerNote = review.reviewerNote ?? "";
    requireString(reviewerNote, `Page ${index + 1} reviewer note`, { maxLength: DOCUMENT_REVIEW_LIMITS.reviewerNoteCharacters });
    const correctedText = review.correctedText ?? "";
    requireString(correctedText, `Page ${index + 1} corrected text`, { maxLength: DOCUMENT_REVIEW_LIMITS.correctedTextCharacters });
    if (review.decision === "matches-source" && sourcePage.extractedTextCandidate.trim().length === 0) {
      throw new TypeError(`Page ${index + 1} has no candidate text to compare.`);
    }
    if (review.decision === "corrected" &&
        (correctedText.trim().length === 0 || correctedText === sourcePage.extractedTextCandidate)) {
      throw new TypeError(`Page ${index + 1} correction must be non-empty and differ from the candidate transcript.`);
    }
    if (review.decision === "no-text-to-review" && sourcePage.extractedTextCandidate.trim().length > 0) {
      throw new TypeError(`Page ${index + 1} contains candidate text; choose a text review decision.`);
    }
    if (review.decision !== "corrected" && correctedText.length > 0) {
      throw new TypeError(`Page ${index + 1} has correction text without a corrected decision.`);
    }
    const reviewedAt = review.reviewedAt;
    if (typeof reviewedAt !== "string" || !Number.isFinite(Date.parse(reviewedAt))) {
      throw new TypeError(`Page ${index + 1} has an invalid review timestamp.`);
    }
    return {
      pageNumber: sourcePage.pageNumber,
      sourceAnchor: { ...sourcePage.sourceAnchor },
      transcriptDecision: review.decision,
      correctedText: review.decision === "corrected" ? correctedText : null,
      reviewerNote: reviewerNote || null,
      reviewedAt,
      reviewerClaimsVerified: false,
    };
  });

  const reviewRecord = {
    format: DOCUMENT_REVIEW_FORMAT,
    schemaVersion: 1,
    sourceRecord: {
      recordFileName,
      recordFileSha256,
      sourceDocumentName: record.document.sourceDocument,
      sourcePdfFileName,
      sourcePdfSha256,
    },
    reviewStatus: "completed-user-review",
    reviewerAttestation: {
      sourcePdfMatchedCandidateFingerprint: true,
      pagesComparedAgainstSelectedPdf: true,
      authorizationClaim: "user-attested; reviewer identity and legal authority are not independently verified",
    },
    reviewerClaimsVerified: false,
    createdAt,
    pages,
    limitations: [
      "Page decisions are user attestations; the application does not authenticate reviewer identity or legal authority.",
      "This sidecar reviews text only; it does not verify coordinates, geometry, dimensions, datum, topology, or infrastructure status.",
      "Corrections are stored separately and do not modify the original source-document candidate record or PDF.",
    ],
  };
  const serialized = JSON.stringify(reviewRecord);
  if (serialized.length > DOCUMENT_REVIEW_LIMITS.reviewJsonCharacters) {
    throw new RangeError(`Review record exceeds the ${DOCUMENT_REVIEW_LIMITS.reviewJsonCharacters} character export limit.`);
  }
  return reviewRecord;
}
