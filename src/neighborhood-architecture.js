// Original synthetic architecture. All coordinates are local ENU metres.
// Both display paths consume these faces; scientific callers use the original footprints.
const PLASTERS = ["#dfb58e", "#a8c2b9", "#dec498", "#cf9b88", "#cfcec3", "#a9babd"];
const AWNINGS = ["#a45640", "#38736b", "#a57236", "#405b75"];
const TRIM = "#e2d5b6";
const ROOF = "#a89d8c";

function block(face, x, y, z, width, length, height, walls, roof = walls) {
  const west = x - width / 2, east = x + width / 2;
  const south = y - length / 2, north = y + length / 2;
  const bottom = [[west, south, z], [east, south, z], [east, north, z], [west, north, z]];
  const top = bottom.map(([a, b]) => [a, b, z + height]);
  for (let i = 0; i < 4; i++) {
    const next = (i + 1) % 4;
    face(walls, [bottom[i], bottom[next], top[next], top[i]]);
  }
  face(roof, top);
}

function tank(face, x, y, z, radius) {
  const sides = 12;
  const sections = [[0, 0.8], [0.12, 1], [0.45, 1], [0.51, 1.04], [0.58, 1],
    [1.0, 1], [1.06, 1.04], [1.13, 1], [1.58, 1], [1.84, 0.66]];
  const rings = sections.map(([height, scale]) => Array.from({ length: sides }, (_, i) => {
    const angle = 2 * Math.PI * i / sides;
    return [x + radius * scale * Math.cos(angle), y + radius * scale * Math.sin(angle), z + height];
  }));
  for (let k = 0; k < rings.length - 1; k++) {
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      face(k === 2 || k === 5 ? "#41474a" : "#353b3d", [rings[k][i], rings[k][next], rings[k+1][next], rings[k+1][i]]);
    }
  }
  face("#4c5250", rings.at(-1));
}

function facade(face, wall, width, height, seed, awningColor, shop) {
  // u runs along a wall counterclockwise. v is its outward projection.
  const point = (u, v, z) => [wall.x + wall.dx * u + wall.dy * v, wall.y + wall.dy * u - wall.dx * v, z];
  const panel = (color, left, right, z1, z2, depth) =>
    face(color, [point(left, depth, z1), point(right, depth, z1), point(right, depth, z2), point(left, depth, z2)]);
  const bays = Math.max(2, Math.floor(width / 4.2));
  const floors = Math.max(2, Math.round(height / 3.35));
  const pitch = width / bays;
  const storey = height / floors;
  for (let floor = 0; floor < floors; floor++) {
    for (let bay = 0; bay < bays; bay++) {
      const center = (bay + 0.5) * pitch - width / 2;
      const left = center - pitch * 0.28;
      const right = center + pitch * 0.28;
      if (floor === 0 && shop) {
        const top = Math.min(2.6, storey - 0.35);
        const half = pitch * 0.43;
        panel("#66777a", center - half, center + half, 0.08, top, 0.08);
        for (let z = 0.22; z < top; z += 0.32) {
          panel("#89928e", center - half, center + half, z, z + 0.04, 0.1);
        }
        // Projecting sloped fabric with alternating woven panels and a short valance.
        for (let stripe = 0; stripe < 5; stripe++) {
          const a = center - half + stripe * 2 * half / 5, b = a + 2 * half / 5;
          const color = stripe % 2 ? "#cfb991" : awningColor;
          face(color, [point(a, 1.0, top - 0.18), point(b, 1.0, top - 0.18), point(b, 0, top + 0.32), point(a, 0, top + 0.32)]);
          panel(color, a, b, top - 0.38, top - 0.18, 1.0);
        }
        continue;
      }
      const sill = floor * storey + 0.86, head = (floor + 1) * storey - 0.54;
      panel(TRIM, left - 0.12, right + 0.12, sill - 0.1, head + 0.12, 0.045);
      const glass = (bay + floor + seed) % 4 === 0 ? "#698487" : "#415960";
      panel(glass, left, right, sill, head, 0.065);
      panel("#b6b9a7", center - 0.045, center + 0.045, sill, head, 0.082);
      // The window hood has a shaded fascia and a visible concrete top.
      face(TRIM, [point(left - 0.23, 0.5, head + 0.23), point(right + 0.23, 0.5, head + 0.23),
        point(right + 0.23, 0, head + 0.23), point(left - 0.23, 0, head + 0.23)]);
      panel("#ada78f", left - 0.23, right + 0.23, head + 0.09, head + 0.23, 0.5);
    }
  }
}

export function createNeighborhoodArchitecture(buildings) {
  return buildings.map(({ x, y, heightM: height, widthM: width, lengthM: length }, index) => {
    const faces = [];
    function face(color, vertices) {
      const [a, b, c] = vertices;
      const u = b.map((n, i) => n - a[i]), v = c.map((n, i) => n - a[i]);
      const cross = [u[1]*v[2] - u[2]*v[1], u[2]*v[0] - u[0]*v[2], u[0]*v[1] - u[1]*v[0]];
      const magnitude = Math.hypot(...cross);
      faces.push({ color, vertices, normal: cross.map(n => n / magnitude) });
    }
    const seed = Math.abs(Math.round(x + 3*y));
    const plaster = PLASTERS[seed % PLASTERS.length];
    block(face, x, y, 0, width, length, height, plaster, ROOF);
    [
      { x, y: y - length/2, dx: 1, dy: 0, width },
      { x: x + width/2, y, dx: 0, dy: 1, width: length },
      { x, y: y + length/2, dx: -1, dy: 0, width },
      { x: x - width/2, y, dx: 0, dy: -1, width: length },
    ].forEach((wall, side) => facade(face, wall, wall.width, height, seed + side,
      AWNINGS[seed % AWNINGS.length], (side + index) % 3 === 0));
    for (const sign of [-1, 1]) {
      block(face, x, y + sign * (length / 2 - 0.14), height, width, 0.28, 0.63, plaster, TRIM);
      block(face, x + sign * (width / 2 - 0.14), y, height, 0.28, length - 0.56, 0.63, plaster, TRIM);
    }
    block(face, x - width * 0.22, y - length * 0.20, height, 3.6, 3.0, 2.25, plaster, TRIM);
    block(face, x + width * 0.22, y - length * 0.22, height, 2.6, 2.6, 0.37, "#847c6d");
    tank(face, x + width * 0.22, y - length * 0.22, height + 0.37, 1.04);
    return { x, y, faces };
  });
}

// One opaque primitive groups geometry by finish. Positions use a common ENU
// transform so the stored doubles are neighborhood offsets, not rounded ECEF floats.
export function createArchitecturePrimitive(Cesium, models, modelMatrix) {
  const batches = new Map();
  for (const { faces } of models) {
    for (const { vertices, normal, color } of faces) {
      if (!batches.has(color)) batches.set(color, { positions: [], normals: [], indices: [] });
      const { positions, normals, indices } = batches.get(color);
      const first = positions.length / 3;
      for (const vertex of vertices) {
        positions.push(...vertex);
        normals.push(...normal);
      }
      for (let i = 1; i + 1 < vertices.length; i++) indices.push(first, first + i, first + i + 1);
    }
  }
  const geometryInstances = Array.from(batches, ([color, { positions, normals, indices }]) =>
    new Cesium.GeometryInstance({
      geometry: new Cesium.Geometry({
        attributes: {
          position: new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.DOUBLE,
            componentsPerAttribute: 3, values: new Float64Array(positions) }),
          normal: new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.FLOAT,
            componentsPerAttribute: 3, values: new Float32Array(normals) }),
        },
        indices: Cesium.IndexDatatype.createTypedArray(positions.length / 3, indices),
        primitiveType: Cesium.PrimitiveType.TRIANGLES,
        boundingSphere: Cesium.BoundingSphere.fromVertices(positions),
      }),
      modelMatrix,
      attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.fromCssColorString(color)) },
    }));
  return new Cesium.Primitive({ geometryInstances, asynchronous: false, allowPicking: false,
    appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: false, flat: false }) });
}

// Draw only faces visible in the fixed oblique projection. Bake onto a transparent
// canvas once per viewport so playback can composite architecture over each water frame.
export function paintNeighborhoodArchitecture(context, models, project) {
  const shades = new Map();
  const ordered = [...models].sort((a, b) => a.x + a.y - b.x - b.y);
  for (const { faces } of ordered) {
    for (const { normal: [nx, ny, nz], color, vertices } of faces) {
      if (nx + ny + nz * 0.614 <= 0) continue;
      const light = Math.round(100 * (0.77 + 0.22 * nz + 0.16 * ny - 0.10 * nx));
      const key = color + light;
      if (!shades.has(key)) {
        const rgb = [1, 3, 5].map(i => Math.min(255, Math.round(parseInt(color.slice(i, i + 2), 16) * light / 100)));
        shades.set(key, 'rgb(' + rgb.join(',') + ')');
      }
      context.fillStyle = shades.get(key);
      context.beginPath();
      vertices.forEach(([x, y, z], i) => {
        const [px, py] = project(x, y, z);
        if (i === 0) context.moveTo(px, py);
        else context.lineTo(px, py);
      });
      context.closePath();
      context.fill();
    }
  }
}
