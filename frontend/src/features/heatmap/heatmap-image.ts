import type { HeatmapResponse, RiskLevel } from "@/shared/api/types";
import { RISK_STYLES } from "@/features/risk/risk-style";

/** Risk values in the Heatmap response: -1 Unknown, then 0 Low .. 4 No Travel. */
const LEVEL_BY_VALUE: ReadonlyMap<number, RiskLevel> = new Map([
  [-1, "unknown"],
  [0, "low"],
  [1, "moderate"],
  [2, "high"],
  [3, "severe"],
  [4, "no_travel"],
]);

export function riskLevelOf(value: number): RiskLevel {
  return LEVEL_BY_VALUE.get(value) ?? "unknown";
}

/** One RGBA pixel per grid cell over the bbox, row 0 at the north edge. */
export type HeatmapImage = {
  width: number;
  height: number;
  /** width * height * 4 bytes. */
  pixels: Uint8ClampedArray<ArrayBuffer>;
};

type GridShape = Pick<HeatmapResponse, "bbox" | "cell_deg" | "cells">;

/** Pixel index of every cell: the grid is `cell_deg` wide, which varies from Trip to Trip. */
function cellPixels({ bbox, cell_deg: cellDeg, cells }: GridShape) {
  const [west, south, east, north] = bbox;
  const width = Math.max(1, Math.round((east - west) / cellDeg));
  const height = Math.max(1, Math.round((north - south) / cellDeg));
  const index = cells.map(({ lat, lon }) => {
    const col = Math.min(width - 1, Math.max(0, Math.floor((lon - west) / cellDeg)));
    const row = Math.min(height - 1, Math.max(0, Math.floor((north - lat) / cellDeg)));
    return row * width + col;
  });
  return { width, height, index };
}

const NEIGHBOURS = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
] as const;

/**
 * Give each empty pixel next to a cell that cell's colour at alpha 0. Linear filtering
 * then fades a cell's edge to transparent in its own colour instead of through black.
 */
function bleedEdges(pixels: Uint8ClampedArray, width: number, height: number): void {
  const source = pixels.slice();
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const at = (row * width + col) * 4;
      if (source[at + 3] !== 0) continue;
      for (const [dx, dy] of NEIGHBOURS) {
        const x = col + dx;
        const y = row + dy;
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const from = (y * width + x) * 4;
        if (source[from + 3] === 0) continue;
        pixels[at] = source[from] ?? 0;
        pixels[at + 1] = source[from + 1] ?? 0;
        pixels[at + 2] = source[from + 2] ?? 0;
        break;
      }
    }
  }
}

/**
 * One image per Slider hour, coloured like the Checkpoints (`RISK_STYLES`). Cells outside
 * the Corridor stay transparent. Computed once per Heatmap; the slider only picks one.
 */
export function heatmapImages(heatmap: HeatmapResponse): HeatmapImage[] {
  const { width, height, index } = cellPixels(heatmap);
  return heatmap.risk.map((hourRisk) => {
    const pixels = new Uint8ClampedArray(width * height * 4);
    index.forEach((pixel, cell) => {
      const [r, g, b] = RISK_STYLES[riskLevelOf(hourRisk[cell] ?? -1)].color;
      pixels.set([r, g, b, 255], pixel * 4);
    });
    bleedEdges(pixels, width, height);
    return { width, height, pixels };
  });
}
