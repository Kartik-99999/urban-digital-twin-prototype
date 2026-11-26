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
