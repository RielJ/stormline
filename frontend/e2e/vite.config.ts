import { mergeConfig } from "vite";

// The app's own config, so the E2E build never drifts from it; only ports and outDir change.
// eslint-disable-next-line no-restricted-imports -- the frontend root is outside the @/ alias (src/).
import appConfig from "../vite.config.ts";
import { E2E_API_PORT, E2E_WEB_PORT } from "./ports.ts";

const server = {
  host: "127.0.0.1",
  port: E2E_WEB_PORT,
  strictPort: true,
  proxy: { "/api": `http://127.0.0.1:${E2E_API_PORT}` },
};

/**
 * The app's Vite config for E2E: a production build served by `vite preview`, with /api
 * proxied to the E2E backend (backend/e2e/serve.py). A production build, not the dev
 * server: StrictMode's dev-only double mount races deck.gl's WebGL device ("WebGL context
 * already attached") and can leave the map blank, which is not what users get.
 */
export default mergeConfig(appConfig, {
  build: { outDir: "node_modules/.e2e-dist", emptyOutDir: true },
  server,
  preview: server,
});
