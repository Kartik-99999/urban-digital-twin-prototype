import { createEditablePilotSurfaces } from "./materials/pilot-surfaces.js";
import { createNeighborhoodArchitecture } from "./neighborhood-architecture.js";
import { constructionFootprint } from "./visual-construction-geometry.js";

const SELECTED_COLOR = "#ffd08a";
const PREVIEW_COLOR = "#79f0da";
const INVALID_PREVIEW_COLOR = "#ff927f";
const DEMOLITION_COLOR = "#ff9b7d";
const PROPOSED_COLOR = "#91d2c5";
const TEMPLATE = Object.freeze({ x: 0, y: 0, widthM: 18, lengthM: 16, heightM: 12 });
const CONSTRUCTION_PREVIEW_ID = "preview-building-footprint";
const BOX_CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const EMPTY_EDIT = Object.freeze({ selectedId: null, heights: Object.freeze({}), preview: null });

export function syntheticBuildingId(index) {
  return `synthetic-building-${index}`;
}

export function isVisualBuildingHidden(edit, id) {
  return Boolean(id && (edit.demolitionPreview?.assetId === id || edit.removedBuildingIds?.includes(id)));
}

export function visualBuildingDimensions(building, id, edit = EMPTY_EDIT) {
  const heightM = edit.preview?.assetId === id
    ? edit.preview.heightM
    : Object.hasOwn(edit.heights, id) ? edit.heights[id] : building.heightM;
  return {
    baselineHeightM: building.heightM,
    heightM: Number.isFinite(heightM) && heightM > 0 ? heightM : building.heightM,
    widthM: building.widthM,
    lengthM: building.lengthM,
  };
}

function corners(building) {
  return BOX_CORNERS.map(([east, north]) => [
    building.x + east * building.widthM / 2,
    building.y + north * building.lengthM / 2,
  ]);
}

function proposedFootprint({ eastM, northM, widthM, lengthM, rotationDeg, heightM }) {
  return constructionFootprint({ eastM, northM, widthM, lengthM, rotationDeg, heightM });
}

function demolitionVolume(buildings, edit) {
  const id = edit.demolitionPreview?.assetId;
  if (!id || edit.removedBuildingIds?.includes(id)) return null;
  const proposed = edit.proposedBuildings?.find((building) => building.id === id);
  if (proposed) {
    return { ground: proposedFootprint(proposed), heightM: visualProposedBuildingDimensions(proposed, edit).heightM };
  }
  const original = buildings.find((_, index) => syntheticBuildingId(index) === id);
  return original ? { ground: corners(original), heightM: visualBuildingDimensions(original, id, edit).heightM } : null;
}

function volumeEdges(base, top) {
  return [[...top, top[0]], [...base, base[0]], ...base.map((from, index) => [from, top[index]])];
}

function drawableConstructionPreview(candidate) {
  if (!candidate) return null;
  try {
    return { candidate, footprint: proposedFootprint(candidate) };
  } catch {
    // Out-of-bounds placement and overlaps still have a footprint. Incomplete
    // or nonfinite dimensions belong only in the validation readout.
    return null;
  }
}

export function visualProposedBuildingDimensions(building, edit) {
  const { heightM, widthM, lengthM } = visualBuildingDimensions(building, building.id, edit);
  return { baselineHeightM: null, constructionHeightM: building.heightM, heightM,
    widthM, lengthM, eastM: building.eastM, northM: building.northM, rotationDeg: building.rotationDeg };
}

function createConstructionGhost(Cesium, modelMatrix, color) {
  const halfWidth = TEMPLATE.widthM / 2;
  const halfLength = TEMPLATE.lengthM / 2;
  const box = new Cesium.BoxGeometry({
    minimum: new Cesium.Cartesian3(-halfWidth, -halfLength, 0),
    maximum: new Cesium.Cartesian3(halfWidth, halfLength, TEMPLATE.heightM),
    vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
  });
  const instance = new Cesium.GeometryInstance({
    id: CONSTRUCTION_PREVIEW_ID,
    geometry: Cesium.BoxGeometry.createGeometry(box),
    modelMatrix,
    attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) },
  });
  return new Cesium.Primitive({
    geometryInstances: Cesium.GeometryPipeline.transformToWorldCoordinates(instance),
    appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: true, flat: true }),
    asynchronous: false,
    allowPicking: false,
  });
}

/** Future's 3D resources are owned by one collection and removed on mode exit. */
export class VisualBuildingEditRenderer {
  constructor(Cesium, scene, modelMatrix, buildings, architecture, edit) {
    this.Cesium = Cesium;
    this.scene = scene;
    this.buildings = buildings;
    this.modelMatrix = modelMatrix;
    this.inverseModelMatrix = Cesium.Matrix4.inverseTransformation(modelMatrix, new Cesium.Matrix4());
    this.scale = new Cesium.Cartesian3(1, 1, 1);
    this.transform = new Cesium.Matrix4();
    this.localConstructionTransform = Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY);
    this.models = new Map(buildings.map((building, index) => {
      const id = syntheticBuildingId(index);
      return [id, { id, building, faces: architecture[index].faces }];
    }));
    this.collection = scene.primitives.add(new Cesium.PrimitiveCollection());
    const batchModels = [...this.models.values()].map((model) => ({ ...model, show: !isVisualBuildingHidden(edit, model.id) }));
    this.batch = this.collection.add(createEditablePilotSurfaces(Cesium, batchModels, modelMatrix));
    this.replacements = new Map();
    this.constructions = new Map();
    this.lastHeights = new Map(batchModels.map(({ id, building, show }) => [id, show ? building.heightM : null]));
    this.edit = edit;
    this.lastOutline = null;
    this.removeWaitForBatch = scene.postRender.addEventListener(() => {
      if (!this.batch.ready) return;
      this.removeWaitForBatch();
      this.removeWaitForBatch = null;
      this.apply();
    });
  }

  update(edit) {
    this.edit = edit;
    if (this.batch.ready) this.apply();
  }

  apply() {
    const { Cesium, edit } = this;
    for (const [id, model] of this.models) {
      const { heightM, baselineHeightM } = visualBuildingDimensions(model.building, id, edit);
      const visibleHeight = isVisualBuildingHidden(edit, id) ? null : heightM;
      let replacement = this.replacements.get(id);
      if (replacement && edit.removedBuildingIds?.includes(id)) {
        this.collection.remove(replacement);
        this.replacements.delete(id);
        replacement = null;
      }
      if (visibleHeight === this.lastHeights.get(id)) continue;
      this.lastHeights.set(id, visibleHeight);
      const useReplacement = visibleHeight !== null && visibleHeight !== baselineHeightM;
      const attributes = this.batch.getGeometryInstanceAttributes(id);
      attributes.show = Cesium.ShowGeometryInstanceAttribute.toValue(visibleHeight === baselineHeightM, attributes.show);
      if (replacement) replacement.show = useReplacement;
      if (useReplacement) this.applyHeight(model, heightM, baselineHeightM, replacement);
    }
    this.updateConstructions();
    this.updateOutline();
    this.updateDemolitionGhost();
    this.scene.requestRender();
  }

  applyHeight(model, heightM, baselineHeightM, existing) {
    const { Cesium } = this;
    let replacement = existing;
    if (!replacement) {
      replacement = this.collection.add(createEditablePilotSurfaces(Cesium, [model], this.modelMatrix));
      this.replacements.set(model.id, replacement);
    }
    // Conjugate the local Up-axis scale into ECEF. The footprint and floor
    // stay on the original ENU plane while the rendered roof reaches heightM.
    this.scale.z = heightM / baselineHeightM;
    Cesium.Matrix4.multiplyByScale(this.modelMatrix, this.scale, this.transform);
    Cesium.Matrix4.multiply(this.transform, this.inverseModelMatrix, replacement.modelMatrix);
  }

  updateConstructions() {
    const { Cesium, edit } = this;
    const proposedBuildings = edit.proposedBuildings ?? [];
    const active = new Set();
    for (const building of proposedBuildings) {
      const { id } = building;
      if (edit.removedBuildingIds?.includes(id)) continue;
      active.add(id);
      const showing = !isVisualBuildingHidden(edit, id);
      const heightM = visualProposedBuildingDimensions(building, edit).heightM;
      const signature = [building.eastM, building.northM, building.widthM, building.lengthM,
        building.rotationDeg, heightM].join("/");
      let entry = this.constructions.get(id);
      if (entry?.signature === signature) {
        entry.primitive.show = showing;
        continue;
      }
      const footprint = proposedFootprint(building);
      if (!entry) {
        this.constructionFaces ??= createNeighborhoodArchitecture([TEMPLATE])[0].faces;
        const primitive = this.collection.add(createEditablePilotSurfaces(
          Cesium, [{ id, faces: this.constructionFaces }], this.modelMatrix,
        ));
        entry = { primitive };
        this.constructions.set(id, entry);
      }
      entry.footprint = footprint;
      entry.signature = signature;
      this.applyConstructionTransform(entry.primitive, footprint, heightM);
      entry.primitive.show = showing;
    }
    for (const [id, { primitive }] of this.constructions) {
      if (active.has(id)) continue;
      this.collection.remove(primitive);
      this.constructions.delete(id);
    }
    this.updateConstructionGhost();
  }

  updateDemolitionGhost() {
    const { Cesium } = this;
    const volume = demolitionVolume(this.buildings, this.edit);
    const signature = volume ? [volume.heightM, ...volume.ground.flat()].join("/") : null;
    if (signature === this.demolitionSignature) return;
    this.demolitionSignature = signature;
    if (this.demolitionGhost) this.collection.remove(this.demolitionGhost);
    this.demolitionGhost = null;
    if (!volume) return;
    const cornersAt = (up) => volume.ground.map(([east, north]) => Cesium.Matrix4.multiplyByPoint(
      this.modelMatrix, new Cesium.Cartesian3(east, north, up), new Cesium.Cartesian3(),
    ));
    const color = Cesium.Color.fromCssColorString(DEMOLITION_COLOR);
    const geometryInstances = volumeEdges(cornersAt(0.1), cornersAt(volume.heightM + 0.15)).map((positions) => (
      new Cesium.GeometryInstance({
        geometry: new Cesium.PolylineGeometry({
          positions, width: 2, arcType: Cesium.ArcType.NONE, vertexFormat: Cesium.PolylineColorAppearance.VERTEX_FORMAT,
        }),
        attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) },
      })
    ));
    this.demolitionGhost = this.collection.add(new Cesium.Primitive({
      geometryInstances, appearance: new Cesium.PolylineColorAppearance({ translucent: false }),
      asynchronous: false, allowPicking: false,
    }));
  }

  updateConstructionGhost() {
    const { Cesium, edit } = this;
    this.drawablePreview = drawableConstructionPreview(edit.constructionPreview);
    if (!this.drawablePreview) {
      this.removeWaitForGhost?.();
      this.removeWaitForGhost = null;
      if (this.constructionGhost) {
        if (edit.constructionPreview) {
          this.constructionGhost.show = false;
        } else {
          this.collection.remove(this.constructionGhost);
          this.constructionGhost = null;
        }
      }
      return;
    }
    const { candidate, footprint } = this.drawablePreview;
    const color = Cesium.Color.fromCssColorString(candidate.valid ? PREVIEW_COLOR : INVALID_PREVIEW_COLOR).withAlpha(0.3);
    if (!this.constructionGhost) {
      this.constructionGhost = this.collection.add(createConstructionGhost(Cesium, this.modelMatrix, color));
    } else if (this.constructionGhost.ready) {
      const attributes = this.constructionGhost.getGeometryInstanceAttributes(CONSTRUCTION_PREVIEW_ID);
      attributes.color = Cesium.ColorGeometryInstanceAttribute.toValue(color, attributes.color);
    } else if (!this.removeWaitForGhost) {
      this.removeWaitForGhost = this.scene.postRender.addEventListener(() => {
        if (!this.constructionGhost.ready) return;
        this.removeWaitForGhost();
        this.removeWaitForGhost = null;
        this.updateConstructionGhost();
        this.scene.requestRender();
      });
    }
    this.constructionGhost.show = true;
    this.applyConstructionTransform(this.constructionGhost, footprint, candidate.heightM);
  }

  applyConstructionTransform(primitive, [southwest, southeast, , northwest], heightM) {
    const { Cesium, localConstructionTransform: local } = this;
    // Derive the east/north basis and center from the very same footprint
    // used for plan preview and validation, then transform local Up in metres.
    local[0] = (southeast[0] - southwest[0]) / TEMPLATE.widthM;
    local[1] = (southeast[1] - southwest[1]) / TEMPLATE.widthM;
    local[4] = (northwest[0] - southwest[0]) / TEMPLATE.lengthM;
    local[5] = (northwest[1] - southwest[1]) / TEMPLATE.lengthM;
    local[10] = heightM / TEMPLATE.heightM;
    local[12] = (southeast[0] + northwest[0]) / 2;
    local[13] = (southeast[1] + northwest[1]) / 2;
    Cesium.Matrix4.multiply(this.modelMatrix, local, this.transform);
    Cesium.Matrix4.multiply(this.transform, this.inverseModelMatrix, primitive.modelMatrix);
  }

  updateOutline() {
    const { Cesium, edit } = this;
    let id = isVisualBuildingHidden(edit, edit.selectedId) ? null : edit.selectedId;
    const model = this.models.get(id);
    const proposal = edit.proposedBuildings?.find((building) => building.id === id);
    let color = SELECTED_COLOR;
    let ground;
    let heightM;
    if (this.drawablePreview) {
      const { candidate, footprint } = this.drawablePreview;
      ground = footprint;
      heightM = candidate.heightM;
      color = candidate.valid ? PREVIEW_COLOR : INVALID_PREVIEW_COLOR;
      id = null;
    } else if (model) {
      ground = corners(model.building);
      heightM = visualBuildingDimensions(model.building, model.id, edit).heightM;
    } else if (proposal) {
      ground = this.constructions.get(id)?.footprint;
      heightM = visualProposedBuildingDimensions(proposal, edit).heightM;
    }
    if (!ground) {
      if (this.outline) this.outline.show = false;
      this.lastOutline = null;
      return;
    }
    if (id && edit.preview?.assetId === id) color = PREVIEW_COLOR;
    const signature = [id, heightM, color, ...ground.flat()].join("/");
    if (signature === this.lastOutline) return;
    this.lastOutline = signature;
    const point = ([east, north], up) => Cesium.Matrix4.multiplyByPoint(
      this.modelMatrix, new Cesium.Cartesian3(east, north, up), new Cesium.Cartesian3(),
    );
    const bottom = ground.map((corner) => point(corner, 0.1));
    const top = ground.map((corner) => point(corner, heightM + 0.15));
    const paths = volumeEdges(bottom, top);
    const lineColor = Cesium.Color.fromCssColorString(color);
    if (!this.outline) {
      this.outline = this.collection.add(new Cesium.PolylineCollection());
      for (const positions of paths) {
        // Cesium destroys each polyline's material when its collection is removed.
        const material = Cesium.Material.fromType("Color", { color: lineColor });
        this.outline.add({ positions, width: 2, material, id });
      }
    } else {
      paths.forEach((positions, index) => {
        const line = this.outline.get(index);
        line.id = id;
        line.positions = positions;
        line.material.uniforms.color = lineColor;
      });
    }
    this.outline.show = true;
  }

  pick(position) {
    const { id } = this.scene.pick(position) ?? {};
    if (isVisualBuildingHidden(this.edit, id)) return null;
    return this.models.has(id) || this.constructions.has(id) ? id : null;
  }

  isBuildingRendered(id) {
    if (!this.batch.ready || isVisualBuildingHidden(this.edit, id)) return false;
    const edited = this.replacements.get(id) ?? this.constructions.get(id)?.primitive;
    if (edited?.show) return edited.ready;
    return Boolean(this.models.has(id) && this.batch.getGeometryInstanceAttributes(id).show[0]);
  }

  get overlayCount() {
    return this.replacements.size;
  }

  destroy() {
    this.removeWaitForBatch?.();
    this.removeWaitForGhost?.();
    this.scene.primitives.remove(this.collection);
  }
}

function projectedBuildings(buildings, edit, project) {
  const models = [];
  for (const [index, building] of buildings.entries()) {
    const id = syntheticBuildingId(index);
    if (isVisualBuildingHidden(edit, id)) continue;
    const { heightM } = visualBuildingDimensions(building, id, edit);
    models.push({ id, heightM, ground: corners(building), depth: building.x + building.y, color: building.color });
  }
  for (const building of edit.proposedBuildings ?? []) {
    const { id, eastM, northM } = building;
    if (isVisualBuildingHidden(edit, id)) continue;
    const { heightM } = visualProposedBuildingDimensions(building, edit);
    models.push({ id, heightM, ground: proposedFootprint(building), depth: eastM + northM,
      color: "#4f786d", proposed: true });
  }
  return models.sort((a, b) => a.depth - b.depth).map((model) => projectVolume(model, project));
}

function projectVolume(model, project) {
  const { ground, heightM } = model;
  const base = ground.map(([east, north]) => project(east, north, 0));
  const top = ground.map(([east, north]) => project(east, north, heightM));
  const walls = [];
  for (let i = 0; i < ground.length; i++) {
    const j = (i + 1) % ground.length;
    const dx = ground[j][0] - ground[i][0];
    const dy = ground[j][1] - ground[i][1];
    // The oblique canvas faces local east and north. Keep only faces with
    // an outward normal toward that view, including on rotated footprints.
    if (dy - dx > 1e-8) walls.push([top[i], base[i], base[j], top[j]]);
  }
  return { ...model, top, walls };
}

export function paintFutureBuildings(context, buildings, edit, project) {
  const path = (vertices) => {
    context.beginPath();
    vertices.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
    context.closePath();
  };
  for (const { id, color, proposed, walls, top } of projectedBuildings(buildings, edit, project)) {
    const selected = id === edit.selectedId;
    const previewing = id === edit.preview?.assetId;
    context.strokeStyle = previewing ? PREVIEW_COLOR : selected ? SELECTED_COLOR : proposed ? PROPOSED_COLOR : "#8b9d90";
    context.lineWidth = selected || previewing ? 1.8 : 0.6;
    for (const [index, wall] of walls.entries()) {
      path(wall);
      context.fillStyle = index === 0 ? "#263b34" : "#354c41";
      context.fill();
      context.stroke();
    }
    path(top);
    context.fillStyle = color;
    context.fill();
    context.stroke();
  }
  const demolition = demolitionVolume(buildings, edit);
  if (demolition) {
    const atHeight = (up) => demolition.ground.map(([east, north]) => project(east, north, up));
    context.strokeStyle = DEMOLITION_COLOR;
    context.lineWidth = 1.8;
    for (const edge of volumeEdges(atHeight(0), atHeight(demolition.heightM))) {
      path(edge);
      context.stroke();
    }
  }
  const preview = drawableConstructionPreview(edit.constructionPreview);
  if (!preview) return false;
  const { candidate, footprint } = preview;
  const { walls, top } = projectVolume({ ground: footprint, heightM: candidate.heightM }, project);
  context.strokeStyle = candidate.valid ? PREVIEW_COLOR : INVALID_PREVIEW_COLOR;
  context.fillStyle = candidate.valid ? "rgba(121,240,218,.16)" : "rgba(255,146,127,.18)";
  context.lineWidth = 1.8;
  for (const face of [...walls, top]) {
    path(face);
    context.fill();
    context.stroke();
  }
  return true;
}

function containsPoint(vertices, x, y) {
  let positive = false;
  let negative = false;
  for (let i = 0; i < vertices.length; i++) {
    const [ax, ay] = vertices[i];
    const [bx, by] = vertices[(i + 1) % vertices.length];
    const side = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    positive ||= side > 0;
    negative ||= side < 0;
    if (positive && negative) return false;
  }
  return true;
}

export function pickFutureBuilding(buildings, edit, project, x, y) {
  // The last face painted is the first eligible hit.
  for (const { id, walls, top } of projectedBuildings(buildings, edit, project).reverse()) {
    if ([top, ...walls].some((face) => containsPoint(face, x, y))) return id;
  }
  return null;
}
