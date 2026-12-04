import { DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M } from "../simulation-result.js";

const OPTICAL_DEPTH_HALF_SCALE_M = 0.12;

/**
 * Write optical depth, column, southward row and coverage into a reused RGBA
 * instance attribute. The original depth stays in the scientific result.
 */
export function writeCinematicWaterCell(depthM, column, southwardRow, rgba) {
  if (!Number.isFinite(depthM) || depthM < 0) {
    throw new RangeError("Water depth must be finite and non-negative.");
  }
  if (!Number.isInteger(column) || column < 0 || column > 255
      || !Number.isInteger(southwardRow) || southwardRow < 0 || southwardRow > 255) {
    throw new RangeError("Cinematic water cell coordinates must fit into bytes.");
  }
  if (depthM < DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M) {
    rgba.fill(0, 0, 4);
    return false;
  }
  rgba[0] = Math.round(255 * (depthM / (depthM + OPTICAL_DEPTH_HALF_SCALE_M)));
  rgba[1] = column;
  rgba[2] = southwardRow;
  rgba[3] = 255;
  return true;
}

const vertexShader = `
in vec3 position3DHigh;
in vec3 position3DLow;
in vec4 color;
in vec2 st;
in float batchId;

out vec3 v_positionEC;
out vec2 v_waterGridPosition;
flat out vec2 v_waterDepthCoverage;

void main() {
    vec4 position = czm_computePosition();
    vec4 cell = color;
    v_positionEC = (czm_modelViewRelativeToEye * position).xyz;
    v_waterGridPosition = floor(cell.gb * 255.0 + 0.5) + st;
    v_waterDepthCoverage = cell.ra;
    gl_Position = czm_modelViewProjectionRelativeToEye * position;
}
`;

const waterShader = `
in vec3 v_positionEC;
in vec2 v_waterGridPosition;
flat in vec2 v_waterDepthCoverage;

float waterRippleBand(float phase) {
    return 1.0 - smoothstep(0.6, 2.3, fwidth(phase));
}

czm_material czm_getMaterial(czm_materialInput input_) {
    vec2 metres = v_waterGridPosition * cellSizeM;
    vec2 wave1 = vec2(1.25, 0.70);
    vec2 wave2 = vec2(-1.65, 2.18);
    float phase1 = dot(metres, wave1);
    float phase2 = dot(metres, wave2);
    // Standing ripples vary slope over time without carrying water in any
    // direction. Filter each octave to avoid flickering when zoomed out.
    vec2 slope = wave1 * (sin(phase1) * cos(timeSeconds * 1.9) * waterRippleBand(phase1));
    slope += 0.46 * wave2 * (sin(phase2) * cos(timeSeconds * 2.8) * waterRippleBand(phase2));
    slope *= mix(0.038, 0.068, clamp(rainStrength, 0.0, 1.0));
    vec3 up = czm_viewRotation * waterUpWC;
    vec3 east = czm_viewRotation * waterEastWC;
    vec3 north = cross(up, east);
    vec3 normal = normalize(up - east * slope.x - north * slope.y);
    vec3 view = normalize(input_.positionToEyeEC);
    vec3 reflection = reflect(-view, normal);

    // Schlick approximation for a water-air interface with F0 near 0.02.
    float grazing = 1.0 - clamp(dot(normal, view), 0.0, 1.0);
    float grazing2 = grazing * grazing;
    float fresnel = 0.02 + 0.98 * grazing2 * grazing2 * grazing;
    float daylight = smoothstep(-0.08, 0.20, dot(czm_sunDirectionEC, up));
    vec3 horizon = mix(vec3(0.026, 0.038, 0.068), vec3(0.43, 0.52, 0.56), daylight);
    vec3 zenith = mix(vec3(0.010, 0.019, 0.045), vec3(0.15, 0.31, 0.49), daylight);
    float skyElevation = sqrt(clamp(dot(reflection, up), 0.0, 1.0));
    vec3 sky = mix(horizon, zenith, skyElevation);
    float glint = smoothstep(0.981, 0.999, dot(reflection, czm_sunDirectionEC)) * daylight;
    sky += vec3(0.28, 0.22, 0.15) * glint;

    float opticalDepth = v_waterDepthCoverage.x;
    vec3 waterTint = mix(vec3(0.071, 0.165, 0.177), vec3(0.017, 0.075, 0.093), opticalDepth);
    waterTint *= mix(0.32, 1.0, daylight);
    vec3 lit = clamp(mix(waterTint, sky, fresnel), 0.0, 1.0);
    czm_material material = czm_getDefaultMaterial(input_);
    #ifdef HDR
    material.diffuse = lit;
    #else
    material.diffuse = czm_linearToSrgb(lit);
    #endif
    material.alpha = v_waterDepthCoverage.y *
        min(0.82, mix(0.19, 0.67, sqrt(opticalDepth)) + 0.18 * fresnel);
    return material;
}
`;

const fragmentShader = `
void main() {
    czm_materialInput input_;
    input_.normalEC = vec3(0.0, 0.0, 1.0);
    input_.positionToEyeEC = -v_positionEC;
    czm_material material = czm_getMaterial(input_);
    out_FragColor = vec4(material.diffuse, material.alpha);
}
`;

/**
 * Use the existing batched rectangle mesh and its original depth-test behavior.
 * The uniforms drive appearance only and neither move nor create wet cells.
 */
export function createCinematicWaterAppearance(Cesium, { upWC, cellSizeM }) {
  if (!Number.isFinite(cellSizeM) || cellSizeM <= 0) {
    throw new RangeError("Water cell size must be positive and finite.");
  }
  const magnitude = Math.hypot(upWC.x, upWC.y, upWC.z);
  if (!Number.isFinite(magnitude) || magnitude === 0) {
    throw new RangeError("Water up vector must be finite and nonzero.");
  }
  const waterUpWC = new Cesium.Cartesian3(upWC.x / magnitude, upWC.y / magnitude, upWC.z / magnitude);
  const horizontal = Math.hypot(upWC.x, upWC.y);
  const waterEastWC = horizontal > 0
    ? new Cesium.Cartesian3(-upWC.y / horizontal, upWC.x / horizontal, 0)
    : new Cesium.Cartesian3(0, 1, 0);
  const material = new Cesium.Material({
    translucent: true,
    fabric: {
      type: "PilotCinematicWater",
      uniforms: { waterUpWC, waterEastWC, cellSizeM, timeSeconds: 0, rainStrength: 0 },
      source: waterShader,
    },
  });
  return new Cesium.Appearance({
    material,
    vertexShaderSource: vertexShader,
    fragmentShaderSource: fragmentShader,
    translucent: true,
    closed: false,
    renderState: { depthTest: { enabled: true }, depthMask: false },
  });
}
