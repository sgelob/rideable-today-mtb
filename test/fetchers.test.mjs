import { test } from "node:test";
import assert from "node:assert/strict";
import { overpass, elevations, ELEVATION_SOURCE } from "../tools/lib/fetchers.mjs";

const S1 = "https://overpass-api.de/api/interpreter";
const S2 = "https://overpass.kumi.systems/api/interpreter";

const res = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  json: async () => (typeof body === "string" ? JSON.parse(body) : body),
});

test("overpass falls back to the second server after a 502 HTML page", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return calls.length === 1 ? res(502, "<html>Bad Gateway</html>") : res(200, { elements: [1] });
  };
  const waits = [];
  const out = await overpass("[out:json];", { fetchImpl, sleep: async (ms) => waits.push(ms) });
  assert.deepEqual(out, { elements: [1] });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, S1);
  assert.equal(calls[1].url, S2);
  assert.equal(calls[0].opts.method, "POST");
  assert.equal(calls[0].opts.headers["User-Agent"], "rideable-today-draft-climbs");
  assert.equal(calls[0].opts.headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.equal(calls[0].opts.body, "data=" + encodeURIComponent("[out:json];"));
  assert.deepEqual(waits, [5000]);
});

test("overpass retries a 200 response that is not JSON", async () => {
  let n = 0;
  const fetchImpl = async () => (++n === 1 ? res(200, "Dispatcher_Client::request_read_and_idle") : res(200, { elements: [] }));
  const out = await overpass("q", { fetchImpl, sleep: async () => {} });
  assert.deepEqual(out, { elements: [] });
  assert.equal(n, 2);
});

test("overpass throws naming both servers when every attempt fails, backing off 5/10/20 s", async () => {
  let n = 0;
  const waits = [];
  const fetchImpl = async () => { n++; return res(429, "Too many requests"); };
  await assert.rejects(
    overpass("q", { fetchImpl, sleep: async (ms) => waits.push(ms) }),
    (err) => err.message.includes(S1) && err.message.includes(S2),
  );
  assert.equal(n, 4);
  assert.deepEqual(waits, [5000, 10000, 20000]);
});

test("overpass retries when fetch itself rejects", async () => {
  let n = 0;
  const fetchImpl = async () => { if (++n === 1) throw new Error("ECONNRESET"); return res(200, { ok: 1 }); };
  assert.deepEqual(await overpass("q", { fetchImpl, sleep: async () => {} }), { ok: 1 });
});

test("ELEVATION_SOURCE is exported", () => {
  assert.equal(ELEVATION_SOURCE, "OpenTopoData eudem25m");
});

test("elevations passes null through as null, never 0", async () => {
  const fetchImpl = async () =>
    res(200, { status: "OK", results: [{ elevation: 250.5, location: {} }, { elevation: null, location: {} }, { elevation: 0, location: {} }] });
  const out = await elevations([[45, 7], [45.1, 7.1], [45.2, 7.2]], { fetchImpl, sleep: async () => {} });
  assert.deepEqual(out, [250.5, null, 0]);
  assert.equal(out[1], null);
});

test("elevations batches 250 points into 3 calls with 2 sleeps of at least 1.1 s", async () => {
  const urls = [];
  const waits = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    const n = decodeURIComponent(url.split("locations=")[1]).split("|").length;
    return res(200, { status: "OK", results: Array.from({ length: n }, (_, i) => ({ elevation: i, location: {} })) });
  };
  const pts = Array.from({ length: 250 }, (_, i) => [45 + i / 1000, 7]);
  const out = await elevations(pts, { fetchImpl, sleep: async (ms) => waits.push(ms) });
  assert.equal(out.length, 250);
  assert.equal(urls.length, 3);
  assert.equal(waits.length, 2);
  assert.ok(waits.every((ms) => ms >= 1100));
  assert.ok(urls[0].startsWith("https://api.opentopodata.org/v1/eudem25m?locations=45,7|"));
  assert.equal(urls[0].split("locations=")[1].split("|").length, 100);
  assert.equal(urls[2].split("locations=")[1].split("|").length, 50);
});

test("elevations throws on non-OK status or HTTP error", async () => {
  await assert.rejects(
    elevations([[45, 7]], { fetchImpl: async () => res(200, { status: "ERROR", error: "Dataset is nonexistent" }), sleep: async () => {} }),
    /Dataset is nonexistent/,
  );
  await assert.rejects(
    elevations([[45, 7]], { fetchImpl: async () => res(500, "boom"), sleep: async () => {} }),
    /500/,
  );
});

test("elevations with no points makes no calls", async () => {
  const out = await elevations([], { fetchImpl: async () => { throw new Error("no"); }, sleep: async () => {} });
  assert.deepEqual(out, []);
});

// A fetch stub that never answers on its own: it rejects only when the signal aborts.
const hangUntilAborted = (url, opts) => new Promise((_, reject) => {
  opts.signal.addEventListener("abort", () => reject(opts.signal.reason));
});

test("overpass passes a timeout signal and retries a request that times out", async () => {
  let n = 0;
  const fetchImpl = async (url, opts) => {
    assert.ok(opts.signal instanceof AbortSignal);
    return ++n === 1 ? hangUntilAborted(url, opts) : res(200, { elements: [2] });
  };
  const out = await overpass("q", { fetchImpl, sleep: async () => {}, timeoutMs: 20 });
  assert.deepEqual(out, { elements: [2] });
  assert.equal(n, 2);
});

test("overpass retries a 200 JSON answer whose remark reports a runtime error", async () => {
  let n = 0;
  const fetchImpl = async () => (++n === 1
    ? res(200, { elements: [], remark: "runtime error: Query timed out in \"recurse\" at line 3 after 181 seconds." })
    : res(200, { elements: [3], remark: "fine" }));
  const out = await overpass("q", { fetchImpl, sleep: async () => {} });
  assert.deepEqual(out, { elements: [3], remark: "fine" });
  assert.equal(n, 2);
});

test("elevations passes a timeout signal and fails when the request times out", async () => {
  await assert.rejects(
    elevations([[45, 7]], { fetchImpl: hangUntilAborted, sleep: async () => {}, timeoutMs: 20 }),
    (err) => err.name === "TimeoutError",
  );
});
