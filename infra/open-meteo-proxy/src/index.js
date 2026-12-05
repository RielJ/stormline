/**
 * Open-Meteo forecast proxy (Cloudflare Worker).
 *
 * Open-Meteo's free API limits requests per IP, and Render's shared outbound IPs reach the
 * daily limit, so the backend sends its forecast requests through this Worker instead
 * (ADR-0002 named a proxy as the fix).
 *
 * - Only `POST /v1/forecast` is forwarded, and only with the right `X-Proxy-Token`: the
 *   Worker URL is in the public render.yaml, so it must not be an open proxy.
 * - A 200 answer is kept in Workers KV for CACHE_TTL_S, keyed by the SHA-256 of the request
 *   body, so a repeated request costs no Open-Meteo quota. KV, not the Cache API: the Cache
 *   API does nothing on workers.dev. A KV failure (including its daily write limit) only
 *   skips the cache; the request still goes to Open-Meteo.
 * - Identical requests that arrive while one is in flight share its upstream call.
 * - The upstream status, Content-Type and Retry-After pass through unchanged, so the
 *   backend's 429 handling still sees Open-Meteo's own answer. `X-Proxy-Cache` says
 *   whether the answer came from KV (`hit`) or Open-Meteo (`miss`).
 */

export const UPSTREAM = "https://api.open-meteo.com";
export const FORECAST_PATH = "/v1/forecast";
export const TOKEN_HEADER = "x-proxy-token";
export const CACHE_HEADER = "x-proxy-cache";
// 1,000 locations (Open-Meteo's per-call maximum) take about 20 KB; this leaves room.
export const MAX_BODY_BYTES = 64 * 1024;
// The backend caches each cell and hour for 1 h on top, so a forecast is at most 1.5 h old.
export const CACHE_TTL_S = 30 * 60;
const CACHE_PREFIX = "forecast:v1:";
const JSON_TYPE = "application/json";
const PASSED_HEADERS = ["content-type", "retry-after"];

/**
 * @typedef {{ status: number, headers: [string, string][], body: ArrayBuffer }} Answer
 * @typedef {(url: string, init: RequestInit) => Promise<Response>} Fetch
 * @typedef {{
 *   get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>,
 *   put(key: string, value: ArrayBuffer, options: { expirationTtl: number }): Promise<void>,
 * }} Kv
 * @typedef {{ PROXY_TOKEN?: string, FORECAST_CACHE?: Kv }} Env
 * @typedef {{ waitUntil(promise: Promise<unknown>): void }} Ctx
 */

/**
 * A request handler that calls Open-Meteo through `fetchUpstream`.
 * @param {Fetch} fetchUpstream
 */
export function createHandler(fetchUpstream) {
  /** @type {Map<string, Promise<Answer>>} */
  const inFlight = new Map();

  /**
   * One upstream call per key at a time; a 200 answer is stored in `kv` afterwards.
   * @param {string} key
   * @param {string} body
   * @param {Kv | undefined} kv
   * @param {Ctx} ctx
   */
  function forward(key, body, kv, ctx) {
    const pending = inFlight.get(key);
    if (pending) return pending;
    const call = (async () => {
      const response = await fetchUpstream(UPSTREAM + FORECAST_PATH, {
        method: "POST",
        headers: { "content-type": JSON_TYPE },
        body,
      });
      /** @type {[string, string][]} */
      const headers = [];
      for (const name of PASSED_HEADERS) {
        const value = response.headers.get(name);
        if (value !== null) headers.push([name, value]);
      }
      const answer = { status: response.status, headers, body: await response.arrayBuffer() };
      if (kv && answer.status === 200) {
        // After the answer is sent; a failed write only means the next call misses.
        ctx.waitUntil(
          kv.put(key, answer.body.slice(0), { expirationTtl: CACHE_TTL_S }).catch(() => {}),
        );
      }
      return answer;
    })().finally(() => inFlight.delete(key));
    inFlight.set(key, call);
    return call;
  }

  /**
   * @param {Request} request
   * @param {Env} env
   * @param {Ctx} ctx
   */
  return async function handle(request, env, ctx) {
    if (new URL(request.url).pathname !== FORECAST_PATH) return error(404, "Not found");
    if (request.method !== "POST") return error(405, "Use POST", { allow: "POST" });
    const token = env.PROXY_TOKEN ?? "";
    if (!token || !sameText(request.headers.get(TOKEN_HEADER) ?? "", token)) {
      return error(401, "Missing or wrong proxy token");
    }
    const body = await request.text();
    if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) {
      return error(413, "Request body too large");
    }

    const key = CACHE_PREFIX + (await sha256(body));
    const kv = env.FORECAST_CACHE;
    const cached = kv ? await kv.get(key, "arrayBuffer").catch(() => null) : null;
    if (cached) {
      return new Response(cached, {
        headers: { "content-type": JSON_TYPE, [CACHE_HEADER]: "hit" },
      });
    }
    try {
      const answer = await forward(key, body, kv, ctx);
      // Each caller gets its own Response: a body can be read only once.
      const headers = new Headers(answer.headers);
      headers.set(CACHE_HEADER, "miss");
      return new Response(answer.body.slice(0), { status: answer.status, headers });
    } catch {
      return error(502, "Open-Meteo did not answer");
    }
  };
}

/**
 * An Open-Meteo-style error body, so the backend reads it like an upstream error.
 * @param {number} status
 * @param {string} reason
 * @param {Record<string, string>} [headers]
 */
function error(status, reason, headers = {}) {
  return Response.json({ error: true, reason }, { status, headers });
}

/** @param {string} text */
async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Compares two strings in time that depends only on their lengths.
 * @param {string} a
 * @param {string} b
 */
export function sameText(a, b) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

const handle = createHandler((url, init) => fetch(url, init));

export default {
  /**
   * @param {Request} request
   * @param {Env} env
   * @param {Ctx} ctx
   */
  fetch(request, env, ctx) {
    return handle(request, env, ctx);
  },
};
