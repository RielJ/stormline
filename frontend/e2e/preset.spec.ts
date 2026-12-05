import { expect, test } from "@playwright/test";

import { RISK_STYLES } from "@/features/risk/risk-style";
import {
  levelMilesRow,
  openApp,
  planWoodridgeDenver,
  routeDetail,
  routeSwitcher,
} from "./support/app";

/** A full-HD window, as in route-colours.spec.ts, which checks the same plan on the map. */
test.use({ viewport: { width: 1920, height: 1080 } });

test("E2E 1: the Woodridge → Denver preset draws 3 Routes and the Recommended route in the Route decision card", async ({
  page,
}) => {
  await openApp(page);
  await planWoodridgeDenver(page);

  // Three Route tabs in the Route decision card, best first; each panel shows its Level miles
  // and a comparative reason.
  const switcher = routeSwitcher(page);
  await expect(switcher).toHaveCount(3);
  const detail = routeDetail(page);
  for (const [index, label] of ["Route A", "Route B", "Route C"].entries()) {
    await switcher.nth(index).click();
    await expect(switcher.nth(index)).toHaveAccessibleName(new RegExp(`^${label}\\b`));
    await expect(detail).toHaveAccessibleName(new RegExp(`^${label}\\b`));
    for (const level of Object.values(RISK_STYLES)) {
      await expect(levelMilesRow(detail, level.label)).toHaveText(new RegExp(`\\d+\\.\\d mi$`));
    }
    // Route A explains why it leads; the others why they do not.
    await expect(detail.getByTestId("route-reason")).toHaveText(
      index === 0 ? /^Recommended: / : /^Not recommended: .* than Route A\./,
    );
    // Only Route A's tab carries the Recommended marker.
    await expect(switcher.nth(index).getByText("Recommended", { exact: true })).toHaveCount(
      index === 0 ? 1 : 0,
    );
  }
  await switcher.first().click();

  // Route A is the Recommended route, with the reason naming the Deciding tier.
  await expect(switcher.first()).toHaveAccessibleName(/^Route A, recommended\b/);
  await expect(detail.getByTestId("route-reason")).toHaveText(
    /^Recommended: [\d.,]+ No Travel miles, 100 fewer than Route B\. Arrives .+\.$/,
  );
  await expect(page.getByText("No safe route at this departure")).toHaveCount(0);
});
