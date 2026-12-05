import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CACHE_TTL_S,
  createHandler,
  FORECAST_PATH,
  MAX_BODY_BYTES,
  sameText,
  UPSTREAM,
} from "../src/index.js";

const TOKEN = "secret-token";
const BODY = JSON.stringify({ latitude: [41.8], longitude: [-87.6], hourly: ["rain"] });

/** A forecast request to the Worker. */
function forecast({ body = BODY, token = TOKEN, path = FORECAST_PATH } = {}) {
  /** @type {Record<string, string>} */
  const headers = { "content-type": "application/json" };
  if (token !== null) headers["x-proxy-token"] = token;
  return new Request(`https://proxy.example${path}`, { method: "POST", headers, body });
}

/** A fake Open-Meteo that records its calls and, while held, answers on `release()`. */
function fakeUpstream({ status = 200, headers = { "content-type": "application/json" } } = {}) {
  /** @type {{ url: string, init: RequestInit }[]} */
  const calls = [];
  /** @type {(() => void)[]} */
  const waiting = [];
  let held = false;
  const fetchUpstream = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
    calls.push({ url, init });
    if (held) await new Promise((resolve) => waiting.push(() => resolve(undefined)));
    return new Response(JSON.stringify([{ call: calls.length }]), { status, headers });
  };
  return {
    calls,
    fetchUpstream,
    hold() {
      held = true;
    },
    release() {
      held = false;
      for (const go of waiting.splice(0)) go();
    },
  };
}

/** An in-memory Workers KV namespace; `broken` makes every call reject. */
function fakeKv({ broken = false } = {}) {
  /** @type {Map<string, { value: ArrayBuffer, ttl: number }>} */
  const store = new Map();
  return {
    store,
    async get(/** @type {string} */ key) {
      if (broken) throw new Error("KV unavailable");
      return store.get(key)?.value ?? null;
    },
    async put(/** @type {string} */ key, /** @type {ArrayBuffer} */ value, { expirationTtl }) {
      if (broken) throw new Error("KV put() limit exceeded for the day.");
      store.set(key, { value, ttl: expirationTtl });
    },
  };
}

/** An execution context whose `waitUntil` work can be awaited with `settle()`. */
function fakeCtx() {
  /** @type {Promise<unknown>[]} */
  const pending = [];
  return {
    waitUntil(/** @type {Promise<unknown>} */ promise) {
      pending.push(promise);
    },
    settle() {
      return Promise.all(pending.splice(0));
    },
  };
}

function setup({ upstream = fakeUpstream(), kv = /** @type {any} */ (fakeKv()) } = {}) {
  const handle = createHandler(upstream.fetchUpstream);
  const ctx = fakeCtx();
  const env = { PROXY_TOKEN: TOKEN, FORECAST_CACHE: kv };
  return {
    upstream,
    kv,
    ctx,
    async call(/** @type {Request} */ request, overrides = {}) {
      const response = await handle(request, { ...env, ...overrides }, ctx);
      await ctx.settle();
      return response;
    },
    handle: (/** @type {Request} */ request) => handle(request, env, ctx),
  };
}

test("forwards the forecast body to Open-Meteo and returns its answer", async () => {
  const { upstream, call } = setup();

  const response = await call(forecast());

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-proxy-cache"), "miss");
  assert.deepEqual(await response.json(), [{ call: 1 }]);
  assert.equal(upstream.calls.length, 1);
  assert.equal(upstream.calls[0].url, UPSTREAM + FORECAST_PATH);
  assert.equal(upstream.calls[0].init.method, "POST");
  assert.equal(upstream.calls[0].init.body, BODY);
});

test("a repeated request is answered from KV without calling Open-Meteo", async () => {
  const { upstream, kv, call } = setup();

  await call(forecast());
  const again = await call(forecast());

  assert.equal(upstream.calls.length, 1);
  assert.equal(again.status, 200);
  assert.equal(again.headers.get("x-proxy-cache"), "hit");
  assert.equal(again.headers.get("content-type"), "application/json");
  assert.deepEqual(await again.json(), [{ call: 1 }]);
  const [entry] = kv.store.values();
  assert.equal(entry.ttl, CACHE_TTL_S);
});

test("a different body is a different cache entry", async () => {
  const { upstream, call } = setup();

  await call(forecast());
  await call(forecast({ body: JSON.stringify({ latitude: [39.7] }) }));

  assert.equal(upstream.calls.length, 2);
});

test("identical requests in flight together make one upstream call and one KV write", async () => {
  const { upstream, kv, ctx, handle } = setup();
  upstream.hold();

  const first = handle(forecast());
  const second = handle(forecast());
  await new Promise((resolve) => setTimeout(resolve, 0));
  upstream.release();
  const answers = await Promise.all([first, second]);
  await ctx.settle();

  assert.equal(upstream.calls.length, 1);
  assert.equal(kv.store.size, 1);
  for (const answer of answers) {
    assert.equal(answer.status, 200);
    assert.deepEqual(await answer.json(), [{ call: 1 }]);
  }
});

test("a 429 passes through with its Retry-After and is not cached", async () => {
  const upstream = fakeUpstream({
    status: 429,
    headers: { "content-type": "application/json", "retry-after": "30", "x-other": "dropped" },
  });
  const { kv, call } = setup({ upstream });

  const response = await call(forecast());
  await call(forecast());

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "30");
  assert.equal(response.headers.get("x-other"), null);
  assert.equal(kv.store.size, 0);
  assert.equal(upstream.calls.length, 2);
});

test("a failing KV skips the cache and still answers from Open-Meteo", async () => {
  const { upstream, call } = setup({ kv: fakeKv({ broken: true }) });

  const first = await call(forecast());
  const second = await call(forecast());

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(upstream.calls.length, 2);
});

test("works without a KV binding", async () => {
  const { upstream, call } = setup();

  const response = await call(forecast(), { FORECAST_CACHE: undefined });

  assert.equal(response.status, 200);
  assert.equal(upstream.calls.length, 1);
});

test("rejects a missing or wrong token without calling upstream", async () => {
  const { upstream, call } = setup();

  assert.equal((await call(forecast({ token: null }))).status, 401);
  assert.equal((await call(forecast({ token: "secret-tokeN" }))).status, 401);
  assert.equal((await call(forecast(), { PROXY_TOKEN: undefined })).status, 401);
  assert.equal(upstream.calls.length, 0);
});

test("forwards only POST /v1/forecast", async () => {
  const { upstream, call } = setup();
  const get = new Request(`https://proxy.example${FORECAST_PATH}`, {
    headers: { "x-proxy-token": TOKEN },
  });

  assert.equal((await call(forecast({ path: "/v1/archive" }))).status, 404);
  assert.equal((await call(get)).status, 405);
  assert.equal(upstream.calls.length, 0);
});

test("rejects a body over the size limit", async () => {
  const { upstream, call } = setup();

  const response = await call(forecast({ body: "x".repeat(MAX_BODY_BYTES + 1) }));

  assert.equal(response.status, 413);
  assert.equal(upstream.calls.length, 0);
});

test("answers 502 when Open-Meteo cannot be reached", async () => {
  const handle = createHandler(async () => {
    throw new TypeError("network down");
  });

  const response = await handle(forecast(), { PROXY_TOKEN: TOKEN }, fakeCtx());

  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: true, reason: "Open-Meteo did not answer" });
});

test("sameText compares the whole string", () => {
  assert.ok(sameText("token", "token"));
  assert.ok(!sameText("token", "tokem"));
  assert.ok(!sameText("token", "tokens"));
  assert.ok(!sameText("", "t"));
});
