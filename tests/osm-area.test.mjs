import test from "node:test";
import assert from "node:assert/strict";
import { hasOsmAreaTags, hasOsmLinearTags } from "../src/osm-area.js";

test("OSM implicit and explicit area tags follow the supported closed-way rules", () => {
  for (const tags of [
    { building: "yes" },
    { "building:part": "yes" },
    { landuse: "grass" },
    { leisure: "park" },
    { natural: "water" },
    { amenity: "school" },
    { area: "yes", highway: "pedestrian" },
    { waterway: "riverbank" },
  ]) assert.equal(hasOsmAreaTags(tags), true, JSON.stringify(tags));
  assert.equal(hasOsmAreaTags({ landuse: "grass", area: "no" }), false);
  assert.equal(hasOsmAreaTags({ building: "no", "building:part": "no" }), false);
  assert.equal(hasOsmAreaTags({ natural: "coastline" }), false);
  assert.equal(hasOsmAreaTags({ natural: "tree_row" }), false);
});

test("OSM linear way tags retain line semantics and explicit area=yes takes precedence", () => {
  for (const tags of [
    { highway: "residential" },
    { railway: "rail" },
    { waterway: "stream" },
    { barrier: "fence" },
    { natural: "coastline" },
    { natural: "tree_row" },
  ]) assert.equal(hasOsmLinearTags(tags), true, JSON.stringify(tags));
  assert.equal(hasOsmLinearTags({ waterway: "riverbank" }), false);
  assert.equal(hasOsmLinearTags({ highway: "no" }), false);
  assert.equal(hasOsmLinearTags({ waterway: "no" }), false);
  assert.equal(hasOsmLinearTags({ highway: "pedestrian", area: "yes" }), false);
  assert.equal(hasOsmLinearTags({ highway: "service", area: "no" }), true);
});
