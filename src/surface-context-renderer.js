function displayPosition(Cesium, sample) {
  return Cesium.Cartesian3.fromDegrees(sample.lon, sample.lat, sample.displayHeightM);
}

export function createSurfacePrimitive(Cesium, mesh) {
  const positions = new Float64Array(mesh.samples.length * 3);
  const colors = new Uint8Array(mesh.samples.length * 4);
  for (const [index, sample] of mesh.samples.entries()) {
    if (sample.heightM === null) continue;
    Cesium.Cartesian3.pack(displayPosition(Cesium, sample), positions, index * 3);
    colors.set([...sample.color, 255], index * 4);
  }
  // Unused no-data vertices cannot participate in faces or distort the bounds.
  const locations = mesh.samples.filter((sample) => sample.heightM !== null)
    .map((sample) => displayPosition(Cesium, sample));
  return new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({
      id: "pilot-sourced-surface",
      geometry: new Cesium.Geometry({
        attributes: {
          position: new Cesium.GeometryAttribute({
            componentDatatype: Cesium.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: positions,
          }),
          color: new Cesium.GeometryAttribute({
            componentDatatype: Cesium.ComponentDatatype.UNSIGNED_BYTE, componentsPerAttribute: 4,
            normalize: true, values: colors,
          }),
        },
        indices: Uint16Array.from(mesh.triangles.flat()),
        primitiveType: Cesium.PrimitiveType.TRIANGLES,
        boundingSphere: Cesium.BoundingSphere.fromPoints(locations),
      }),
    }),
    appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: false }),
    allowPicking: false,
    asynchronous: false,
    compressVertices: false,
  });
}

export function positionSurfaceMarker(Cesium, marker, sample) {
  marker.show = Boolean(sample && sample.heightM !== null);
  if (marker.show) marker.position = displayPosition(Cesium, sample);
}

export function paintSurfaceContext(context, mesh, project, toLocal, selectedIndex) {
  const projected = mesh.samples.map((sample) => {
    if (sample.heightM === null) return null;
    const { x, y } = toLocal(sample.lon, sample.lat);
    return project(x, y, sample.displayHeightM);
  });
  const faces = mesh.triangles.map((indices) => ({
    points: indices.map((index) => projected[index]),
    color: [0, 1, 2].map((channel) => Math.round(indices
      .reduce((sum, index) => sum + mesh.samples[index].color[channel], 0) / 3)),
  }));
  const depth = ({ points }) => points.reduce((sum, point) => sum + point[1], 0);
  faces.sort((a, b) => depth(a) - depth(b));
  for (const { points, color } of faces) {
    context.beginPath();
    context.moveTo(...points[0]);
    context.lineTo(...points[1]);
    context.lineTo(...points[2]);
    context.closePath();
    context.fillStyle = `rgb(${color.join(",")})`;
    context.fill();
    context.strokeStyle = "rgba(13,30,23,.2)";
    context.lineWidth = 0.6;
    context.stroke();
  }
  const point = projected[selectedIndex];
  if (!point) return;
  context.beginPath();
  context.arc(...point, 4, 0, Math.PI * 2);
  context.fillStyle = "#ffe1a5";
  context.fill();
  context.strokeStyle = "#16251f";
  context.lineWidth = 1.4;
  context.stroke();
}
