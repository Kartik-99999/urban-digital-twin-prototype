#!/usr/bin/env swift
// Local macOS PDF text/OCR intake. This creates candidate text records only;
// it does not extract, georeference, verify, or promote infrastructure assets.

import AppKit
import CryptoKit
import CoreML
import Foundation
import PDFKit
import Vision

private let maximumPDFBytes = 100 * 1024 * 1024
private let maximumPages = 500
private let maximumRenderedDimension = 4096.0
private let maximumDeclaredAccuracyMeters = 1_000_000.0
private let assetCategories: Set<String> = [
    "unclassified", "buildings", "roads", "drainage", "sewer", "water-supply",
    "electricity", "telecommunications", "land-use", "terrain", "other",
]

private enum ExtractionMode: String {
    case automatic = "auto"
    case textLayer = "text"
    case ocr
}

private struct Options {
    var input: URL?
    var output: URL?
    var sourceName: String?
    var license: String?
    var sourceDate: String?
    var sourceURL: String?
    var sourceLocation: String?
    var assetCategory = "unclassified"
    var positionalAccuracyMeters: Double?
    var positionalAccuracyBasis: String?
    var mode = ExtractionMode.automatic
    var languages = ["en-US"]
    var confirmedAuthorized = false
    var overwrite = false
}

private struct OCRBlock {
    let text: String
    let confidence: Double
    let boundingBox: [String: Double]
}

private struct PageExtraction {
    let pageNumber: Int
    let pageLabel: String
    let method: String
    let nativeText: String
    let extractedText: String
    let ocrBlocks: [OCRBlock]
}

private func jsonValue<T>(_ value: T?) -> Any {
    guard let value else { return NSNull() }
    return value
}

private func fail(_ message: String, code: Int32 = 2) -> Never {
    FileHandle.standardError.write(Data("PDF intake error: \(message)\n".utf8))
    exit(code)
}

private func usage() -> String {
    """
    Usage:
      swift scripts/ingest-authorized-pdf.swift --input FILE.pdf --output RECORD.json \
        --source NAME --license LICENSE --confirm-authorized-for-local-processing [options]

    Required:
      --input PATH              Authorized local PDF. Source bytes are read locally.
      --output PATH             New JSON candidate record; existing files are not replaced.
      --source NAME              User-supplied publisher, custodian, or source label.
      --license TEXT             User-supplied license or written-authorization reference.
      --confirm-authorized-for-local-processing
                                 Record the user's authorization attestation. Claims are not verified.

    Optional:
      --source-date YYYY-MM-DD  Publication/survey date; never inferred from document content.
      --source-url URL          Source page or document URL.
      --location LABEL          User-supplied geographic label.
      --asset-category VALUE   unclassified, buildings, roads, drainage, sewer,
                                 water-supply, electricity, telecommunications, land-use,
                                 terrain, other
      --accuracy-m METERS      Declared horizontal positional accuracy, if known.
      --accuracy-basis TEXT    Basis for the declared accuracy.
      --mode auto|text|ocr     Auto uses a PDF text layer when present; otherwise OCR.
      --languages CODES        Comma-separated Vision language codes (default: en-US).
      --overwrite              Replace the requested output JSON file.
      --help                    Show this help.

    OCR availability depends on this Mac's Vision framework and installed recognition languages.
    The output contains extracted document text and can itself be sensitive. It remains local.
    """
}

private func parseOptions(_ arguments: [String]) throws -> Options {
    var options = Options()
    var index = 0

    func nextValue(for flag: String) throws -> String {
        guard index + 1 < arguments.count, !arguments[index + 1].hasPrefix("--") else {
            throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "\(flag) requires a value."])
        }
        index += 1
        return arguments[index]
    }

    while index < arguments.count {
        let flag = arguments[index]
        switch flag {
        case "--help", "-h":
            print(usage())
            exit(0)
        case "--input":
            options.input = URL(fileURLWithPath: try nextValue(for: flag)).standardizedFileURL
        case "--output":
            options.output = URL(fileURLWithPath: try nextValue(for: flag)).standardizedFileURL
        case "--source":
            options.sourceName = try nextValue(for: flag)
        case "--license":
            options.license = try nextValue(for: flag)
        case "--source-date":
            options.sourceDate = try nextValue(for: flag)
        case "--source-url":
            options.sourceURL = try nextValue(for: flag)
        case "--location":
            options.sourceLocation = try nextValue(for: flag)
        case "--asset-category":
            options.assetCategory = try nextValue(for: flag)
        case "--accuracy-m":
            let value = try nextValue(for: flag)
            guard let accuracy = Double(value), accuracy.isFinite,
                  accuracy >= 0, accuracy <= maximumDeclaredAccuracyMeters else {
                throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "--accuracy-m must be between 0 and \(Int(maximumDeclaredAccuracyMeters)) metres."])
            }
            options.positionalAccuracyMeters = accuracy
        case "--accuracy-basis":
            options.positionalAccuracyBasis = try nextValue(for: flag)
        case "--mode":
            let value = try nextValue(for: flag)
            guard let mode = ExtractionMode(rawValue: value) else {
                throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "--mode must be auto, text, or ocr."])
            }
            options.mode = mode
        case "--languages":
            let values = try nextValue(for: flag).split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            guard !values.isEmpty, values.allSatisfy({ !$0.isEmpty }) else {
                throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "--languages must contain one or more comma-separated Vision language codes."])
            }
            options.languages = values
        case "--confirm-authorized-for-local-processing":
            options.confirmedAuthorized = true
        case "--overwrite":
            options.overwrite = true
        default:
            throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "Unknown option: \(flag)"])
        }
        index += 1
    }

    guard let input = options.input, let output = options.output else {
        throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "--input and --output are required."])
    }
    guard input != output else {
        throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "Input and output paths must be different."])
    }
    guard let source = options.sourceName?.trimmingCharacters(in: .whitespacesAndNewlines), !source.isEmpty else {
        throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "A non-empty --source is required."])
    }
    guard let license = options.license?.trimmingCharacters(in: .whitespacesAndNewlines), !license.isEmpty else {
        throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "A non-empty --license is required."])
    }
    options.sourceName = source
    options.license = license
    guard assetCategories.contains(options.assetCategory) else {
        throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "Unsupported --asset-category value."])
    }
    guard options.confirmedAuthorized else {
        throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "Confirm that local processing is authorized. This records your attestation but does not verify legal rights."])
    }
    if let date = options.sourceDate {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .iso8601)
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.isLenient = false
        guard let parsed = formatter.date(from: date), formatter.string(from: parsed) == date else {
            throw NSError(domain: "PDFIntake", code: 1, userInfo: [NSLocalizedDescriptionKey: "--source-date must be a real date in YYYY-MM-DD format."])
        }
    }
    return options
}

private func ocrPage(_ page: PDFPage, pageNumber: Int, languages: [String]) throws -> [OCRBlock] {
    let pageRect = page.bounds(for: .mediaBox)
    guard pageRect.width > 0, pageRect.height > 0,
          pageRect.width.isFinite, pageRect.height.isFinite else {
        throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "Page \(pageNumber) has invalid dimensions."])
    }
    let scale = min(2.0, maximumRenderedDimension / max(pageRect.width, pageRect.height))
    let targetSize = NSSize(width: ceil(pageRect.width * scale), height: ceil(pageRect.height * scale))
    let image = page.thumbnail(of: targetSize, for: .mediaBox)
    var proposedRect = CGRect(origin: .zero, size: targetSize)
    guard let cgImage = image.cgImage(forProposedRect: &proposedRect, context: nil, hints: nil) else {
        throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "Could not render PDF page \(pageNumber) for OCR."])
    }

    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    // Prefer CPU when Vision exposes it. This supported-device assignment may
    // not bypass framework model-storage requirements in sandboxed processes.
    let computeDevices = try request.supportedComputeStageDevices
    guard let cpuDevice = computeDevices[.main]?.first(where: {
        if case .cpu = $0 { return true }
        return false
    }) else {
        throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "Vision does not expose CPU execution for OCR on this Mac."])
    }
    request.setComputeDevice(cpuDevice, for: .main)
    let supportedLanguages = try request.supportedRecognitionLanguages()
    let unsupported = languages.filter { !supportedLanguages.contains($0) }
    guard unsupported.isEmpty else {
        throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "Vision on this Mac does not support requested OCR language(s): \(unsupported.joined(separator: ", ")). Supported codes include: \(supportedLanguages.joined(separator: ", "))."])
    }
    request.recognitionLanguages = languages
    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try handler.perform([request])
    let observations = request.results ?? []
    let sorted = observations.sorted {
        if abs($0.boundingBox.midY - $1.boundingBox.midY) > 0.005 {
            return $0.boundingBox.midY > $1.boundingBox.midY
        }
        return $0.boundingBox.minX < $1.boundingBox.minX
    }
    return sorted.compactMap { observation in
        guard let candidate = observation.topCandidates(1).first else { return nil }
        let box = observation.boundingBox
        return OCRBlock(
            text: candidate.string,
            confidence: Double(candidate.confidence),
            boundingBox: [
                "x": Double(box.origin.x),
                "y": Double(box.origin.y),
                "width": Double(box.width),
                "height": Double(box.height),
            ]
        )
    }
}

private func extractPages(document: PDFDocument, options: Options) throws -> [PageExtraction] {
    var pages: [PageExtraction] = []
    for pageIndex in 0..<document.pageCount {
        guard let page = document.page(at: pageIndex) else {
            throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "PDFKit could not read page \(pageIndex + 1)."])
        }
        let pageNumber = pageIndex + 1
        let nativeText = page.string ?? ""
        let hasNativeText = !nativeText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let shouldOCR = options.mode == .ocr || (options.mode == .automatic && !hasNativeText)
        if shouldOCR {
            let blocks = try ocrPage(page, pageNumber: pageNumber, languages: options.languages)
            pages.append(PageExtraction(
                pageNumber: pageNumber,
                pageLabel: page.label ?? String(pageNumber),
                method: "vision-ocr",
                nativeText: nativeText,
                extractedText: blocks.map(\.text).joined(separator: "\n"),
                ocrBlocks: blocks
            ))
        } else if hasNativeText {
            pages.append(PageExtraction(
                pageNumber: pageNumber,
                pageLabel: page.label ?? String(pageNumber),
                method: "pdfkit-text-layer",
                nativeText: nativeText,
                extractedText: nativeText,
                ocrBlocks: []
            ))
        } else {
            pages.append(PageExtraction(
                pageNumber: pageNumber,
                pageLabel: page.label ?? String(pageNumber),
                method: "no-text-extracted",
                nativeText: "",
                extractedText: "",
                ocrBlocks: []
            ))
        }
    }
    return pages
}

private func pageJSON(_ page: PageExtraction) -> [String: Any] {
    let blocks: [[String: Any]] = page.ocrBlocks.map { block in
        [
            "text": block.text,
            "confidence": block.confidence,
            "confidenceMeaning": "Vision normalized recognition score; not a probability or calibrated engineering confidence.",
            "boundingBoxNormalized": block.boundingBox,
            "boundingBoxOrigin": "bottom-left; normalized to rendered page image",
        ]
    }
    return [
        "pageNumber": page.pageNumber,
        "pageLabel": page.pageLabel,
        "sourceAnchor": ["type": "pdf-page", "pageNumber": page.pageNumber, "pageLabel": page.pageLabel],
        "extractionMethod": page.method,
        "nativeTextLayer": page.nativeText,
        "extractedTextCandidate": page.extractedText,
        "ocrBlocks": blocks,
        "reviewStatus": "pending-human-review",
    ]
}

private func buildRecord(pdfData: Data, document: PDFDocument, pages: [PageExtraction], options: Options) -> [String: Any] {
    let digest = SHA256.hash(data: pdfData).map { String(format: "%02x", $0) }.joined()
    let pageMethods = Dictionary(grouping: pages, by: \.method).mapValues(\.count)
    let accuracy: [String: Any] = [
        "valueMeters": jsonValue(options.positionalAccuracyMeters),
        "status": options.positionalAccuracyMeters == nil ? "unknown-not-supplied" : "user-declared-unverified",
        "basis": jsonValue(options.positionalAccuracyBasis),
    ]
    return [
        "format": "urban-source-document-record",
        "schemaVersion": 1,
        "document": [
            "sourceDocument": options.input!.lastPathComponent,
            "sourceContentSha256": "sha256:\(digest)",
            "contentType": "application/pdf",
            "pageCount": document.pageCount,
            "sourceName": options.sourceName!,
            "sourceUrl": jsonValue(options.sourceURL),
            "licenseOrAuthorization": options.license!,
            "publicationDate": jsonValue(options.sourceDate),
            "sourceLocationLabel": jsonValue(options.sourceLocation),
            "assetCategory": options.assetCategory,
            "declaredHorizontalPositionalAccuracy": accuracy,
            "horizontalCrs": NSNull(),
            "verticalDatum": NSNull(),
            "rightsStatus": "user-attested-for-local-processing; not independently verified",
            "metadataClaimsVerified": false,
        ],
        "processing": [
            "engine": "Apple PDFKit + Vision",
            "mode": options.mode.rawValue,
            "ocrLanguagesRequested": options.languages,
            "processedAt": ISO8601DateFormatter().string(from: Date()),
            "pageExtractionMethodCounts": pageMethods,
            "humanReviewStatus": "pending-human-review",
            "dataClassification": "user-supplied-local-document",
            "limitations": [
                "Extracted text is a candidate transcript, not a verified engineering record.",
                "OCR text, confidence scores, and bounding boxes require page-by-page human review.",
                "No infrastructure assets, coordinates, dimensions, depths, topology, or georeferencing are inferred.",
                "No raster OCR image or original PDF is copied into this JSON record.",
            ],
        ],
        "pages": pages.map(pageJSON),
    ]
}

private func run() throws {
    let options = try parseOptions(Array(CommandLine.arguments.dropFirst()))
    let input = options.input!
    let output = options.output!
    guard FileManager.default.fileExists(atPath: input.path) else {
        throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "Input file does not exist."])
    }
    let attributes = try FileManager.default.attributesOfItem(atPath: input.path)
    let fileSize = (attributes[.size] as? NSNumber)?.intValue ?? 0
    guard fileSize > 0, fileSize <= maximumPDFBytes else {
        throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "PDF must be between 1 byte and \(maximumPDFBytes / 1024 / 1024) MB."])
    }
    if FileManager.default.fileExists(atPath: output.path), !options.overwrite {
        throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "Output already exists; choose another path or pass --overwrite."])
    }
    let pdfData = try Data(contentsOf: input, options: .mappedIfSafe)
    guard pdfData.starts(with: Data("%PDF-".utf8)) else {
        throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "Input does not begin with a PDF signature."])
    }
    guard let document = PDFDocument(data: pdfData) else {
        throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "PDFKit could not open the input PDF."])
    }
    guard document.pageCount > 0, document.pageCount <= maximumPages else {
        throw NSError(domain: "PDFIntake", code: 2, userInfo: [NSLocalizedDescriptionKey: "PDF must contain between 1 and \(maximumPages) pages."])
    }
    let pages = try extractPages(document: document, options: options)
    let record = buildRecord(pdfData: pdfData, document: document, pages: pages, options: options)
    guard JSONSerialization.isValidJSONObject(record) else {
        throw NSError(domain: "PDFIntake", code: 3, userInfo: [NSLocalizedDescriptionKey: "Extracted record contains values that cannot be represented as JSON."])
    }
    let json = try JSONSerialization.data(withJSONObject: record, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
    try json.write(to: output, options: .atomic)
    let methodSummary = Dictionary(grouping: pages, by: \.method).mapValues(\.count)
    print("Created local candidate record: \(output.path)")
    print("Pages: \(document.pageCount) · extraction: \(methodSummary) · review: pending-human-review")
    print("The source file was not modified or uploaded. The JSON contains extracted text; handle it under the same source access restrictions.")
}

do {
    if CommandLine.arguments.contains("--help") || CommandLine.arguments.contains("-h") {
        print(usage())
        exit(0)
    }
    try run()
} catch {
    fail(error.localizedDescription)
}
