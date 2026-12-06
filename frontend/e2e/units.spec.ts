import { expect, test } from "@playwright/test";

import { editTrip, nextPlan, openWoodridgeDenver, routeDetail } from "./support/app";

test("the Units switch converts every figure, the inputs included, and survives a reload", async ({
  page,
}) => {
  const plan = await openWoodridgeDenver(page);
  const route = plan.routes.find((r) => r.id === plan.recommendation.route_id);
  if (!route) throw new Error("No recommended Route");
  const km = Math.round(route.distance_mi * 1.609344).toLocaleString("en-US");

  const card = page.getByRole("region", { name: "Trip" });
  const units = card.getByRole("radiogroup", { name: "Units" });
  const detail = routeDetail(page);
  await expect(units.getByRole("radio", { checked: true })).toHaveText("mi");
  await expect(detail).toContainText(`${Math.round(route.distance_mi).toLocaleString("en-US")} mi`);
  await expect(card).toContainText("42,000 lb");
  await expect(card).toContainText("Every 25 mi");

  const sent: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith("/api/")) sent.push(`${r.method()} ${url.pathname}`);
  });
  await units.getByRole("radio", { name: /^Metric/ }).click();

  // The Route detail, the Level miles, the dock and the Trip card read metric.
  await expect(detail).toContainText(`${km} km`);
  await expect(detail.getByRole("list", { name: "Level miles" })).not.toContainText(" mi");
  await expect(page.getByText(/· [\d,]+ km$/).first()).toBeVisible();
  await expect(card).toContainText("19,051 kg");
  await expect(card).toContainText("Every 40 km");
  await expect(card).not.toContainText(" lb");
  // A display preference: switching it sends no request.
  expect(sent).toEqual([]);

  // So do the Trip inputs in the editor.
  const editor = await editTrip(page);
  const weight = editor.getByLabel("Load weight", { exact: true });
  await expect(weight).toHaveValue("19,051");
  await expect(weight).toHaveAttribute("placeholder", "e.g. 19,000");
  await expect(editor.getByText("kg", { exact: true })).toBeVisible();
  // Trip details is always shown.
  await expect(editor.getByRole("radio", { name: "Every 40 km" })).toBeVisible();
  // The editor's Units switch is the same global preference.
  await expect(
    editor.getByRole("radiogroup", { name: "Units" }).getByRole("radio", { checked: true }),
  ).toHaveText("km");

  // Typing in kg stores pounds: 20,000 kg is 44,092 lb, so the plan asks for that.
  const heavier = nextPlan(page, (request) => request.load_lb === 44_092);
  await weight.fill("20,000");
  await weight.press("Enter");
  await editor.getByRole("button", { name: "Re-plan Trip", exact: true }).click();
  await heavier;

  // A display preference, so it survives a reload; the plan request does not change.
  await page.reload();
  await expect(units.getByRole("radio", { checked: true })).toHaveText("km");
  const again = await editTrip(page);
  await expect(again.getByLabel("Load weight", { exact: true })).toHaveValue("20,000");
});
