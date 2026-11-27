const IMPLIED_AREA_KEYS = new Set([
  "building", "building:part", "landuse", "leisure", "natural", "amenity",
]);
const NATURAL_LINEAR_VALUES = new Set([
  "arete", "cliff", "coastline", "ridge", "tree_row",
]);

/** Return true when supported OSM tags describe a filled area. */
export function hasOsmAreaTags(tags) {
  if (!tags || typeof tags !== "object" || tags.area === "no") return false;
  if (tags.area === "yes") return true;
  if (tags.building && tags.building !== "no") return true;
  if (tags["building:part"] && tags["building:part"] !== "no") return true;
  for (const key of IMPLIED_AREA_KEYS) {
    const value = tags[key];
    if (!value || value === "no") continue;
    if (key === "natural" && NATURAL_LINEAR_VALUES.has(value)) continue;
    return true;
  }
  return tags.waterway === "riverbank";
}

/** Return true for supported linear OSM ways, unless explicitly tagged as an area. */
export function hasOsmLinearTags(tags) {
  if (!tags || typeof tags !== "object" || tags.area === "yes") return false;
  if (["highway", "railway", "barrier"].some((key) => tags[key] && tags[key] !== "no")) return true;
  if (tags.waterway && tags.waterway !== "no" && tags.waterway !== "riverbank") return true;
  return NATURAL_LINEAR_VALUES.has(tags.natural);
}
