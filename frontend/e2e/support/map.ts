import { createHash } from "node:crypto";

import { expect, type Page } from "@playwright/test";

import type { Checkpoint, LonLat, PlanResponse } from "@/shared/api/types";
import { cameraPads, fitPadding } from "@/shared/layout/layout-metrics";

export type Rgb = [number, number, number];
export type Point = { x: number; y: number };

/** Web Mercator in world units of 0..1, y down. */
function mercator([lon, lat]: LonLat): Point {
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: (lon + 180) / 360,
    y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI),
  };
}

type Project = (position: LonLat) => Point;

/**
 * What the camera looks like now. MapLibre places every HTML marker (key-node pins, endpoint
 * pins, the Truck card) with an inline `transform` it rewrites on each camera frame, and
 * nothing else writes it, so the markers' transforms change exactly when the camera moves.
 * Unlike pixels, they ignore what moves on its own, such as micro-trips and weather pockets
 * under full motion. With no marker on the map, a screenshot of it stands in: that only
 * happens before any pin is placed, and those specs run with reduced motion, where nothing
 * on the map moves unless the camera does.
 */
export async function cameraState(page: Page): Promise<string> {
  const map = page.locator(".maplibregl-map");
  const transforms = await map
    .locator(".maplibregl-marker")
    .evaluateAll((markers) => markers.map((marker) => (marker as HTMLElement).style.transform));
  if (transforms.length > 0) return `markers:${JSON.stringify(transforms)}`;
  const shot = await map.screenshot({ animations: "allow" });
  return `pixels:${createHash("sha1").update(shot).digest("hex")}`;
}

/**
 * Resolves once the camera has held still for 250 ms (`cameraState`). The camera eases to the
 * Routes over FIT_DURATION_MS; on a busy machine the ease starts late and runs long, and a
 * point projected for the final frame lands somewhere else until it ends.
 */
export async function mapSettled(page: Page): Promise<void> {
  let previous: string | undefined;
  await expect
    .poll(
      async () => {
        const state = await cameraState(page);
        const same = state === previous;
        previous = state;
        return same;
      },
      { message: "The map camera holds still", timeout: 15_000, intervals: [250] },
    )
    .toBe(true);
}

/**
 * Where positions land on the page once the map has framed `plan`. MapLibre's fitBounds
 * centres the box's Mercator midpoint in the map less the padding (the layout's idle pad,
 * which keeps the cards and the dock clear) and picks the zoom at which the box fills that
 * area, so the camera follows from the Routes and the map's size alone.
 */
export async function projector(page: Page, plan: PlanResponse): Promise<Project> {
  // The key-node pins show once the reveal has settled, after the camera's fit has begun, so
  // from then on `mapSettled` follows the camera through them, never through pixels.
  await expect(page.getByTestId("key-node-pin").first()).toBeVisible({ timeout: 15_000 });
  await mapSettled(page);
  const box = await page.locator(".maplibregl-map").boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error("The map is not on the page");
  const pad = fitPadding(cameraPads(viewport).idle, box);
  const inner = {
    x: box.x + pad.left,
    y: box.y + pad.top,
    width: box.width - pad.left - pad.right,
    height: box.height - pad.top - pad.bottom,
  };

  let west = Infinity;
  let east = -Infinity;
  let north = Infinity;
  let south = -Infinity;
  for (const route of plan.routes) {
    for (const position of route.polyline) {
      const p = mercator(position);
      west = Math.min(west, p.x);
      east = Math.max(east, p.x);
      north = Math.min(north, p.y);
      south = Math.max(south, p.y);
    }
  }
  const scale = Math.min(inner.width / (east - west), inner.height / (south - north));
  return (position) => {
    const p = mercator(position);
    return {
      x: inner.x + inner.width / 2 + (p.x - (west + east) / 2) * scale,
      y: inner.y + inner.height / 2 + (p.y - (north + south) / 2) * scale,
    };
  };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export type PlacedCheckpoint = { routeId: string; checkpoint: Checkpoint; point: Point };

/**
 * Checkpoints whose dot no other Checkpoint touches on screen (`clearancePx` to the nearest
 * one), so their colour and tooltip are their own.
 */
export function isolatedCheckpoints(
  plan: PlanResponse,
  project: Project,
  clearancePx = 16,
): PlacedCheckpoint[] {
  const placed = plan.routes.flatMap((route) =>
    route.checkpoints.map((checkpoint) => ({
      routeId: route.id,
      checkpoint,
      point: project(checkpoint.position),
    })),
  );
  return placed.filter((a) =>
    placed.every((b) => a === b || distance(a.point, b.point) >= clearancePx),
  );
}

/**
 * A point on Route `routeId`'s line `clearancePx` from every Checkpoint and every other
 * Route's vertices, so only that Route's colour shows there.
 */
export function pointOnRouteOnly(
  plan: PlanResponse,
  project: Project,
  routeId: string,
  clearancePx = 7,
): Point {
  // Whole pixels taken by anything else; tens of thousands of vertices collapse to a few.
  const taken = new Set<string>();
  const key = (x: number, y: number) => `${x},${y}`;
  for (const route of plan.routes) {
    const positions = [
      ...route.checkpoints.map((cp) => cp.position),
      ...(route.id === routeId ? [] : route.polyline),
    ];
    for (const position of positions) {
      const { x, y } = project(position);
      taken.add(key(Math.round(x), Math.round(y)));
    }
  }
  const clear = ({ x, y }: Point) => {
    for (let dx = -clearancePx; dx <= clearancePx; dx++) {
      for (let dy = -clearancePx; dy <= clearancePx; dy++) {
        if (dx * dx + dy * dy > clearancePx * clearancePx) continue;
        if (taken.has(key(Math.round(x) + dx, Math.round(y) + dy))) return false;
      }
    }
    return true;
  };

  const route = plan.routes.find((r) => r.id === routeId);
  if (!route) throw new Error(`No Route ${routeId}`);
  const point = route.polyline.map(project).find(clear);
  if (!point) throw new Error(`Route ${routeId} has no point clear of the others`);
  return point;
}

/** The colours of a small square of the page around `point`, decoded in the page. */
export async function pixelsAround(page: Page, point: Point, radius = 1): Promise<Rgb[]> {
  const size = radius * 2 + 1;
  const png = await page.screenshot({
    clip: {
      x: Math.round(point.x) - radius,
      y: Math.round(point.y) - radius,
      width: size,
      height: size,
    },
    animations: "allow",
  });
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No 2D canvas");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const out: [number, number, number][] = [];
    for (let i = 0; i < data.length; i += 4)
      out.push([data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0]);
    return out;
  }, png.toString("base64"));
}

function near(a: Rgb, b: Rgb, tolerance = 12): boolean {
  return a.every((value, i) => Math.abs(value - (b[i] ?? 0)) <= tolerance);
}

/** Waits until the map shows `color` at `point` (e.g. once the fit animation ends). */
export async function expectColorAt(
  page: Page,
  { point, color, what }: { point: Point; color: readonly number[]; what: string },
): Promise<void> {
  const rgb: Rgb = [color[0] ?? 0, color[1] ?? 0, color[2] ?? 0];
  await expect
    .poll(async () => (await pixelsAround(page, point)).some((pixel) => near(pixel, rgb)), {
      message: `${what} drawn in rgb(${rgb.join(" ")})`,
      timeout: 15_000,
    })
    .toBe(true);
}

/**
 * Moves the pointer onto `checkpoint` and returns its tooltip, which names the Route by its
 * card letter: `routeLetter` "A" for the plan's first Route.
 */
export async function hoverCheckpoint(
  page: Page,
  { point, routeLetter, checkpoint }: { point: Point; routeLetter: string; checkpoint: Checkpoint },
) {
  const tooltip = page.getByRole("tooltip");
  const heading = `Route ${routeLetter} · mile ${Math.round(checkpoint.distance_mi).toLocaleString("en-US")}`;
  await expect(async () => {
    // Leave and re-enter, so deck.gl picks again even if the pointer was already there.
    await page.mouse.move(point.x + 40, point.y + 40);
    await page.mouse.move(point.x, point.y);
    await expect(tooltip).toContainText(heading, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  return tooltip;
}

/**
 * Moves the pointer off the map, in one step, onto the Trip card: a real element outside the
 * map container, so nothing on the map stays hovered or keeps its tooltip. (The page's
 * corner is still the map, which fills the page under the cards.)
 */
export async function leaveMap(page: Page): Promise<void> {
  const box = await page.getByRole("region", { name: "Trip", exact: true }).boundingBox();
  if (!box) throw new Error("The Trip card is not on the page");
  await page.mouse.move(box.x + box.width / 2, box.y + 12);
}
