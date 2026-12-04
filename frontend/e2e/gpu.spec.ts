import { expect, test } from "@playwright/test";

/**
 * Guards playwright.config.ts GPU_ARGS: on macOS the map must render on the GPU. If a
 * Playwright or Chromium upgrade drops back to SwiftShader, every map test gets ~10x
 * slower and starts timing out under load, so fail here with the reason instead.
 */
test("on macOS, WebGL renders on the GPU, not SwiftShader", async ({ page }) => {
  test.skip(
    process.platform !== "darwin" || process.env.E2E_GPU === "0",
    "GPU check is macOS-only",
  );
  await page.setContent("<canvas></canvas>");
  const renderer = await page.evaluate(() => {
    const gl = document.querySelector("canvas")?.getContext("webgl2");
    if (!gl) return "no WebGL2";
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  });
  expect(renderer, "Headless Chromium fell back to software WebGL").not.toMatch(
    /SwiftShader|no WebGL2/,
  );
});
