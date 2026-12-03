import { execFileSync } from "node:child_process";

/**
 * Ports of the E2E servers (the backend launcher and Vite).
 *
 * Several worktrees run the E2E suite at the same time, so fixed ports collide. The first
 * process to load this module (the Playwright runner) asks the OS for two free ports and
 * stores them in the environment; Playwright workers and the webServer processes (Vite reads
 * e2e/vite.config.ts) inherit that environment and so agree on the same ports. Set
 * E2E_API_PORT / E2E_WEB_PORT to choose them yourself.
 */
function freePorts(count: number): number[] {
  // Hold every socket open until all are bound, so the OS never hands out the same port twice.
  const script = `
    const net = require("node:net");
    const servers = Array.from({ length: ${count} }, () => net.createServer());
    Promise.all(servers.map((s) => new Promise((ok) => s.listen(0, "127.0.0.1", ok)))).then(() => {
      process.stdout.write(servers.map((s) => s.address().port).join(","));
      servers.forEach((s) => s.close());
    });
  `;
  return execFileSync(process.execPath, ["-e", script], { encoding: "utf8" })
    .split(",")
    .map(Number);
}

if (!process.env.E2E_API_PORT || !process.env.E2E_WEB_PORT) {
  const [api, web] = freePorts(2);
  process.env.E2E_API_PORT ||= String(api);
  process.env.E2E_WEB_PORT ||= String(web);
}

export const E2E_API_PORT = Number(process.env.E2E_API_PORT);
export const E2E_WEB_PORT = Number(process.env.E2E_WEB_PORT);
