import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      // Same-origin /api in dev; the backend runs on :8000 (pnpm dev).
      "/api": "http://127.0.0.1:8000",
    },
  },
  test: {
    // Unit tests only. Playwright owns e2e/ and runs in a real browser.
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "node",
  },
});
