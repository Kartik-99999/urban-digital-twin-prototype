function finite(value, label) {
  if (!Number.isFinite(value)) throw new TypeError(`${label} must be finite.`);
}

/** Return the oriented rectangle in local east/north meters. */
export function orientedExcavationFootprint({ x, y, widthM, lengthM, angleDeg = 0 }) {
  finite(x, "Excavation east coordinate");
  finite(y, "Excavation north coordinate");
  finite(widthM, "Excavation width");
  finite(lengthM, "Excavation length");
  finite(angleDeg, "Excavation orientation");
  if (widthM <= 0 || lengthM <= 0) throw new RangeError("Excavation width and length must be positive.");

  const angle = angleDeg * Math.PI / 180;
  const along = [Math.cos(angle) * lengthM / 2, Math.sin(angle) * lengthM / 2];
  const across = [-Math.sin(angle) * widthM / 2, Math.cos(angle) * widthM / 2];
  return [
    [x - along[0] - across[0], y - along[1] - across[1]],
    [x + along[0] - across[0], y + along[1] - across[1]],
    [x + along[0] + across[0], y + along[1] + across[1]],
    [x - along[0] + across[0], y - along[1] + across[1]],
  ];
}

/** Create a geometric cutaway envelope; this is rendering geometry, not a ground or soil model. */
export function createExcavationCutaway({ x, y, widthM, lengthM, depthM, angleDeg = 0 }) {
  finite(depthM, "Excavation depth");
  if (depthM <= 0) throw new RangeError("Excavation depth must be positive.");

  const footprint = orientedExcavationFootprint({ x, y, widthM, lengthM, angleDeg });
  const floor = footprint.map(([east, north]) => [east, north, -depthM]);
  const walls = footprint.map(([east, north], index) => {
    const next = (index + 1) % footprint.length;
    return [
      [east, north, 0],
      [footprint[next][0], footprint[next][1], 0],
      floor[next],
      floor[index],
    ];
  });

  return Object.freeze({
    footprint: Object.freeze(footprint.map((point) => Object.freeze(point))),
    floor: Object.freeze(floor.map((point) => Object.freeze(point))),
    walls: Object.freeze(walls.map((wall) => Object.freeze(wall.map((point) => Object.freeze(point))))),
  });
}

/** Clip one east/north segment to the oriented excavation rectangle. */
export function clipSegmentToExcavationFootprint(start, end, intervention, marginM = 0) {
  if (!Array.isArray(start) || !Array.isArray(end) || start.length < 2 || end.length < 2) {
    throw new TypeError("Line segment endpoints must contain east and north coordinates.");
  }
  start.slice(0, 2).forEach((value) => finite(value, "Line segment coordinate"));
  end.slice(0, 2).forEach((value) => finite(value, "Line segment coordinate"));
  finite(marginM, "Excavation footprint margin");
  if (marginM < 0) throw new RangeError("Excavation footprint margin cannot be negative.");
  orientedExcavationFootprint(intervention);

  const angle = (intervention.angleDeg ?? 0) * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const toLocal = ([east, north]) => {
    const deltaEast = east - intervention.x;
    const deltaNorth = north - intervention.y;
    return [deltaEast * cosine + deltaNorth * sine, -deltaEast * sine + deltaNorth * cosine];
  };
  const localStart = toLocal(start);
  const localEnd = toLocal(end);
  const deltaX = localEnd[0] - localStart[0];
  const deltaY = localEnd[1] - localStart[1];
  const halfLength = intervention.lengthM / 2 + marginM;
  const halfWidth = intervention.widthM / 2 + marginM;
  const constraints = [
    [-deltaX, localStart[0] + halfLength],
    [deltaX, halfLength - localStart[0]],
    [-deltaY, localStart[1] + halfWidth],
    [deltaY, halfWidth - localStart[1]],
  ];
  let entry = 0;
  let exit = 1;
  for (const [direction, distance] of constraints) {
    if (Math.abs(direction) < 1e-12) {
      if (distance < 0) return null;
      continue;
    }
    const ratio = distance / direction;
    if (direction < 0) entry = Math.max(entry, ratio);
    else exit = Math.min(exit, ratio);
    if (entry > exit) return null;
  }

  const pointAt = (fraction) => [
    start[0] + (end[0] - start[0]) * fraction,
    start[1] + (end[1] - start[1]) * fraction,
  ];
  return [pointAt(entry), pointAt(exit)];
}

/** Return utility-line fragments whose declared vertical interval overlaps the proposed cut. */
export function createExcavationAssetTraces(assets, intervention) {
  if (!Array.isArray(assets)) throw new TypeError("Excavation assets must be an array.");
  finite(intervention.depthM, "Excavation depth");
  if (intervention.depthM <= 0) throw new RangeError("Excavation depth must be positive.");
  const traces = [];
  for (const asset of assets) {
    finite(asset.depthTopM, "Asset top depth");
    finite(asset.depthBottomM, "Asset bottom depth");
    if (asset.depthTopM < 0 || asset.depthBottomM <= asset.depthTopM || asset.depthTopM > intervention.depthM) continue;
    if (!Array.isArray(asset.coordinates) || asset.coordinates.length < 2) continue;
    const deepestOverlapM = Math.min(asset.depthBottomM, intervention.depthM);
    if (deepestOverlapM < asset.depthTopM) continue;
    const depthM = (asset.depthTopM + deepestOverlapM) / 2;
    for (let index = 0; index < asset.coordinates.length - 1; index += 1) {
      const clipped = clipSegmentToExcavationFootprint(asset.coordinates[index], asset.coordinates[index + 1], intervention);
      if (!clipped) continue;
      const segmentLength = Math.hypot(clipped[1][0] - clipped[0][0], clipped[1][1] - clipped[0][1]);
      const coordinates = segmentLength <= 1e-8 ? [clipped[0]] : clipped;
      traces.push(Object.freeze({
        assetId: String(asset.id),
        assetName: String(asset.name),
        assetType: String(asset.type),
        color: String(asset.color),
        depthTopM: asset.depthTopM,
        depthBottomM: asset.depthBottomM,
        depthM,
        coordinates: Object.freeze(coordinates.map((point) => Object.freeze(point))),
      }));
    }
  }
  return Object.freeze(traces);
}

/** Describe a rectangular cut in the existing local ENU frame from its two centerline endpoints. */
export function excavationCenterline(start, end) {
  for (const point of [start, end]) {
    finite(point?.x, "Centerline east coordinate");
    finite(point?.y, "Centerline north coordinate");
  }
  const east = end.x - start.x;
  const north = end.y - start.y;
  const lengthM = Math.hypot(east, north);
  if (lengthM < 1 || lengthM > 80) {
    throw new RangeError("Choose an end point between 1 and 80 m from the start.");
  }
  return {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2,
    lengthM,
    angleDeg: Math.atan2(north, east) * 180 / Math.PI,
  };
}
