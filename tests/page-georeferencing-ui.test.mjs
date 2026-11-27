import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  canvasPointerToPixel,
  initializePageGeoreferencingUI,
  PAGE_RASTER_LIMITS,
} from '../src/page-georeferencing-ui.js';

test('maps responsive canvas pointer coordinates to original raster pixels', () => {
  assert.deepEqual(canvasPointerToPixel({
    clientX: 160,
    clientY: 120,
    rect: { left: 10, top: 20, width: 300, height: 200 },
    widthPx: 3000,
    heightPx: 2000,
  }), { x: 1500, y: 1000 });
});

test('maps canvas edges exactly and ignores clicks outside the raster', () => {
  const rect = { left: 100, top: 50, width: 200, height: 100 };
  assert.deepEqual(canvasPointerToPixel({ clientX: 100, clientY: 50, rect, widthPx: 600, heightPx: 300 }), { x: 0, y: 0 });
  assert.deepEqual(canvasPointerToPixel({ clientX: 300, clientY: 150, rect, widthPx: 600, heightPx: 300 }), { x: 600, y: 300 });
  assert.equal(canvasPointerToPixel({ clientX: 99, clientY: 50, rect, widthPx: 600, heightPx: 300 }), null);
});

test('rejects invalid canvas geometry and raster dimensions', () => {
  assert.throws(() => canvasPointerToPixel({
    clientX: 10,
    clientY: 10,
    rect: { left: 0, top: 0, width: 0, height: 10 },
    widthPx: 100,
    heightPx: 100,
  }), /positive size/);
  assert.throws(() => canvasPointerToPixel({
    clientX: 10,
    clientY: 10,
    rect: { left: 0, top: 0, width: 10, height: 10 },
    widthPx: 1.5,
    heightPx: 100,
  }), /positive integers/);
});

test('local page raster limits bound decode and preview allocation', () => {
  assert.equal(PAGE_RASTER_LIMITS.fileBytes, 40 * 1024 * 1024);
  assert.equal(PAGE_RASTER_LIMITS.pixels, 25_000_000);
  assert.equal(PAGE_RASTER_LIMITS.dimension, 20_000);
  assert.equal(PAGE_RASTER_LIMITS.previewDimension, 2_200);
});

class FakeElement extends EventTarget {
  constructor(id, ownerDocument) {
    super();
    this.id = id;
    this.ownerDocument = ownerDocument;
    this.value = '';
    this.textContent = '';
    this.disabled = false;
    this.hidden = false;
    this.checked = false;
    this.children = [];
    this.attributes = {};
    this.width = 0;
    this.height = 0;
  }
  replaceChildren(...children) { this.children = children; }
  append(...children) { this.children.push(...children); }
  setAttribute(name, value) { this.attributes[name] = value; }
  getContext() {
    return {
      drawImage() {},
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
    };
  }
  getBoundingClientRect() { return { left: 10, top: 20, width: 102, height: 82 }; }
}

function dispatch(target, type, properties = {}) {
  const event = new Event(type);
  for (const [key, value] of Object.entries(properties)) Object.defineProperty(event, key, { value });
  target.dispatchEvent(event);
}

async function flushAsyncHandlers() {
  for (let index = 0; index < 8; index += 1) await new Promise((resolve) => setImmediate(resolve));
}

test('controller loads a local raster, fits an attested candidate, and clears state on page change', async () => {
  const ids = [
    'pageGeoreferenceRaster', 'pageGeoreferenceCanvas', 'pageGeoreferenceRasterStatus', 'pageGeoreferenceStatus',
    'pageGeoreferenceControlList', 'addPageGeoreferenceControl', 'exportPageGeoreference', 'pageGeoreferenceAttestation',
    'pageGeoreferenceCrs', 'pageGeoreferenceUnits', 'pageGeoreferenceAxis1', 'pageGeoreferenceAxis2',
    'pageGeoreferenceEngine', 'pageGeoreferenceEngineVersion', 'pageGeoreferencePageBox', 'pageGeoreferenceDpi',
    'pageGeoreferenceRotation', 'pageGeoreferenceReference', 'pageGeoreferencePixelX', 'pageGeoreferencePixelY',
    'pageGeoreferenceCoordinateX', 'pageGeoreferenceCoordinateY', 'pageGeoreferenceAxis1Label', 'pageGeoreferenceAxis2Label',
  ];
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const id of ids) assert.match(html, new RegExp(`\\bid=["']${id}["']`), `index.html must contain #${id}`);
  const ownerDocument = {
    createElement: (id) => new FakeElement(id, ownerDocument),
    defaultView: { getComputedStyle: () => ({ borderLeftWidth: '1px', borderRightWidth: '1px', borderTopWidth: '1px', borderBottomWidth: '1px' }) },
  };
  const elements = new Map(ids.map((id) => [id, new FakeElement(id, ownerDocument)]));
  const root = { ownerDocument, querySelector: (selector) => elements.get(selector.slice(1)) };
  const get = (id) => elements.get(id);
  get('pageGeoreferenceCrs').value = 'EPSG:32644';
  get('pageGeoreferenceUnits').value = 'm';
  get('pageGeoreferenceAxis1').value = 'easting';
  get('pageGeoreferenceAxis2').value = 'northing';
  get('pageGeoreferenceEngine').value = 'test rasterizer';
  get('pageGeoreferenceEngineVersion').value = '1';
  get('pageGeoreferencePageBox').value = 'media-box';
  get('pageGeoreferenceDpi').value = '300';
  get('pageGeoreferenceRotation').value = '0';

  const downloads = [];
  const controller = initializePageGeoreferencingUI({
    root,
    hashBytes: async () => `sha256:${'b'.repeat(64)}`,
    downloadText: (...args) => downloads.push(args),
  });
  const originalCreateImageBitmap = globalThis.createImageBitmap;
  let bitmapClosed = false;
  globalThis.createImageBitmap = async () => ({ width: 100, height: 80, close: () => { bitmapClosed = true; } });
  try {
    controller.updatePageContext({ pageNumber: 2, sourcePdfSha256: `sha256:${'a'.repeat(64)}` });
    const rasterInput = get('pageGeoreferenceRaster');
    rasterInput.files = [{ size: 128, type: 'image/png', arrayBuffer: async () => new ArrayBuffer(128) }];
    dispatch(rasterInput, 'change');
    await flushAsyncHandlers();
    assert.equal(get('pageGeoreferenceCanvas').hidden, false);
    assert.match(get('pageGeoreferenceRasterStatus').textContent, /100 × 80 px/);

    dispatch(get('pageGeoreferenceCanvas'), 'click', { clientX: 11, clientY: 21 });
    assert.equal(get('pageGeoreferencePixelX').value, '0.00');
    assert.equal(get('pageGeoreferencePixelY').value, '0.00');
    const points = [
      { reference: 'upper-left', pixel: [0, 0], coordinate: [500000, 4200000] },
      { reference: 'upper-right', pixel: [100, 0], coordinate: [500100, 4200000] },
      { reference: 'lower-left', pixel: [0, 80], coordinate: [500000, 4199920] },
    ];
    for (const point of points) {
      get('pageGeoreferenceReference').value = point.reference;
      get('pageGeoreferencePixelX').value = String(point.pixel[0]);
      get('pageGeoreferencePixelY').value = String(point.pixel[1]);
      get('pageGeoreferenceCoordinateX').value = String(point.coordinate[0]);
      get('pageGeoreferenceCoordinateY').value = String(point.coordinate[1]);
      dispatch(get('addPageGeoreferenceControl'), 'click');
    }
    get('pageGeoreferenceAttestation').checked = true;
    dispatch(get('pageGeoreferenceAttestation'), 'change');
    assert.equal(get('exportPageGeoreference').disabled, false);
    dispatch(get('exportPageGeoreference'), 'click');
    assert.equal(downloads.length, 1);
    const candidate = JSON.parse(downloads[0][1]);
    assert.equal(candidate.sourcePage.pageNumber, 2);
    assert.equal(candidate.sourcePage.sourcePdfSha256, `sha256:${'a'.repeat(64)}`);
    assert.equal(candidate.sourcePage.pageRasterSha256, `sha256:${'b'.repeat(64)}`);
    assert.equal(candidate.provenance.localGeoreferencingAuthorizedAttested, true);
    assert.equal(candidate.provenance.assetPromotionAllowed, false);

    controller.updatePageContext({ pageNumber: 3, sourcePdfSha256: `sha256:${'a'.repeat(64)}` });
    assert.equal(bitmapClosed, true);
    assert.equal(get('pageGeoreferenceCanvas').hidden, true);
    assert.equal(get('pageGeoreferenceControlList').children.length, 0);
    assert.equal(get('pageGeoreferenceAttestation').checked, false);
    assert.equal(get('exportPageGeoreference').disabled, true);
  } finally {
    if (originalCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = originalCreateImageBitmap;
  }
});
