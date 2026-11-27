# Page-map affine georeferencing

**Status:** a tested affine calculation module and browser control-point workflow create a provenance-bearing candidate from a user-selected page raster. The UI is implemented but has not been browser-verified. It does not render the PDF into a raster, reproject coordinates, export a georeferenced raster, or promote a candidate to an infrastructure layer.

`src/page-georeferencing.js` fits a 2D affine mapping between continuous PDF page pixel/line coordinates and user-supplied projected coordinates. The six coefficients follow GDAL's order:

```text
X = originX + pixelX × pixel + lineX × line
Y = originY + pixelY × pixel + lineY × line
```

Pixel origin is the upper-left page edge; `x` increases rightward and `y` downward. Pixel coordinates span `[0,width] × [0,height]`, consistent with GDAL's pixel/line geotransform convention. The document-review UI carries forward the SHA-256 of the PDF whose bytes were fingerprint-matched against the candidate record. The user supplies a separately rendered PNG/JPEG/WebP page image; its SHA-256 and dimensions are computed from the exact local image bytes used for control selection. The renderer, version, page box, DPI, rotation, page-image correspondence, CRS, datum, axis, license, and control-point claims remain unverified. The image is decoded locally with file, dimension, and pixel-count limits, previewed on a canvas, and cleared when the reviewed page changes or the document review closes. No upload or persistent storage is used.

Open “Register this page to projected coordinates” within the fingerprint-matched PDF review. Select the raster, enter projected CRS/units/axis labels and declared rasterization settings, then click the image to fill pixel x/y and add at least three named control points with known projected coordinates. An explicit checkbox records the user's claim that the image corresponds to this PDF page and local processing is authorized. The fit button exports a JSON candidate; it never creates a map layer.

## Fitting and diagnostics

- Requires at least three unique, non-collinear control points on one PDF page. A three-point fit has zero residual degrees of freedom and is explicitly marked as unable to assess fit quality.
- Uses equal-weight least squares for larger control-point sets; it performs no outlier rejection.
- Rejects near-collinear page controls and a target transform that collapses the page to a line.
- Records per-control-point residuals, RMS residual, maximum residual, and degrees of freedom in the declared coordinate units.
- These are fit residuals against the points used to estimate the transform. They are not independent positional-accuracy estimates. Independent check points and qualified source coordinates are still required.
- Requires a user-supplied projected CRS and supported linear units (`m`, `ft`, or `US survey ft`). It does not reproject coordinates. Axis order must be supplied explicitly because CRS authority order and GIS data order can differ.
- Always labels the output `candidate-needs-human-review`; it leaves vertical datum unknown and disables asset promotion.
- The recorded attestation covers only the user's page-match and local-processing authorization claims. It does not independently verify rights or source identity.

The implementation follows the affine pixel/line mapping described in [GDAL's geotransform tutorial](https://gdal.org/en/stable/tutorials/geotransforms_tut.html). GDAL also notes that GCPs and affine transforms are distinct metadata forms and that CRS axis ordering can vary; see its [raster data model](https://gdal.org/en/stable/user/raster_data_model.html) and [OSR axis-order discussion](https://gdal.org/en/stable/tutorials/osr_api_tut.html).

## Verification boundary

Tests cover a rotated/sheared transform, residual retention, an exact three-point fit, inverse round trips, collinear and singular controls, page bounds, CRS/unit requirements, axis order, duplicate IDs, PDF/raster fingerprints, schema shape, recorded attestation semantics, and mapping responsive canvas pointer coordinates back to original raster pixels. They establish the math and pure helper behavior on synthetic fixtures only. Browser file decoding, canvas rendering, page changes, user interaction, and download behavior have not been exercised. No source document or real control point was used.

The versioned output shape is [`schemas/page-georeference-candidate.schema.json`](schemas/page-georeference-candidate.schema.json). Remaining work includes browser acceptance, explicit coordinate-source recording, independent check points, residual visualization, CRS definition/reprojection, and a separately reviewed georeferenced layer candidate.
