import assert from "node:assert/strict";
import { test } from "node:test";

import { placeLabelAt, type LabelFeature } from "./place-label.ts";

function feature(
  layerId: string,
  properties: Record<string, unknown> | null,
  coordinates: unknown = [-97.61, 38.84],
): LabelFeature {
  return { layer: { id: layerId }, properties, geometry: { type: "Point", coordinates } };
}

test("a city label gives its name and point", () => {
  assert.deepEqual(placeLabelAt([feature("label_city", { name: "Salina" })]), {
    name: "Salina",
    lat: 38.84,
    lon: -97.61,
  });
});

test("the Latin-script name wins over the local one", () => {
  const label = placeLabelAt([
    feature("label_city", { name: "Montréal", name_en: "Montreal", "name:latin": "Montréal" }),
  ]);
  assert.equal(label?.name, "Montréal");
  assert.equal(placeLabelAt([feature("label_town", { name: "X", name_en: "Y" })])?.name, "Y");
});

test("states, countries and other layers are not places to route to", () => {
  assert.equal(placeLabelAt([feature("label_state", { name: "Kansas" })]), null);
  assert.equal(placeLabelAt([feature("label_country_1", { name: "United States" })]), null);
  assert.equal(placeLabelAt([feature("road", { name: "I-70" })]), null);
});

test("the larger place wins when labels overlap", () => {
  const label = placeLabelAt([
    feature("label_village", { name: "Smallville" }),
    feature("label_city", { name: "Salina" }),
  ]);
  assert.equal(label?.name, "Salina");
});

test("a label with no name or a malformed point is skipped", () => {
  assert.equal(placeLabelAt([feature("label_city", { name: "  " })]), null);
  assert.equal(placeLabelAt([feature("label_city", null)]), null);
  assert.equal(placeLabelAt([feature("label_city", { name: "A" }, ["x", 1])]), null);
  assert.equal(
    placeLabelAt([
      feature("label_city", { name: "Bad" }, null),
      feature("label_town", { name: "Good" }),
    ])?.name,
    "Good",
  );
});
