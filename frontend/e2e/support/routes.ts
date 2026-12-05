import { expect, type Page } from "@playwright/test";

import type { LonLat, PlanRoute } from "@/shared/api/types";
import { keyNodes } from "@/features/routes/key-nodes";
import { cameraPads, fitPadding } from "@/shared/layout/layout-metrics";
import type { Point } from "./map";

/** Web Mercator in world units of 0..1, y down. */
function mercator([lon, lat]: LonLat): Point {
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: (lon + 180) / 360,
    y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI),
  };
}

export type Project = (position: LonLat) => Point;

/** The key-node pins on the map; with `routeId`, only that Route's. */
export function keyNodePins(page: Page, routeId?: string) {
  const pins = page.getByTestId("key-node-pin");
  return routeId ? pins.and(page.locator(`[data-route-id="${routeId}"]`)) : pins;
}

/**
 * Resolves once the camera has stopped: every key-node pin (HTML markers that follow the
 * camera) is where it was 250 ms before. Unlike a whole-map screenshot, it ignores what moves
 * on its own, such as micro-trips under full motion.
 */
export async function cameraSettled(page: Page): Promise<void> {
  const pins = keyNodePins(page);
  await expect(pins.first()).toBeVisible();
  let previous: string | undefined;
  await expect
    .poll(
      async () => {
        const boxes = JSON.stringify(
          await pins.evaluateAll((all) =>
            all.map((pin) => {
              const r = pin.getBoundingClientRect();
              return [Math.round(r.x), Math.round(r.y)];
            }),
          ),
        );
        const same = boxes === previous;
        previous = boxes;
        return same;
      },
      { timeout: 15_000, intervals: [250] },
    )
    .toBe(true);
}

/** The map controls' **Focus Route** button. */
export function focusRouteButton(page: Page) {
  return page.getByRole("group", { name: "Map controls" }).getByRole("button", {
    name: "Focus Route",
  });
}

/** The map controls' **Show all Checkpoints** chip (a toggle button). */
export function showAllChip(page: Page) {
  return page.getByRole("group", { name: "Map controls" }).getByRole("button", {
    name: "Show all Checkpoints",
  });
}

/** The anchored Checkpoint card. */
export function checkpointCard(page: Page) {
  return page.getByRole("dialog", { name: /^Checkpoint · mile / });
}

/** "mile 1,234", as the card and the tooltip write a Checkpoint's place. */
export function milepost(mi: number): string {
  return `mile ${Math.round(mi).toLocaleString("en-US")}`;
}

/**
 * Where positions land on the page at the current camera, whatever it is. The selected
 * Route's key-node pins are HTML markers centred on their coordinates, so two of them fix the
 * Mercator scale and offset (the map is never rotated or tilted here).
 */
export async function projectorFromPins(page: Page, route: PlanRoute): Promise<Project> {
  await cameraSettled(page);
  const nodes = keyNodes(route);
  const pins = keyNodePins(page, route.id);
  await expect(pins).toHaveCount(nodes.length);
  const placed: { world: Point; screen: Point }[] = [];
  for (const [i, node] of nodes.entries()) {
    const box = await pins.nth(i).boundingBox();
    if (!box) continue;
    placed.push({
      world: mercator(node.position),
      screen: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    });
  }
  // The two pins farthest apart give the best scale.
  let best: [(typeof placed)[number], (typeof placed)[number]] | null = null;
  let far = 0;
  for (const a of placed) {
    for (const b of placed) {
      const d = Math.hypot(a.world.x - b.world.x, a.world.y - b.world.y);
      if (d > far) {
        far = d;
        best = [a, b];
      }
    }
  }
  if (!best) throw new Error(`Route ${route.id} has fewer than two key-node pins on the page`);
  const [a, b] = best;
  const scale =
    Math.hypot(a.screen.x - b.screen.x, a.screen.y - b.screen.y) /
    Math.hypot(a.world.x - b.world.x, a.world.y - b.world.y);
  const ox = placed.reduce((s, p) => s + p.screen.x - p.world.x * scale, 0) / placed.length;
  const oy = placed.reduce((s, p) => s + p.screen.y - p.world.y * scale, 0) / placed.length;
  return (position) => {
    const w = mercator(position);
    return { x: ox + w.x * scale, y: oy + w.y * scale };
  };
}

/** The map area the layout's cards, controls and dock leave clear, in page px. */
export async function clearMapArea(page: Page) {
  const box = await page.locator(".maplibregl-map").boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error("The map is not on the page");
  const pad = fitPadding(cameraPads(viewport).idle, box);
  return {
    left: box.x + pad.left,
    top: box.y + pad.top,
    right: box.x + box.width - pad.right,
    bottom: box.y + box.height - pad.bottom,
  };
}

/**
 * How far apart the key-node pins spread on the page, in px: the larger side of the box
 * around their centres. Zooming in a level around the map's centre doubles it.
 */
function pinSpread(page: Page): Promise<number> {
  return keyNodePins(page).evaluateAll((all) => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const pin of all) {
      const r = pin.getBoundingClientRect();
      xs.push(r.x + r.width / 2);
      ys.push(r.y + r.height / 2);
    }
    if (xs.length === 0) return 0;
    return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  });
}

/** Whether the **Show all Checkpoints** chip shows, given a moment to render after a move. */
function chipShown(page: Page): Promise<boolean> {
  return showAllChip(page)
    .waitFor({ state: "visible", timeout: 500 })
    .then(
      () => true,
      () => false,
    );
}

/**
 * Zooms the map in a step at a time around its centre (MapLibre's `+` key) until the **Show
 * all Checkpoints** chip appears, then turns it on if it is off. The chip appears only once the selected
 * Route's markers stand apart on screen.
 *
 * Each step waits for its zoom to happen (the pins spread out) before waiting for the camera
 * to stop. On a busy machine the ease can start more than 250 ms after the key press, and
 * `cameraSettled` alone would then pass before it, so the next press would land mid-ease,
 * where MapLibre adds its level to the zoom reached so far and part of the step is lost.
 */
export async function showAllCheckpoints(page: Page): Promise<void> {
  const chip = showAllChip(page);
  const canvas = page.locator("canvas.maplibregl-canvas");
  await cameraSettled(page);
  for (let step = 0; step < 8 && !(await chipShown(page)); step++) {
    const before = await pinSpread(page);
    await canvas.focus();
    await page.keyboard.press("Equal");
    // A `+` eases one zoom level in, which doubles the spread; 1.2 times shows it has begun.
    await expect
      .poll(() => pinSpread(page), {
        message: `The map zooms in on step ${step + 1}`,
        timeout: 15_000,
      })
      .toBeGreaterThan(before * 1.2);
    await cameraSettled(page);
  }
  await expect(chip).toBeVisible();
  if ((await chip.getAttribute("aria-pressed")) !== "true") await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * The indexes of `route`'s Checkpoints whose dot shows clear of every other dot and key-node
 * pin, inside the map area the layout leaves clear, so a click or a colour check there is its
 * own. In Route order.
 */
export async function clickableCheckpoints(
  page: Page,
  {
    route,
    project,
    clearancePx = 16,
  }: { route: PlanRoute; project: Project; clearancePx?: number },
): Promise<{ index: number; point: Point }[]> {
  const area = await clearMapArea(page);
  const dots = route.checkpoints.map((cp) => project(cp.position));
  const pins = keyNodes(route).map((node) => project(node.position));
  return dots.flatMap((point, index) => {
    const inside =
      point.x > area.left + clearancePx &&
      point.x < area.right - clearancePx &&
      point.y > area.top + clearancePx &&
      point.y < area.bottom - clearancePx;
    const clear =
      dots.every((other, j) => j === index || distance(point, other) >= clearancePx) &&
      pins.every((pin) => distance(point, pin) >= clearancePx);
    return inside && clear ? [{ index, point }] : [];
  });
}

/** Clicks Checkpoint `index` of `route` at `point` until its anchored card opens. */
export async function openCheckpointAt(
  page: Page,
  { route, index, point }: { route: PlanRoute; index: number; point: Point },
) {
  const checkpoint = route.checkpoints[index];
  if (!checkpoint) throw new Error(`Route ${route.id} has no Checkpoint ${index}`);
  const card = checkpointCard(page);
  await expect(async () => {
    // Leave and re-enter, so deck.gl picks again even if the pointer was already there.
    await page.mouse.move(point.x + 40, point.y + 40);
    await page.mouse.click(point.x, point.y);
    await expect(card).toContainText(milepost(checkpoint.distance_mi), { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  return card;
}
