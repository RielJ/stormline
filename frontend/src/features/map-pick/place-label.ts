/**
 * Basemap place labels (OpenFreeMap Positron) a click can turn into a Trip place: cities
 * and towns. States and countries are too broad to route to.
 */
export const PLACE_LABEL_LAYERS = [
  "label_city_capital",
  "label_city",
  "label_town",
  "label_village",
] as const;

/** The parts of a MapLibre rendered feature this reads. */
export type LabelFeature = {
  layer: { id: string };
  properties: Record<string, unknown> | null;
  geometry: { type: string; coordinates?: unknown };
};

export type PlaceLabel = { name: string; lat: number; lon: number };

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** The label's name, preferring the Latin-script form the basemap shows first. */
function labelName(properties: Record<string, unknown>): string | null {
  return text(properties["name:latin"]) ?? text(properties.name_en) ?? text(properties.name);
}

/**
 * The place label among `features` (as returned by queryRenderedFeatures), or null. Larger
 * places win when labels overlap the click: a capital, then a city, a town, a village.
 */
export function placeLabelAt(features: readonly LabelFeature[]): PlaceLabel | null {
  for (const layerId of PLACE_LABEL_LAYERS) {
    for (const feature of features) {
      if (feature.layer.id !== layerId || feature.geometry.type !== "Point") continue;
      const name = feature.properties ? labelName(feature.properties) : null;
      const coords = feature.geometry.coordinates;
      if (!name || !Array.isArray(coords)) continue;
      const [lon, lat] = coords;
      if (typeof lon !== "number" || typeof lat !== "number") continue;
      return { name, lat, lon };
    }
  }
  return null;
}
