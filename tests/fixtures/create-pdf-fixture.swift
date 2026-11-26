#!/usr/bin/env swift
// Creates a throwaway PDF used only by the local PDF intake smoke test.

import CoreGraphics
import CoreText
import Foundation

private func drawText(_ text: String, at point: CGPoint, size: CGFloat, in context: CGContext) {
    let font = CTFontCreateWithName("Helvetica" as CFString, size, nil)
    let attributes: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 0.05, alpha: 1),
    ]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
    context.textPosition = point
    CTLineDraw(line, context)
}

private func makeRasterText() -> CGImage {
    let width = 1600
    let height = 600
    let context = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.setFillColor(CGColor(gray: 1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    drawText("SYNTHETIC OCR DRAIN 42", at: CGPoint(x: 100, y: 260), size: 104, in: context)
    return context.makeImage()!
}

guard CommandLine.arguments.count == 2 else {
    fputs("Usage: create-pdf-fixture.swift OUTPUT.pdf\n", stderr)
    exit(2)
}

let outputURL = URL(fileURLWithPath: CommandLine.arguments[1])
let pdfData = NSMutableData()
guard let consumer = CGDataConsumer(data: pdfData as CFMutableData) else {
    fatalError("Could not create PDF data consumer")
}
var mediaBox = CGRect(x: 0, y: 0, width: 612, height: 792)
guard let pdf = CGContext(consumer: consumer, mediaBox: &mediaBox, nil) else {
    fatalError("Could not create synthetic PDF context")
}

pdf.beginPDFPage(nil)
pdf.setFillColor(CGColor(gray: 1, alpha: 1))
pdf.fill(mediaBox)
drawText("SYNTHETIC TEXT LAYER ROAD 17", at: CGPoint(x: 64, y: 680), size: 30, in: pdf)
pdf.endPDFPage()

pdf.beginPDFPage(nil)
pdf.setFillColor(CGColor(gray: 1, alpha: 1))
pdf.fill(mediaBox)
pdf.draw(makeRasterText(), in: CGRect(x: 34, y: 295, width: 544, height: 204))
pdf.endPDFPage()
pdf.closePDF()

try (pdfData as Data).write(to: outputURL, options: .atomic)
