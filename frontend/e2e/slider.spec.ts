import { expect, test, type Page, type Request } from "@playwright/test";

import type { HeatmapResponse, LonLat, PlanResponse } from "@/shared/api/types";
import { truckAt } from "@/features/playback/truck-at";
import { openApp, planWoodridgeDenver } from "./support/app";
import { projector, type Point } from "./support/map";

test.use({ reducedMotion: "no-preference" });

type Rgb = [number, number, number];

/** The page's colours in a 3×3 square around `point`. */
async function pixelsAround(page: Page, point: Point): Promise<Rgb[]> {
  const png = await page.screenshot({
    clip: { x: Math.round(point.x) - 1, y: Math.round(point.y) - 1, width: 3, height: 3 },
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

/** The centre of every Truck marker is its white arrowhead. */
const isWhite = (pixel: Rgb) => pixel.every((value) => value >= 252);

async function truckShownAt(page: Page, point: Point): Promise<boolean> {
  return (await pixelsAround(page, point)).some(isWhite);
}

/**
 * The first Slider hour up to 24 at which a Heatmap cell clear of the Routes (`clearancePx`
 * from every Route vertex, so only the Heatmap shows at its centre) differs from hour 0,
 * and that cell. The fixture weather changes only in a few hours (Iowa showers), so the
 * drag to 24 h is checked where it passes them.
 */
function changingCell(
  heatmap: HeatmapResponse,
  plan: PlanResponse,
  project: (position: LonLat) => Point,
  clearancePx = 10,
): { hour: number; point: Point } {
  const taken = plan.routes.flatMap((route) => route.polyline.map(project));
  const clear = (point: Point) =>
    taken.every((p) => Math.hypot(p.x - point.x, p.y - point.y) >= clearancePx);
  for (let hour = 1; hour <= 24; hour++) {
    for (const [i, cell] of heatmap.cells.entries()) {
      const before = heatmap.risk[0]?.[i] ?? -1;
      const after = heatmap.risk[hour]?.[i] ?? -1;
      if (before === after) continue;
      const point = project([cell.lon, cell.lat]);
      if (clear(point)) return { hour, point };
    }
  }
  throw new Error("No Heatmap cell clear of the Routes changes in the first 24 hours");
}

test("E2E 2: dragging the slider to 24 h changes the Heatmap and moves the Truck marker without a request; Drive plays and Esc ends it", async ({
  page,
}) => {
  await openApp(page);
  const heatmapResponse = page.waitForResponse((response) =>
    /\/api\/heatmap\/[^/]+$/.test(new URL(response.url()).pathname),
  );
  const plan = await planWoodridgeDenver(page);
  const heatmap: HeatmapResponse = await (await heatmapResponse).json();

  const thumb = page.getByRole("slider", { name: "Hours after departure" });
  await expect(thumb).toHaveAttribute("aria-valuenow", "0");

  const project = await projector(page, plan);
  const [routeA] = plan.routes;
  if (!routeA) throw new Error("The plan has no Route");
  const truckAt24 = project(truckAt(routeA, 24).lngLat);
  const change = changingCell(heatmap, plan, project);
  // The pixel checks read the map, so no white card may sit over it.
  await expect(page.getByTestId("planning-status")).toHaveCount(0);

  // At hour 0 the Route A truck is still at the origin, not at its hour-24 place.
  await expect
    .poll(() => truckShownAt(page, project(truckAt(routeA, 0).lngLat)), { timeout: 15_000 })
    .toBe(true);
  expect(await truckShownAt(page, truckAt24)).toBe(false);
  const cellAtStart = JSON.stringify(await pixelsAround(page, change.point));

  // Drag the thumb to 24 h, recording every request the page makes meanwhile. On the way
  // it holds at the hour where the Heatmap cell differs from hour 0.
  const requests: Request[] = [];
  const record = (request: Request) => requests.push(request);
  page.on("request", record);
  const track = await page.locator('[data-slot="slider"]').boundingBox();
  const start = await thumb.boundingBox();
  if (!track || !start) throw new Error("The slider is not on the page");
  const xAt = (hour: number) => track.x + (track.width * hour) / 48;
  const y = track.y + track.height / 2;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  // Few steps: each one changes the hour and waits for a rendered frame.
  await page.mouse.move(xAt(change.hour), y, { steps: 3 });
  await expect(thumb).toHaveAttribute("aria-valuenow", String(change.hour));
  await expect
    .poll(async () => JSON.stringify(await pixelsAround(page, change.point)), {
      message: `the Heatmap cell's colour at hour ${change.hour}`,
      // A screenshot per sample; under loaded software WebGL one can take seconds.
      timeout: 15_000,
    })
    .not.toBe(cellAtStart);
  await page.mouse.move(xAt(24), y, { steps: 4 });
  await page.mouse.up();
  await expect(thumb).toHaveAttribute("aria-valuenow", "24");
  await expect(page.getByText("Heatmap +24 h")).toBeVisible();
  page.off("request", record);
  expect(requests.map((request) => request.url())).toEqual([]);

  // The Route A truck has moved to its hour-24 place. Each sample is a screenshot, and under
  // five software-WebGL workers one can take 5 s, so the default 5 s poll may get one sample.
  await expect.poll(() => truckShownAt(page, truckAt24), { timeout: 15_000 }).toBe(true);

  // Drive starts playback; Esc ends it and the controls return to idle.
  await page.getByRole("button", { name: "Drive Route A" }).click();
  const pause = page.getByRole("button", { name: "Pause" });
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("truck-card")).toBeVisible();
  await expect(page.getByRole("button", { name: "Exit playback" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("truck-card")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Drive Route A" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  // Exit stays until the camera is back at the overview (about 1.7 s of moves). Under
  // software WebGL on a busy machine a frame can take seconds, so allow more than 5 s.
  await expect(page.getByRole("button", { name: "Exit playback" })).toHaveCount(0, {
    timeout: 15_000,
  });
});
