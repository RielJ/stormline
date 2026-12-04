import { expect, test } from "@playwright/test";

import { nextPlan, openApp, planWoodridgeDenver, routeDetail } from "./support/app";

test("the Units switch converts every figure, the inputs included, and survives a reload", async ({
  page,
}) => {
  await openApp(page);
  const plan = await planWoodridgeDenver(page);
  const route = plan.routes.find((r) => r.id === plan.recommendation.route_id);
  if (!route) throw new Error("No recommended Route");
  const km = Math.round(route.distance_mi * 1.609344).toLocaleString("en-US");

  const units = page.getByRole("radiogroup", { name: "Units" });
  const detail = routeDetail(page);
  const weight = page.getByLabel("Load weight", { exact: true });
  await expect(units.getByRole("radio", { checked: true })).toHaveText("mi");
  await expect(detail).toContainText(`${Math.round(route.distance_mi).toLocaleString("en-US")} mi`);

  await units.getByRole("radio", { name: /^Metric/ }).click();

  // The Route detail, the Level miles, the dock and the Trip inputs all read metric.
  await expect(detail).toContainText(`${km} km`);
  await expect(detail.getByRole("list", { name: "Level miles" })).not.toContainText(" mi");
  await expect(page.getByText(/· [\d,]+ km$/).first()).toBeVisible();
  await expect(weight).toHaveValue("19,051");
  await expect(page.getByText("kg", { exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Every 40 km" })).toBeVisible();

  // Typing in kg stores pounds: 20,000 kg is 44,092 lb, so the plan asks for that.
  const heavier = nextPlan(page, (request) => request.load_lb === 44_092);
  await weight.fill("20,000");
  await weight.press("Enter");
  await heavier;

  // A display preference, so it survives a reload; the plan request does not change.
  await page.reload();
  await expect(units.getByRole("radio", { checked: true })).toHaveText("km");
  await expect(weight).toHaveValue("20,000");
});
