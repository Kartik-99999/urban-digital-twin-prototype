// Original render-only finishes. Roughness is perceptual (as in glTF).
const finishes = {
  plaster:  [0.88, 0.16, 0.46, 0],
  concrete: [0.92, 0.22, 0.48, 0],
  glass:    [0.24, 0.00, 0.00, 1],
  metal:    [0.49, 0.10, 0.14, 0],
  fabric:   [0.95, 0.09, 0.10, 0],
  utility:  [0.65, 0.10, 0.16, 0],
  asphalt:  [0.97, 0.48, 0.63, 2],
  pavement: [0.91, 0.25, 0.35, 3],
};

const vertexShader = `
in vec3 position3DHigh;
in vec3 position3DLow;
in float batchId;
in vec3 normal;
in vec2 surfaceMetres;
in vec3 surfaceColor;
in vec4 surfaceFinish;

out vec3 v_positionEC;
out vec3 v_normalEC;
out vec2 v_surfaceMetres;
flat out vec3 v_surfaceColor;
flat out vec4 v_surfaceFinish;

void main() {
    vec4 position = czm_computePosition();
    v_positionEC = (czm_modelViewRelativeToEye * position).xyz;
    v_normalEC = czm_normal * normal;
    v_surfaceMetres = surfaceMetres;
    v_surfaceColor = surfaceColor;
    v_surfaceFinish = surfaceFinish;
    gl_Position = czm_modelViewProjectionRelativeToEye * position;
}
`;

const materialSource = `
in vec3 v_positionEC;
in vec3 v_normalEC;
in vec2 v_surfaceMetres;
flat in vec3 v_surfaceColor;
flat in vec4 v_surfaceFinish;

float pilotHash(vec2 cell) {
    vec3 p = fract(vec3(cell.xyx) * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}

float pilotNoise(vec2 metres) {
    vec2 cell = floor(metres);
    vec2 f = fract(metres);
    vec2 w = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(pilotHash(cell), pilotHash(cell + vec2(1, 0)), w.x),
        mix(pilotHash(cell + vec2(0, 1)), pilotHash(cell + vec2(1, 1)), w.x),
        w.y);
}

czm_material czm_getMaterial(czm_materialInput input_) {
    vec2 uv = v_surfaceMetres;
    vec2 pixel = fwidth(uv);
    float footprint = max(pixel.x, pixel.y);
    float roughness = v_surfaceFinish.x;
    float grain = v_surfaceFinish.y;
    float wear = v_surfaceFinish.z;
    float kind = v_surfaceFinish.w;

    // Filter grain and grout once their spacing approaches a screen pixel.
    float flecks = (pilotHash(floor(uv * 34.0)) - 0.5) *
        (1.0 - smoothstep(0.012, 0.032, footprint));
    float weathering = pilotNoise(uv * vec2(0.43, 0.77));
    // Reuse the existing metre-scale weathering to vary the wet finish.
    float film = kind >= 2.0 ? wetness * mix(0.68, 1.0, weathering) : 0.0;
    vec3 base = czm_srgbToLinear(v_surfaceColor) * (
        1.0 + grain * flecks * mix(1.0, 0.62, film) - wear * (0.15 + weathering * 0.55)
    );

    if (kind == 2.0) {
        // Resurfaced patches have broad, irregular edges. Aggregate remains
        // visible in clean areas and softens when coated in water.
        float patches = smoothstep(0.53, 0.71, pilotNoise(uv * vec2(0.23, 0.16)));
        base *= mix(1.0, 0.66, patches);
        roughness = mix(roughness, mix(0.32, 0.23, patches), film);
    } else if (kind == 3.0) {
        // Stagger rectangular paving joints in neighbourhood metres.
        vec2 tile = uv / vec2(0.60, 0.38);
        tile.x += mod(floor(tile.y), 2.0) * 0.5;
        vec2 edge = abs(fract(tile) - 0.5);
        vec2 joint = smoothstep(vec2(0.465), vec2(0.50), edge);
        float joints = max(joint.x, joint.y) * (1.0 - smoothstep(0.03, 0.13, footprint));
        base *= (1.0 - 0.38 * joints);
        roughness = mix(roughness, 0.49, film);
    }
    base *= mix(1.0, 0.56, film);

    vec3 normal = normalize(input_.normalEC);
    vec3 view = normalize(input_.positionToEyeEC);
    vec3 up = czm_viewRotation * pilotUpWC;
    float sunAltitude = dot(up, czm_sunDirectionEC);
    float sun = smoothstep(-0.06, 0.18, sunAltitude);
    float skyFacing = clamp(dot(normal, up) * 0.5 + 0.5, 0.0, 1.0);
    // Subtle contact shading on vertical plaster/concrete close to the ground.
    float contact = 1.0 - (1.0 - abs(dot(normal, up))) * wear * 0.65 *
        (1.0 - smoothstep(0.0, 1.6, uv.y));
    vec3 sky = mix(vec3(0.07, 0.10, 0.18), vec3(0.36, 0.51, 0.68), sun);
    vec3 color = base * (0.13 + 0.7 * skyFacing) * sky * contact;
    if (kind == 1.0 || film > 0.0) {
        float grazing = pow(1.0 - clamp(dot(normal, view), 0.0, 1.0), 4.0);
        if (kind == 1.0) {
            color += sky * 0.45 * (0.08 + 0.40 * grazing);
        } else {
            vec3 horizon = mix(vec3(0.12, 0.17, 0.26), vec3(0.67, 0.74, 0.80), sun);
            float wetReflectance = (0.018 + 0.27 * grazing) * film * (1.0 - roughness);
            color += mix(sky, horizon, grazing) * wetReflectance;
        }
    }

    czm_modelMaterial pbr;
    pbr.diffuse = base;
    pbr.specular = vec3(0.04);
    pbr.roughness = roughness;
    if (sun > 0.0) {
        color += czm_pbrLighting(view, normal, czm_sunDirectionEC, pbr) *
            vec3(2.45, 2.21, 1.89) * sun;
    }

    czm_material material = czm_getDefaultMaterial(input_);
    material.diffuse = czm_linearToSrgb(clamp(color, 0.0, 1.0));
    return material;
}
`;

const fragmentShader = `
void main() {
    czm_materialInput input_;
    input_.normalEC = normalize(v_normalEC);
    input_.positionToEyeEC = -v_positionEC;
    czm_material material = czm_getMaterial(input_);
    out_FragColor = vec4(material.diffuse, 1.0);
}
`;

export function createStreetscapeSurfaces({ carriageways, sidewalks }) {
  // The road sits slightly above its wider sidewalk ribbon, below markings and water.
  const faces = (ribbons, z, color, finish) => ribbons.map(({ polygon }) => ({
    vertices: polygon.map(([east, north]) => [east, north, z]),
    normal: [0, 0, 1],
    color,
    finish,
  }));
  return [
    ...faces(sidewalks, 0.015, "#a69a84", "pavement"),
    ...faces(carriageways, 0.03, "#666360", "asphalt"),
  ];
}

/** Pack per-face finishes into a single material batch with continuous metre UVs. */
export function buildSurfaceMesh(faces) {
  const positions = [];
  const normals = [];
  const metres = [];
  const colors = [];
  const properties = [];
  const indices = [];

  for (const { vertices, normal, color, finish } of faces) {
    const first = positions.length / 3;
    const rgb = [1, 3, 5].map(offset => Number.parseInt(color.slice(offset, offset + 2), 16));
    const horizontal = Math.abs(normal[2]) >= 0.5;
    const headingLength = Math.hypot(normal[0], normal[1]);
    for (const [east, north, up] of vertices) {
      positions.push(east, north, up);
      normals.push(...normal);
      if (horizontal) metres.push(east, north);
      else metres.push((north * normal[0] - east * normal[1]) / headingLength, up);
      colors.push(...rgb);
      properties.push(...finishes[finish]);
    }
    for (let i = 1; i + 1 < vertices.length; i++) indices.push(first, first + i, first + i + 1);
  }
  return { positions, normals, metres, colors, properties, indices };
}

function createPilotSurfaceGeometry(Cesium, faces) {
  const { positions, normals, metres, colors, properties, indices } = buildSurfaceMesh(faces);
  const attribute = (componentDatatype, componentsPerAttribute, values, normalize = false) =>
    new Cesium.GeometryAttribute({ componentDatatype, componentsPerAttribute, values, normalize });
  const { DOUBLE, FLOAT, UNSIGNED_BYTE } = Cesium.ComponentDatatype;
  return new Cesium.Geometry({
    attributes: {
      position: attribute(DOUBLE, 3, new Float64Array(positions)),
      normal: attribute(FLOAT, 3, new Float32Array(normals)),
      surfaceMetres: attribute(FLOAT, 2, new Float32Array(metres)),
      surfaceColor: attribute(UNSIGNED_BYTE, 3, new Uint8Array(colors), true),
      surfaceFinish: attribute(FLOAT, 4, new Float32Array(properties)),
    },
    indices: Cesium.IndexDatatype.createTypedArray(positions.length / 3, indices),
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    boundingSphere: Cesium.BoundingSphere.fromVertices(positions),
  });
}

function createPilotSurfaceAppearance(Cesium, modelMatrix) {
  const material = new Cesium.Material({
    translucent: false,
    fabric: {
      type: "PilotUrbanSurface",
      uniforms: {
        wetness: 0.0,
        pilotUpWC: Cesium.Matrix4.multiplyByPointAsVector(
          modelMatrix, Cesium.Cartesian3.UNIT_Z, new Cesium.Cartesian3(),
        ),
      },
      source: materialSource,
    },
  });
  return new Cesium.Appearance({
    material, vertexShaderSource: vertexShader, fragmentShaderSource: fragmentShader,
    translucent: false, renderState: { depthTest: { enabled: true }, depthMask: true },
  });
}

export function createPilotSurfacePrimitive(Cesium, faces, modelMatrix, id) {
  const geometry = createPilotSurfaceGeometry(Cesium, faces);
  return new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({ id, geometry, modelMatrix }),
    appearance: createPilotSurfaceAppearance(Cesium, modelMatrix),
    asynchronous: false, allowPicking: false, compressVertices: false,
  });
}

export function createEditablePilotSurfaces(Cesium, buildings, modelMatrix) {
  // Store ECEF vertices so replacements can be scaled around the pilot ENU frame
  // with a primitive transform even if the viewer is configured for 3D only.
  const geometryInstances = buildings.map(({ id, faces, show = true }) => (
    Cesium.GeometryPipeline.transformToWorldCoordinates(new Cesium.GeometryInstance({
      id,
      geometry: createPilotSurfaceGeometry(Cesium, faces),
      modelMatrix,
      attributes: { show: new Cesium.ShowGeometryInstanceAttribute(show) },
    }))
  ));
  return new Cesium.Primitive({
    geometryInstances,
    appearance: createPilotSurfaceAppearance(Cesium, modelMatrix),
    asynchronous: false, compressVertices: false,
  });
}
