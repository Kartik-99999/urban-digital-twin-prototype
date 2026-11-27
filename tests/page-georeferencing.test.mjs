import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyPageGeotransform,
  fitPageAffineGeoreference,
  invertPageGeotransform,
} from '../src/page-georeferencing.js';

const candidateSchema = JSON.parse(readFileSync(
  new URL('../docs/schemas/page-georeference-candidate.schema.json', import.meta.url),
  'utf8',
));

const sourcePage = {
  pageNumber: 3,
  widthPx: 1000,
  heightPx: 800,
  sourcePdfSha256: `sha256:${'a'.repeat(64)}`,
  pageRasterSha256: `sha256:${'b'.repeat(64)}`,
  rasterization: {
    engine: 'synthetic page rasterizer',
    engineVersion: '1.0',
    pageBox: 'media-box',
    dpi: 144,
    rotationDegrees: 0,
  },
};

const targetReference = {
  kind: 'projected',
  horizontalCrs: 'EPSG:32644',
  units: 'm',
  axisOrder: ['easting', 'northing'],
};

const knownTransform = [500000, 2, 0.5, 4200000, -0.25, -3];

function controlPoint(id, x, y, noiseX = 0, noiseY = 0) {
  const coordinate = applyPageGeotransform(knownTransform, { x, y });
  return {
    id,
    reference: `synthetic control ${id}`,
    pixel: { x, y },
    coordinate: { x: coordinate.x + noiseX, y: coordinate.y + noiseY },
  };
}

function fit(controlPoints) {
  return fitPageAffineGeoreference({
    sourcePage,
    targetReference,
    controlPoints,
    createdAt: '2026-11-27T12:00:00Z',
  });
}

test('affine georeference fits a rotated/sheared transform, retains PDF provenance, and round-trips pixels', () => {
  const points = [
    controlPoint('a', 10, 20),
    controlPoint('b', 950, 15),
    controlPoint('c', 20, 770),
    controlPoint('d', 940, 760),
    controlPoint('e', 480, 390),
  ];
  const result = fit(points);
  assert.equal(result.status, 'candidate-needs-human-review');
  assert.equal(result.sourcePage.sourcePdfSha256, sourcePage.sourcePdfSha256);
  assert.equal(result.sourcePage.pageRasterSha256, sourcePage.pageRasterSha256);
  assert.equal(result.sourcePage.rasterization.metadataClaimsVerified, false);
  assert.equal(result.targetReference.metadataClaimsVerified, false);
  assert.deepEqual(Object.keys(result).sort(), Object.keys(candidateSchema.properties).sort());
  assert.deepEqual([...candidateSchema.required].sort(), Object.keys(result).sort());
  assert.deepEqual(Object.keys(result.sourcePage).sort(), Object.keys(candidateSchema.properties.sourcePage.properties).sort());
  assert.deepEqual([...candidateSchema.properties.sourcePage.required].sort(), Object.keys(result.sourcePage).sort());
  assert.deepEqual(
    Object.keys(result.sourcePage.rasterization).sort(),
    Object.keys(candidateSchema.properties.sourcePage.properties.rasterization.properties).sort(),
  );
  assert.deepEqual(
    [...candidateSchema.properties.sourcePage.properties.rasterization.required].sort(),
    Object.keys(result.sourcePage.rasterization).sort(),
  );
  assert.deepEqual(Object.keys(result.provenance).sort(), Object.keys(candidateSchema.properties.provenance.properties).sort());
  assert.deepEqual([...candidateSchema.properties.provenance.required].sort(), Object.keys(result.provenance).sort());
  assert.equal(result.targetReference.horizontalCrs, 'EPSG:32644');
  assert.deepEqual(result.geotransform.map((value, index) => Math.abs(value - knownTransform[index]) < 1e-7), [true, true, true, true, true, true]);
  assert.ok(result.diagnostics.rmsControlResidual < 1e-7);
  assert.equal(result.diagnostics.degreesOfFreedom, 4);
  assert.equal(result.provenance.assetPromotionAllowed, false);
  assert.equal(result.provenance.verticalDatum, null);
  assert.equal(result.provenance.sourcePageRasterMatchesPdfAttested, false);
  assert.equal(result.provenance.localGeoreferencingAuthorizedAttested, false);
  assert.equal(result.provenance.authorizationAttestedAt, null);

  const pixel = { x: 347.5, y: 612.25 };
  const coordinate = applyPageGeotransform(result.geotransform, pixel);
  const restoredPixel = invertPageGeotransform(result.geotransform, coordinate);
  assert.ok(Math.abs(restoredPixel.x - pixel.x) < 1e-9);
  assert.ok(Math.abs(restoredPixel.y - pixel.y) < 1e-9);
});

test('least-squares fit retains control residuals and clearly marks them as fit diagnostics', () => {
  const result = fit([
    controlPoint('a', 10, 10, 0.2, -0.4),
    controlPoint('b', 990, 10, -0.3, 0.1),
    controlPoint('c', 10, 790, 0.4, 0.2),
    controlPoint('d', 990, 790, -0.1, -0.2),
    controlPoint('e', 500, 400, 3, -2),
  ]);
  assert.ok(result.diagnostics.rmsControlResidual > 0);
  assert.ok(result.diagnostics.maximumControlResidual >= result.diagnostics.rmsControlResidual);
  assert.equal(result.diagnostics.independentCheckPoints, 0);
  assert.match(result.diagnostics.residualMeaning, /not independent positional-accuracy/);
  assert.ok(result.controlPoints.every((point) => Number.isFinite(point.residual.residualDistance)));
});

test('georeferencing rejects residual diagnostics that cannot be represented as finite JSON numbers', () => {
  assert.throws(() => fit([
    controlPoint('a', 10, 10, 1e156),
    controlPoint('b', 990, 10, 0, 1e156),
    controlPoint('c', 10, 790),
    controlPoint('d', 990, 790),
    controlPoint('e', 500, 400),
    controlPoint('f', 500, 10),
  ]), /residual diagnostics exceed the finite numeric range/);
});

test('three non-collinear points fit but disclose that residuals cannot test fit quality', () => {
  const result = fit([
    controlPoint('a', 0, 0),
    controlPoint('b', 1000, 0),
    controlPoint('c', 0, 800),
  ]);
  assert.equal(result.diagnostics.degreesOfFreedom, 0);
  assert.match(result.diagnostics.residualMeaning, /zero residual degrees of freedom/);
});

test('georeferencing rejects collinear points, collapsed target geometry, and invalid page bounds', () => {
  assert.throws(() => fit([
    controlPoint('a', 0, 0),
    controlPoint('b', 200, 200),
    controlPoint('c', 400, 400),
    controlPoint('d', 600, 600),
  ]), /collinear/);

  const collapsed = [
    { id: 'a', reference: 'A', pixel: { x: 0, y: 0 }, coordinate: { x: 0, y: 0 } },
    { id: 'b', reference: 'B', pixel: { x: 1000, y: 0 }, coordinate: { x: 1, y: 2 } },
    { id: 'c', reference: 'C', pixel: { x: 0, y: 800 }, coordinate: { x: 2, y: 4 } },
    { id: 'd', reference: 'D', pixel: { x: 1000, y: 800 }, coordinate: { x: 3, y: 6 } },
  ];
  assert.throws(() => fit(collapsed), /collapses the page to a line/);
  assert.throws(() => fit([controlPoint('a', 0, 0), controlPoint('b', 1000, 0), controlPoint('c', 1200, 400)]), /page bounds/);
});

test('georeferencing requires a fingerprint, projected CRS, explicit axes, consistent IDs, and supported units', () => {
  assert.throws(() => fitPageAffineGeoreference({
    sourcePage: { ...sourcePage, sourcePdfSha256: 'missing' },
    targetReference,
    controlPoints: [controlPoint('a', 0, 0), controlPoint('b', 1000, 0), controlPoint('c', 0, 800)],
  }), /SHA-256/);
  assert.throws(() => fitPageAffineGeoreference({
    sourcePage: { ...sourcePage, pageRasterSha256: 'missing' },
    targetReference,
    controlPoints: [controlPoint('a', 0, 0), controlPoint('b', 1000, 0), controlPoint('c', 0, 800)],
  }), /exact raster/);
  assert.throws(() => fitPageAffineGeoreference({
    sourcePage: { ...sourcePage, rasterization: { ...sourcePage.rasterization, rotationDegrees: 45 } },
    targetReference,
    controlPoints: [controlPoint('a', 0, 0), controlPoint('b', 1000, 0), controlPoint('c', 0, 800)],
  }), /rotationDegrees/);
  assert.throws(() => fitPageAffineGeoreference({
    sourcePage: { ...sourcePage, rasterization: { ...sourcePage.rasterization, dpi: 0 } },
    targetReference,
    controlPoints: [controlPoint('a', 0, 0), controlPoint('b', 1000, 0), controlPoint('c', 0, 800)],
  }), /dpi/);
  assert.throws(() => fitPageAffineGeoreference({
    sourcePage,
    targetReference: { ...targetReference, kind: 'geographic' },
    controlPoints: [controlPoint('a', 0, 0), controlPoint('b', 1000, 0), controlPoint('c', 0, 800)],
  }), /projected/);
  assert.throws(() => fitPageAffineGeoreference({
    sourcePage,
    targetReference: { ...targetReference, axisOrder: ['x', 'x'] },
    controlPoints: [controlPoint('a', 0, 0), controlPoint('b', 1000, 0), controlPoint('c', 0, 800)],
  }), /distinct/);
  assert.throws(() => fitPageAffineGeoreference({
    sourcePage,
    targetReference: { ...targetReference, units: 'degrees' },
    controlPoints: [controlPoint('a', 0, 0), controlPoint('b', 1000, 0), controlPoint('c', 0, 800)],
  }), /units/);
  assert.throws(() => fit([
    controlPoint('same', 0, 0),
    controlPoint('same', 1000, 0),
    controlPoint('other', 0, 800),
  ]), /Duplicate control point ID/);
});

test('georeference candidate records the local processing attestation without treating it as verification', () => {
  const attestationTime = '2026-11-27T13:00:00Z';
  const result = fitPageAffineGeoreference({
    sourcePage,
    targetReference,
    controlPoints: [controlPoint('a', 0, 0), controlPoint('b', 1000, 0), controlPoint('c', 0, 800)],
    authorizationAttestation: {
      rasterMatchesPdf: true,
      localGeoreferencingAuthorized: true,
      recordedAt: attestationTime,
    },
    createdAt: '2026-11-27T13:00:01Z',
  });
  assert.equal(result.provenance.sourcePageRasterMatchesPdfAttested, true);
  assert.equal(result.provenance.localGeoreferencingAuthorizedAttested, true);
  assert.equal(result.provenance.authorizationAttestedAt, attestationTime);
  assert.equal(result.provenance.sourceRightsVerified, false);
  assert.equal(result.provenance.assetPromotionAllowed, false);
  assert.throws(() => fitPageAffineGeoreference({
    sourcePage,
    targetReference,
    controlPoints: [controlPoint('a', 0, 0), controlPoint('b', 1000, 0), controlPoint('c', 0, 800)],
    authorizationAttestation: { rasterMatchesPdf: true, localGeoreferencingAuthorized: false, recordedAt: attestationTime },
  }), /must confirm the raster\/PDF page match/);
});
