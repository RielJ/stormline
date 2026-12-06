import { expect, type Page, type Request } from "@playwright/test";

import type { PlanResponse, PlanRoute } from "@/shared/api/types";
import { routeLabel } from "@/features/routes/route-format";

/** The Day Shift dock: the region "Route timeline". */
export function dock(page: Page) {
  return page.getByRole("region", { name: "Route timeline" });
}

/** The dock's lane buttons (`Route X, …`), which hide when the dock collapses. */
export function laneButtons(page: Page) {
  return dock(page).getByRole("button", { name: /^Route [A-Z], / });
}

/** The dock's collapse and expand button. */
export function dockToggle(page: Page, state: "expanded" | "collapsed") {
  return dock(page).getByRole("button", {
    name: state === "expanded" ? "Collapse timeline" : "Expand timeline",
  });
}

/** The slider "Hours after departure". */
export function hourThumb(page: Page) {
  return page.getByRole("slider", { name: "Hours after departure" });
}

/** The whole Slider hour the dock shows. */
export async function shownHour(page: Page): Promise<number> {
  return Number(await hourThumb(page).getAttribute("aria-valuenow"));
}

/** The status pill shown while a playback runs. */
export function playbackPill(page: Page) {
  return page.getByTestId("playback-pill");
}

/** The pill's note while the playback fast-forwards through an Hours of Service rest. */
export function restNote(page: Page) {
  return page.getByTestId("playback-rest");
}

/** The Truck card anchored beside the driven Truck. */
export function truckCard(page: Page) {
  return page.getByTestId("truck-card");
}

/** The Planned layout's side cards: the Trip card (left) and the Route decision (right). */
export function sideCards(page: Page) {
  return { left: page.getByTestId("planned-left"), right: page.getByTestId("planned-right") };
}

/** A radio in the dock's speed group: "0.5×", "1×" or "2×". */
export function speedRadio(page: Page, speed: "0.5×" | "1×" | "2×") {
  return dock(page)
    .getByRole("radiogroup", { name: "Playback speed" })
    .getByRole("radio", { name: speed, exact: true });
}

/** A radio in the dock's camera view group: "Chase" or "Route view". */
export function viewRadio(page: Page, view: "Chase" | "Route view") {
  return dock(page)
    .getByRole("radiogroup", { name: "Camera view" })
    .getByRole("radio", { name: view, exact: true });
}

/** The Drive button of the dock for `route`, under the name it has when idle. */
export function driveButton(page: Page, plan: PlanResponse, route: PlanRoute) {
  const index = plan.routes.findIndex((r) => r.id === route.id);
  return dock(page).getByRole("button", { name: `Drive ${routeLabel(index)}` });
}

/** The Route Drive plays when nothing else is selected: the Recommended one. */
export function recommendedRoute(plan: PlanResponse): PlanRoute {
  const route = plan.routes.find((r) => r.id === plan.recommendation.route_id);
  if (!route) throw new Error("The plan has no Recommended Route");
  return route;
}

/** The playback button that is pressed (`aria-pressed`): Pause, Resume or Replay. */
export function sessionButton(page: Page, name: "Pause" | "Resume" | "Replay") {
  return dock(page).getByRole("button", { name, exact: true });
}

/** Ends the playback with the pill's ✕ and waits for the camera and cards to come back. */
export async function exitPlayback(page: Page): Promise<void> {
  await playbackPill(page).getByRole("button", { name: "Exit playback" }).click();
  await expect(playbackPill(page)).toHaveCount(0, { timeout: 15_000 });
}

/** Lets `n` rendered frames pass: the outcome of a pause is that frames no longer move it. */
export async function frames(page: Page, n: number): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count;
        const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
    n,
  );
}

/**
 * Moves the slider to `hour` with the keyboard (ArrowRight, Home, then ArrowRight): a scrub,
 * which pauses a running playback and fetches nothing.
 */
export async function scrubTo(page: Page, hour: number): Promise<void> {
  const thumb = hourThumb(page);
  await thumb.focus();
  // Only a change of hour pauses a playing session. Home alone changes nothing during hour 0,
  // so the playback could reach hour 1 before the first ArrowRight and land one hour late.
  await thumb.press("ArrowRight");
  await thumb.press("Home");
  for (let h = 0; h < hour; h++) await thumb.press("ArrowRight");
  await expect(thumb).toHaveAttribute("aria-valuenow", String(hour));
}

/** Records every request the page makes until `stop()`, which returns their URLs. */
export function recordRequests(page: Page): { stop: () => string[] } {
  const seen: Request[] = [];
  const record = (request: Request) => seen.push(request);
  page.on("request", record);
  return {
    stop: () => {
      page.off("request", record);
      return seen.map((r) => r.url());
    },
  };
}
