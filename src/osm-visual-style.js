const STYLES = Object.freeze({
  building: Object.freeze({ key: "building", color: "#78dbd0", fillAlpha: 0.52, strokeWidth: 2.5 }),
  vegetation: Object.freeze({ key: "vegetation", color: "#77a77b", fillAlpha: 0.34, strokeWidth: 2 }),
  water: Object.freeze({ key: "water", color: "#4e9dc4", fillAlpha: 0.48, strokeWidth: 2 }),
  road: Object.freeze({ key: "road", color: "#e2c89e", fillAlpha: 0.3, strokeWidth: 2.4 }),
  rail: Object.freeze({ key: "rail", color: "#b8a2d3", fillAlpha: 0.28, strokeWidth: 2 }),
  context: Object.freeze({ key: "context", color: "#78dbd0", fillAlpha: 0.22, strokeWidth: 2.5 }),
});

const VEGETATION_LANDUSE = new Set([
  "allotments", "forest", "grass", "meadow", "orchard", "plant_nursery", "recreation_ground", "village_green", "vineyard",
]);
const VEGETATION_LEISURE = new Set(["garden", "nature_reserve", "park"]);
const VEGETATION_NATURAL = new Set(["grassland", "heath", "marsh", "scrub", "wetland", "wood"]);

/** Choose restrained display colors from source tags; these colors carry no analytical meaning. */
export function osmVisualStyle(feature) {
  const properties = feature?.properties || {};
  const tags = properties.tags || {};
  if (properties.feature_class === "building-footprint") return STYLES.building;
  if (tags.natural === "water" || tags.waterway === "riverbank" || tags.landuse === "reservoir") {
    return STYLES.water;
  }
  if (VEGETATION_LANDUSE.has(tags.landuse) || VEGETATION_LEISURE.has(tags.leisure)
      || VEGETATION_NATURAL.has(tags.natural)) return STYLES.vegetation;
  if (tags.railway && tags.railway !== "no") return STYLES.rail;
  if ((tags.highway && tags.highway !== "no") || (tags.barrier && tags.barrier !== "no")) return STYLES.road;
  if ((tags.waterway && tags.waterway !== "no") || ["coastline", "cliff", "ridge", "arete"].includes(tags.natural)) return STYLES.water;
  return STYLES.context;
}

export const DEFAULT_IMPORTED_STYLE = STYLES.context;
export const BUILDING_FOOTPRINT_STYLE = STYLES.building;
