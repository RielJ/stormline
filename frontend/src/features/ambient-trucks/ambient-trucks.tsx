import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { useEffect } from "react";
import { useMap } from "react-map-gl/maplibre";

import { usePrefersReducedMotion } from "@/shared/lib/use-prefers-reduced-motion";
import { FLEET, placeTruck } from "@/features/ambient-trucks/fleet";

const SOURCE = "ambient-trucks";
const LAYER = "ambient-trucks";
const ICON = "ambient-truck";
/** About 30 updates a second is smooth at continental zoom and halves the tiling work. */
const FRAME_MS = 33;

/** A top-down truck pointing north: a dark cab ahead of a light trailer, at 2× pixels. */
function truckIcon(): ImageData {
  const ratio = 2;
  const width = 10 * ratio;
  const height = 24 * ratio;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  ctx.scale(ratio, ratio);
  ctx.lineWidth = 1;
  // Trailer
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#64748b";
  ctx.beginPath();
  ctx.roundRect(1, 8, 8, 15, 1.5);
  ctx.fill();
  ctx.stroke();
  // Cab
  ctx.fillStyle = "#334155";
  ctx.beginPath();
  ctx.roundRect(1.5, 1, 7, 6, 2);
  ctx.fill();
  return ctx.getImageData(0, 0, width, height);
}

function fleetAt(seconds: number): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: FLEET.map((truck) => {
      const at = placeTruck(truck, seconds);
      return {
        type: "Feature",
        properties: { bearing: at.bearing },
        geometry: { type: "Point", coordinates: [at.lon, at.lat] },
      };
    }),
  };
}

/** The first label layer, so trucks drive under the place names. */
function firstSymbolLayer(map: MapLibreMap): string | undefined {
  return map.getStyle().layers.find((layer) => layer.type === "symbol")?.id;
}

/** Adds the trucks and animates them until the returned function removes them. */
function runTrucks(map: MapLibreMap): () => void {
  const started = performance.now();
  if (!map.hasImage(ICON)) map.addImage(ICON, truckIcon(), { pixelRatio: 2 });
  map.addSource(SOURCE, { type: "geojson", data: fleetAt(0) });
  map.addLayer(
    {
      id: LAYER,
      type: "symbol",
      source: SOURCE,
      layout: {
        "icon-image": ICON,
        "icon-rotate": ["get", "bearing"],
        "icon-rotation-alignment": "map",
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "icon-size": ["interpolate", ["linear"], ["zoom"], 3, 0.75, 6, 1],
      },
      paint: { "icon-opacity": 0, "icon-opacity-transition": { duration: 600, delay: 0 } },
    },
    firstSymbolLayer(map),
  );
  map.setPaintProperty(LAYER, "icon-opacity", 0.9);
  map.getContainer().dataset.ambientTrucks = "on";

  let frame = 0;
  let last = 0;
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    if (now - last < FRAME_MS) return;
    last = now;
    map.getSource<GeoJSONSource>(SOURCE)?.setData(fleetAt((now - started) / 1000));
  };
  frame = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(frame);
    delete map.getContainer().dataset.ambientTrucks;
    // The map may already be gone (unmount) or mid style swap.
    if (!map.style) return;
    if (map.getLayer(LAYER)) map.removeLayer(LAYER);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
  };
}

/**
 * Rendered inside `<Map>` while no Trip is planned: a handful of trucks driving the
 * interstates so the empty map feels alive. MapLibre moves them; React does not re-render
 * per frame. Off when the system asks for reduced motion.
 */
export function AmbientTrucks() {
  const map = useMap().current?.getMap();
  const reduced = usePrefersReducedMotion();

  useEffect(() => {
    if (!map || reduced) return;
    let stop: (() => void) | null = null;
    const start = () => {
      stop = runTrucks(map);
    };
    if (map.isStyleLoaded()) start();
    else map.once("idle", start);
    return () => {
      map.off("idle", start);
      stop?.();
    };
  }, [map, reduced]);

  return null;
}
