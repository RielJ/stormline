import { COORDINATE_SYSTEM, type Layer } from "@deck.gl/core";
import { BitmapLayer } from "@deck.gl/layers";
import { useMemo } from "react";

import type { HeatmapResponse } from "@/shared/api/types";
import { heatmapImages } from "@/features/heatmap/heatmap-image";

const NO_LAYERS: Layer[] = [];
const OPACITY = 0.5;
/** Linear filtering blends neighbouring cells on the GPU, so the grid draws smooth. */
const SMOOTH = { minFilter: "linear", magFilter: "linear" } as const;

/**
 * One BitmapLayer per Slider hour, all uploaded to the GPU when the Heatmap arrives.
 * Changing `hour` only flips which layer is visible; nothing is recomputed or fetched.
 */
export function useHeatmapLayers(heatmap: HeatmapResponse | undefined, hour: number): Layer[] {
  const images = useMemo(
    () =>
      heatmap
        ? heatmapImages(heatmap).map(
            ({ width, height, pixels }) => new ImageData(pixels, width, height),
          )
        : [],
    [heatmap],
  );

  return useMemo(() => {
    if (!heatmap || images.length === 0) return NO_LAYERS;
    const [west, south, east, north] = heatmap.bbox;
    return images.map(
      (image, h) =>
        new BitmapLayer({
          id: `heatmap-hour-${h}`,
          image,
          bounds: [west, south, east, north],
          // Cells are square in degrees: stretch the image in lon/lat, not Web Mercator.
          _imageCoordinateSystem: COORDINATE_SYSTEM.LNGLAT,
          textureParameters: SMOOTH,
          opacity: OPACITY,
          visible: h === hour,
        }),
    );
  }, [heatmap, images, hour]);
}
