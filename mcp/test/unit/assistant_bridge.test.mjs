// The Assistant window bridge's pairing gate: attempt limits, code expiry and the exact origin allowlist.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { AssistantBridge, ASSISTANT_APP_URL, originAllowed, PAIR_CODE_TTL_MS, PAIR_MAX_FAILURES } from "../../app/assistant_bridge.js";

const REAL_ORIGIN = new URL(ASSISTANT_APP_URL).origin;

/** A bridge on a loopback port with a manual clock; `t.now` is the clock in ms. */
async function open(extraOrigins = []) {
  const clock = { now: 1_700_000_000_000 };
  const bridge = new AssistantBridge(() => ({ name: "test" }), extraOrigins, { now: () => clock.now });
  const o = await bridge.open();
  return { bridge, clock, o };
}

/** POST/GET to the bridge over loopback with an explicit Origin header. */
function hit(bridge, { method = "POST", path = "/pair", origin = REAL_ORIGIN, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port: bridge.port, method, path, agent: false,
      headers: { ...(origin ? { origin } : {}), ...(payload ? { "content-type": "application/json" } : {}) } }, (res) => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { raw += c; });
      res.on("end", () => { let json = null; try { json = JSON.parse(raw); } catch { /* not JSON */ } resolve({ status: res.statusCode, headers: res.headers, json }); });
    });
    req.on("error", reject);
    req.end(payload);
  });
}

const pair = (bridge, code, origin) => hit(bridge, { path: "/pair", body: { code }, origin });
const wrong = (code) => (code === "AAAAAA" ? "BBBBBB" : "AAAAAA");

test("the right code pairs from the real assistant origin and the code is spent", async () => {
  const { bridge, o } = await open();
  try {
    const r = await pair(bridge, o.code);
    assert.equal(r.status, 200);
    assert.equal(r.headers["access-control-allow-origin"], REAL_ORIGIN);
    assert.ok(r.json.token);
    assert.equal((await pair(bridge, o.code)).status, 401);
  } finally { bridge.close(); }
});

test(`${PAIR_MAX_FAILURES} wrong codes invalidate the code: the right one is refused afterwards`, async () => {
  const { bridge, o } = await open();
  try {
    for (let i = 0; i < PAIR_MAX_FAILURES; i++) assert.equal((await pair(bridge, wrong(o.code))).status, 401);
    const r = await pair(bridge, o.code);
    assert.equal(r.status, 401);
    assert.equal(r.json.token, undefined);
    assert.equal(bridge.paired, false);
  } finally { bridge.close(); }
});

test("fewer failures than the limit leave the code usable", async () => {
  const { bridge, o } = await open();
  try {
    for (let i = 0; i < PAIR_MAX_FAILURES - 1; i++) await pair(bridge, wrong(o.code));
    assert.equal((await pair(bridge, o.code)).status, 200);
  } finally { bridge.close(); }
});

test("a new assistant_open after an invalidated code mints a fresh code that pairs", async () => {
  const { bridge, o } = await open();
  try {
    for (let i = 0; i < PAIR_MAX_FAILURES; i++) await pair(bridge, wrong(o.code));
    const fresh = await bridge.open();
    assert.notEqual(fresh.code, "");
    assert.equal((await pair(bridge, fresh.code)).status, 200);
  } finally { bridge.close(); }
});

test("an expired code is refused", async () => {
  const { bridge, clock, o } = await open();
  try {
    clock.now += PAIR_CODE_TTL_MS + 1;
    const r = await pair(bridge, o.code);
    assert.equal(r.status, 401);
    assert.equal(r.json.token, undefined);
    assert.equal(bridge.paired, false);
  } finally { bridge.close(); }
});

test("a code still pairs just inside its window", async () => {
  const { bridge, clock, o } = await open();
  try {
    clock.now += PAIR_CODE_TTL_MS - 1;
    assert.equal((await pair(bridge, o.code)).status, 200);
  } finally { bridge.close(); }
});

test("assistant_open reports how long the code lasts and re-opening restarts the window", async () => {
  const { bridge, clock, o } = await open();
  try {
    assert.equal(o.code_expires_in_s, PAIR_CODE_TTL_MS / 1000);
    clock.now += PAIR_CODE_TTL_MS - 1000;
    const again = await bridge.open();
    clock.now += 2000;
    assert.equal((await pair(bridge, again.code)).status, 200);
  } finally { bridge.close(); }
});

test("failed attempts across fresh codes hit a per-window rate limit that lifts when the window passes", async () => {
  const { bridge, clock } = await open();
  try {
    let limited = null;
    for (let i = 0; i < 200 && !limited; i++) {
      const o = await bridge.open();
      for (let j = 0; j < PAIR_MAX_FAILURES && !limited; j++) {
        const r = await pair(bridge, wrong(o.code));
        if (r.status === 429) limited = r;
      }
    }
    assert.ok(limited, "a flood of wrong codes is eventually rate limited");
    assert.ok(Number(limited.headers["retry-after"]) > 0);
    const o = await bridge.open();
    assert.equal((await pair(bridge, o.code)).status, 429, "the right code is refused while limited");
    clock.now += 61_000;
    const o2 = await bridge.open();
    assert.equal((await pair(bridge, o2.code)).status, 200);
  } finally { bridge.close(); }
});

test("a non-allowlisted origin gets no CORS allow header and cannot pair", async () => {
  const { bridge, o } = await open();
  try {
    for (const origin of ["http://localhost:5173", "http://127.0.0.1:3000", "http://[::1]:8080", "https://deploy-preview-12--opentakeoff.netlify.app",
      "https://evil.example", "https://opentakeoff.kentucky-ai.com.evil.example", "http://opentakeoff.kentucky-ai.com"]) {
      const r = await pair(bridge, o.code, origin);
      assert.equal(r.status, 403, origin);
      assert.equal(r.headers["access-control-allow-origin"], undefined, origin);
    }
    const noOrigin = await hit(bridge, { path: "/pair", body: { code: o.code }, origin: null });
    assert.equal(noOrigin.status, 403);
    const pre = await hit(bridge, { method: "OPTIONS", origin: "http://localhost:5173" });
    assert.equal(pre.headers["access-control-allow-origin"], undefined);
    assert.equal(bridge.paired, false);
  } finally { bridge.close(); }
});

test("an origin named in OPENTAKEOFF_ASSISTANT_ORIGINS is allowed, exactly", async () => {
  const { bridge, o } = await open(["http://localhost:5173"]);
  try {
    assert.equal((await pair(bridge, o.code, "http://localhost:5174")).status, 403);
    const r = await pair(bridge, o.code, "http://localhost:5173");
    assert.equal(r.status, 200);
    assert.equal(r.headers["access-control-allow-origin"], "http://localhost:5173");
  } finally { bridge.close(); }
});

test("originAllowed has no wildcard pattern", () => {
  assert.equal(originAllowed(REAL_ORIGIN), true);
  assert.equal(originAllowed("http://localhost:5173"), false);
  assert.equal(originAllowed("https://deploy-preview-1--opentakeoff.netlify.app"), false);
  assert.equal(originAllowed(undefined), false);
});

test("OPENTAKEOFF_ASSISTANT_ORIGINS entries are normalised to origins; invalid and null entries are dropped", async () => {
  const { bridge, o } = await open(["HTTP://LocalHost:5173/", "not a url", "null", "ftp://localhost:21", "https://dev.example.com/app/"]);
  try {
    assert.deepEqual(bridge.extraOrigins, ["http://localhost:5173", "https://dev.example.com"]);
    assert.equal((await pair(bridge, wrong(o.code), "null")).status, 403);
    const r = await pair(bridge, o.code, "http://localhost:5173");
    assert.equal(r.status, 200);
    assert.equal(r.headers["access-control-allow-origin"], "http://localhost:5173");
  } finally { bridge.close(); }
});

test("an allowed-origin preflight gets the CORS headers, including Retry-After exposure", async () => {
  const { bridge } = await open();
  try {
    const r = await hit(bridge, { method: "OPTIONS", path: "/pair" });
    assert.equal(r.status, 204);
    assert.equal(r.headers["access-control-allow-origin"], REAL_ORIGIN);
    assert.match(r.headers["access-control-allow-methods"], /POST/);
    assert.match(r.headers["access-control-allow-headers"], /content-type/);
    assert.equal(r.headers["access-control-expose-headers"], "Retry-After");
    assert.equal(r.headers.vary, "Origin");
  } finally { bridge.close(); }
});

test("a rate-limited answer exposes Retry-After to the page", async () => {
  const { bridge } = await open();
  try {
    let limited = null;
    for (let i = 0; i < 200 && !limited; i++) {
      const o = await bridge.open();
      for (let j = 0; j < PAIR_MAX_FAILURES && !limited; j++) {
        const r = await pair(bridge, wrong(o.code));
        if (r.status === 429) limited = r;
      }
    }
    assert.ok(limited);
    assert.equal(limited.headers["access-control-expose-headers"], "Retry-After");
  } finally { bridge.close(); }
});

test("an expired code gets its own message; a wrong code keeps the old one", async () => {
  const { bridge, clock, o } = await open();
  try {
    const mismatch = await pair(bridge, wrong(o.code));
    assert.match(mismatch.json.error, /doesn't match/);
    clock.now += PAIR_CODE_TTL_MS + 1;
    for (const code of [o.code, wrong(o.code)]) {
      const r = await pair(bridge, code);
      assert.equal(r.status, 401);
      assert.match(r.json.error, /has expired/);
      assert.match(r.json.error, /assistant_open/);
    }
    const fresh = await bridge.open();
    assert.match((await pair(bridge, wrong(fresh.code))).json.error, /doesn't match/);
    assert.equal((await pair(bridge, fresh.code)).status, 200);
  } finally { bridge.close(); }
});

test("assistant_open leaves out code_expires_in_s once paired", async () => {
  const { bridge, o } = await open();
  try {
    assert.equal(o.already_paired, false);
    assert.equal(await pair(bridge, o.code).then((r) => r.status), 200);
    const again = await bridge.open();
    assert.equal(again.already_paired, true);
    assert.equal("code_expires_in_s" in again, false);
  } finally { bridge.close(); }
});

test("the paired token still authorises /send and a different token does not", async () => {
  const { bridge, o } = await open();
  try {
    const { json } = await pair(bridge, o.code);
    const send = (token) => new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: bridge.port, method: "POST", path: "/send", agent: false,
        headers: { origin: REAL_ORIGIN, authorization: `Bearer ${token}`, "content-type": "application/json" } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
      req.on("error", reject);
      req.end(JSON.stringify({ text: "hello" }));
    });
    assert.equal(await send(json.token), 200);
    assert.equal(await send("x".repeat(json.token.length)), 401);
    assert.equal(await send("short"), 401);
  } finally { bridge.close(); }
});

test("the assistant_open tool description tells the agent the code lifetime and how to get a fresh one", async () => {
  const { connect } = await import("./helpers.mjs");
  const m = await connect();
  const def = (await m.client.listTools()).tools.find((t) => t.name === "assistant_open");
  assert.match(def.description, /10 minutes or 5 wrong tries/);
  assert.match(def.description, /call assistant_open again for a fresh one/);
});
