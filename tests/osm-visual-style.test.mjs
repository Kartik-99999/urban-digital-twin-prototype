import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_IMPORTED_STYLE, osmVisualStyle } from "../src/osm-visual-style.js";

test("OSM visual styles distinguish buildings, green cover, water, roads, and rail", () => {
  assert.equal(osmVisualStyle({ properties: { feature_class: "building-footprint" } }).key, "building");
  assert.equal(osmVisualStyle({ properties: { tags: { landuse: "grass" } } }).key, "vegetation");
  assert.equal(osmVisualStyle({ properties: { tags: { natural: "water" } } }).key, "water");
  assert.equal(osmVisualStyle({ properties: { tags: { highway: "residential" } } }).key, "road");
  assert.equal(osmVisualStyle({ properties: { tags: { railway: "rail" } } }).key, "rail");
  assert.equal(osmVisualStyle({ properties: {} }).key, DEFAULT_IMPORTED_STYLE.key);
});

test("OSM semantic colors are presentation metadata with bounded alpha values", () => {
  for (const feature of [
    { properties: { feature_class: "building-footprint" } },
    { properties: { tags: { landuse: "forest" } } },
    { properties: { tags: { natural: "water" } } },
    { properties: { tags: { highway: "primary" } } },
  ]) {
    const style = osmVisualStyle(feature);
    assert.match(style.color, /^#[\da-f]{6}$/i);
    assert.ok(style.fillAlpha >= 0 && style.fillAlpha <= 1);
    assert.ok(style.strokeWidth > 0);
  }
});
