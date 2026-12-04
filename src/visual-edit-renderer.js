import { createEditablePilotSurfaces } from "./materials/pilot-surfaces.js";

const SELECTED_COLOR = "#ffd08a";
const PREVIEW_COLOR = "#79f0da";
const BOX_CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const EMPTY_EDIT = Object.freeze({ selectedId: null, heights: Object.freeze({}), preview: null });

export function syntheticBuildingId(index) {
  return `synthetic-building-${index}`;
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

/** Future's 3D resources are owned by one collection and removed on mode exit. */
export class VisualBuildingEditRenderer {
  constructor(Cesium, scene, modelMatrix, buildings, architecture, edit) {
    this.Cesium = Cesium;
    this.scene = scene;
    this.modelMatrix = modelMatrix;
    this.inverseModelMatrix = Cesium.Matrix4.inverseTransformation(modelMatrix, new Cesium.Matrix4());
    this.scale = new Cesium.Cartesian3(1, 1, 1);
    this.transform = new Cesium.Matrix4();
    this.models = new Map(buildings.map((building, index) => {
      const id = syntheticBuildingId(index);
      return [id, { id, building, faces: architecture[index].faces }];
    }));
    this.collection = scene.primitives.add(new Cesium.PrimitiveCollection());
    this.batch = this.collection.add(createEditablePilotSurfaces(Cesium, [...this.models.values()], modelMatrix));
    this.replacements = new Map();
    this.lastHeights = new Map();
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
      if (heightM === (this.lastHeights.get(id) ?? baselineHeightM)) continue;
      this.lastHeights.set(id, heightM);
      const changed = heightM !== baselineHeightM;
      this.batch.getGeometryInstanceAttributes(id).show = Cesium.ShowGeometryInstanceAttribute.toValue(!changed);
      const replacement = this.replacements.get(id);
      if (replacement) replacement.show = changed;
      if (changed) this.applyHeight(model, heightM, baselineHeightM, replacement);
    }
    this.updateOutline();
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

  updateOutline() {
    const { Cesium, edit } = this;
    const model = this.models.get(edit.selectedId);
    if (!model) {
      if (this.outline) this.outline.show = false;
      this.lastOutline = null;
      return;
    }
    const { heightM } = visualBuildingDimensions(model.building, model.id, edit);
    const isPreview = edit.preview?.assetId === model.id;
    const last = this.lastOutline;
    if (last?.id === model.id && heightM === last.heightM && last.isPreview === isPreview) return;
    this.lastOutline = { id: model.id, heightM, isPreview };

    const ground = corners(model.building);
    const point = ([east, north], up) => Cesium.Matrix4.multiplyByPoint(
      this.modelMatrix, new Cesium.Cartesian3(east, north, up), new Cesium.Cartesian3(),
    );
    const bottom = ground.map((corner) => point(corner, 0.1));
    const top = ground.map((corner) => point(corner, heightM + 0.15));
    const paths = [[...top, top[0]], [...bottom, bottom[0]], ...bottom.map((from, index) => [from, top[index]])];
    if (!this.outline) {
      this.outline = this.collection.add(new Cesium.PolylineCollection());
      this.outlineMaterial = Cesium.Material.fromType("Color");
      for (const positions of paths) {
        this.outline.add({ positions, width: 2, material: this.outlineMaterial, id: model.id });
      }
    } else {
      paths.forEach((positions, index) => {
        const line = this.outline.get(index);
        line.id = model.id;
        line.positions = positions;
      });
    }
    this.outlineMaterial.uniforms.color = Cesium.Color.fromCssColorString(isPreview ? PREVIEW_COLOR : SELECTED_COLOR);
    this.outline.show = true;
  }

  pick(position) {
    const { id } = this.scene.pick(position) ?? {};
    return this.models.has(id) ? id : null;
  }

  get overlayCount() {
    return this.replacements.size;
  }

  destroy() {
    this.removeWaitForBatch?.();
    this.scene.primitives.remove(this.collection);
  }
}

function projectedBuildings(buildings, edit, project) {
  return buildings.map((building, index) => {
    const id = syntheticBuildingId(index);
    const { heightM } = visualBuildingDimensions(building, id, edit);
    const ground = corners(building);
    const base = ground.map(([east, north]) => project(east, north, 0));
    const top = ground.map(([east, north]) => project(east, north, heightM));
    return {
      id, building, top,
      walls: [[top[1], base[1], base[2], top[2]], [top[2], base[2], base[3], top[3]]],
    };
  }).sort((a, b) => (a.building.x + a.building.y) - (b.building.x + b.building.y));
}

export function paintFutureBuildings(context, buildings, edit, project) {
  const path = (vertices) => {
    context.beginPath();
    vertices.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
    context.closePath();
  };
  for (const { id, building, walls, top } of projectedBuildings(buildings, edit, project)) {
    const selected = id === edit.selectedId;
    const previewing = id === edit.preview?.assetId;
    context.strokeStyle = previewing ? PREVIEW_COLOR : selected ? SELECTED_COLOR : "#8b9d90";
    context.lineWidth = selected || previewing ? 1.8 : 0.6;
    for (const [index, wall] of walls.entries()) {
      path(wall);
      context.fillStyle = index === 0 ? "#263b34" : "#354c41";
      context.fill();
      context.stroke();
    }
    path(top);
    context.fillStyle = building.color;
    context.fill();
    context.stroke();
  }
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
