// Network fetchers for the offline climb-drafting tool. Node 22 built-ins only.
// Every function takes an injectable fetchImpl (and sleep) so tests never touch the network.

export const ELEVATION_SOURCE = "OpenTopoData eudem25m";

const USER_AGENT = "rideable-today-draft-climbs";
const DEFAULT_SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const ELEVATION_URL = "https://api.opentopodata.org/v1/eudem25m";
const ELEVATION_BATCH = 100;
const ELEVATION_GAP_MS = 1100;
const BACKOFF_MS = [5000, 10000, 20000];
const OVERPASS_TIMEOUT_MS = 180000;
const ELEVATION_TIMEOUT_MS = 60000;

export const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Overpass servers at capacity answer with HTML/plain-text pages (often 429/502/504),
// so any non-JSON, non-2xx or thrown response is retried on the next server. So are
// requests that time out, and 200 answers whose `remark` reports a runtime error
// (Overpass then returns partial or empty `elements`).
export async function overpass(query, {
  servers = DEFAULT_SERVERS,
  tries = 4,
  fetchImpl = fetch,
  sleep = realSleep,
  timeoutMs = OVERPASS_TIMEOUT_MS,
} = {}) {
  const failures = [];
  for (let attempt = 0; attempt < tries; attempt++) {
    const server = servers[attempt % servers.length];
    try {
      const response = await fetchImpl(server, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT,
        },
        body: "data=" + encodeURIComponent(query),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error("response was not JSON");
      }
      if (typeof json?.remark === "string" && json.remark.includes("runtime error")) {
        throw new Error(json.remark);
      }
      return json;
    } catch (err) {
      failures.push(`${server}: ${err.message}`);
    }
    if (attempt < tries - 1) {
      await sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
    }
  }
  throw new Error(
    `Overpass failed after ${tries} tries on ${servers.join(", ")} (${failures.join("; ")})`,
  );
}

const ELEVATION_RETRY_MS = [5000, 15000]; // so 3 tries per batch

const retryable = (status) => status === 429 || status >= 500;

// One batch, tried up to 3 times on a network error, a timeout, 429 or 5xx.
// Any other HTTP error, and a JSON answer whose status is not "OK", throw at once.
async function elevationBatch(batch, { fetchImpl, sleep, timeoutMs }) {
  const url = `${ELEVATION_URL}?locations=${batch.map(([lat, lon]) => `${lat},${lon}`).join("|")}`;
  for (let attempt = 0; ; attempt++) {
    const last = attempt === ELEVATION_RETRY_MS.length;
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (last) throw new Error(`OpenTopoData request failed after ${attempt + 1} tries: ${err.message}`, { cause: err });
      await sleep(ELEVATION_RETRY_MS[attempt]);
      continue;
    }
    let body;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      const message = `OpenTopoData HTTP ${response.status}${body?.error ? `: ${body.error}` : ""}`;
      if (last || !retryable(response.status)) throw new Error(message);
      await sleep(ELEVATION_RETRY_MS[attempt]);
      continue;
    }
    if (!body || body.status !== "OK" || !Array.isArray(body.results) || body.results.length !== batch.length) {
      throw new Error(`OpenTopoData error: ${body?.error ?? "unexpected response"}`);
    }
    return body.results.map((r) => (typeof r.elevation === "number" ? r.elevation : null));
  }
}

// points: [[lat, lon], ...] -> (number|null)[] in the same order. null stays null.
export async function elevations(points, {
  fetchImpl = fetch,
  sleep = realSleep,
  timeoutMs = ELEVATION_TIMEOUT_MS,
} = {}) {
  const out = [];
  for (let i = 0; i < points.length; i += ELEVATION_BATCH) {
    if (i > 0) await sleep(ELEVATION_GAP_MS);
    out.push(...await elevationBatch(points.slice(i, i + ELEVATION_BATCH), { fetchImpl, sleep, timeoutMs }));
  }
  return out;
}
