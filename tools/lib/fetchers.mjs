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

export const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Overpass servers at capacity answer with HTML/plain-text pages (often 429/502/504),
// so any non-JSON, non-2xx or thrown response is retried on the next server.
export async function overpass(query, {
  servers = DEFAULT_SERVERS,
  tries = 4,
  fetchImpl = fetch,
  sleep = realSleep,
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
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      try {
        return JSON.parse(text);
      } catch {
        throw new Error("response was not JSON");
      }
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

// points: [[lat, lon], ...] -> (number|null)[] in the same order. null stays null.
export async function elevations(points, { fetchImpl = fetch, sleep = realSleep } = {}) {
  const out = [];
  for (let i = 0; i < points.length; i += ELEVATION_BATCH) {
    if (i > 0) await sleep(ELEVATION_GAP_MS);
    const batch = points.slice(i, i + ELEVATION_BATCH);
    const url = `${ELEVATION_URL}?locations=${batch.map(([lat, lon]) => `${lat},${lon}`).join("|")}`;
    const response = await fetchImpl(url, { headers: { "User-Agent": USER_AGENT } });
    let body;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      throw new Error(`OpenTopoData HTTP ${response.status}${body?.error ? `: ${body.error}` : ""}`);
    }
    if (!body || body.status !== "OK" || !Array.isArray(body.results) || body.results.length !== batch.length) {
      throw new Error(`OpenTopoData error: ${body?.error ?? "unexpected response"}`);
    }
    for (const r of body.results) out.push(typeof r.elevation === "number" ? r.elevation : null);
  }
  return out;
}
