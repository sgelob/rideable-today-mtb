#!/usr/bin/env node
// Drafts climbs for one area from OSM routes and DEM elevation, and merges them
// into climbs.json without touching the owner's entries.
// Usage: node tools/draft-climbs.mjs <areaId>
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { chainRoute, resample, findClimbs, smoothProfile } from "./lib/sections.mjs";
import { overpass, elevations, ELEVATION_SOURCE } from "./lib/fetchers.mjs";
import { mergeClimbs, draftHash } from "./lib/merge.mjs";
import { areaBbox, inBbox, routeQuery, reverseProfile, measureClimb, groupClimbs, assignIds } from "./lib/draft.mjs";

const { LOCATIONS } = createRequire(import.meta.url)("../locations.js");
const FILE = new URL("../climbs.json", import.meta.url);
const MAX_SAMPLES = 40000;
const MIN_GAIN_M = 100;
const KEY_ORDER = [
  "id", "name", "zone", "length_m", "gain_m", "avg_pct", "max100_pct", "uphill_scale",
  "osm", "source", "draft_hash", "note", "match",
];

const log = (...a) => console.log(...a);

function ordered(entry) {
  if (!entry || typeof entry !== "object") return entry;
  const out = {};
  for (const k of KEY_ORDER) if (k in entry) out[k] = entry[k];
  for (const k of Object.keys(entry)) if (!(k in out)) out[k] = entry[k];
  return out;
}

// Top level pretty-printed, one climb per line, so diffs stay one line per climb.
function formatFile(data) {
  const areas = Object.entries(data.areas).map(([id, list]) =>
    `    ${JSON.stringify(id)}: [` +
    (list.length ? "\n" + list.map((e) => `      ${JSON.stringify(e)}`).join(",\n") + "\n    ]" : "]"));
  const head = Object.entries(data).filter(([k]) => k !== "areas")
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  return ["{", ...head, '  "areas": {', areas.join(",\n"), "  }", "}"].join("\n") + "\n";
}

function today() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function main(areaId) {
  const loc = LOCATIONS.find((l) => l.id === areaId);
  if (!loc) throw new Error(`Unknown area "${areaId}". Known: ${LOCATIONS.map((l) => l.id).join(", ")}`);
  const box = areaBbox(loc.points);
  const skipped = [];

  log(`Area ${areaId}, box ${box.s},${box.w},${box.n},${box.e}. Asking Overpass...`);
  const data = await overpass(routeQuery(box), {
    sleep: async (ms) => { log(`  Overpass busy, retrying in ${ms / 1000} s`); await new Promise((r) => setTimeout(r, ms)); },
  });
  const ways = new Map();
  for (const el of data.elements) {
    if (el.type === "way") ways.set(el.id, { tags: el.tags ?? {}, nodes: (el.geometry ?? []).filter(Boolean) });
  }
  const relations = data.elements.filter((el) => el.type === "relation");
  log(`  ${relations.length} routes, ${ways.size} ways`);

  // Geometry: every route's member ways inside the box, chained and resampled.
  const routes = [];
  for (const rel of relations) {
    const ref = `relation/${rel.id}`;
    const members = rel.members
      .filter((m) => m.type === "way" && ways.get(m.ref)?.nodes.length)
      .map((m) => ({ id: m.ref, nodes: ways.get(m.ref).nodes }));
    const pieces = chainRoute(members).map((p) => resample(p)).filter((p) => p.length >= 2);
    if (!pieces.length) {
      skipped.push({ reason: "no ways in area", osm: [ref] });
      continue;
    }
    routes.push({ ref, tags: rel.tags ?? {}, pieces });
  }

  // Elevation: one batched lookup for all distinct sample points.
  const keyOf = (s) => `${s.lat.toFixed(6)},${s.lon.toFixed(6)}`;
  const unique = new Map();
  for (const r of routes) for (const p of r.pieces) for (const s of p) unique.set(keyOf(s), [s.lat, s.lon]);
  if (unique.size > MAX_SAMPLES) {
    throw new Error(`BLOCKED: ${unique.size} elevation samples is over the ${MAX_SAMPLES} limit; not calling OpenTopoData.`);
  }
  log(`Looking up ${unique.size} elevations (${Math.ceil(unique.size / 100)} calls, about ${Math.ceil(unique.size / 100 * 1.4 / 60)} min)...`);
  const keys = [...unique.keys()];
  const values = await elevations([...unique.values()]);
  const ele = new Map(keys.map((k, i) => [k, values[i]]));

  // Climbs in both directions of every piece.
  const climbs = [];
  let outside = 0;
  for (const r of routes) {
    const profiles = r.pieces.map((p) => p.map((s) => ({ ...s, ele: ele.get(keyOf(s)) })));
    if (profiles.some((p) => p.some((s) => s.ele === null || s.ele === undefined))) {
      skipped.push({ reason: "missing elevation", osm: [r.ref] });
      continue;
    }
    for (const raw of profiles) {
      const profile = smoothProfile(raw);
      for (const [dir, prof] of [["fwd", profile], ["rev", reverseProfile(profile)]]) {
        for (const range of findClimbs(prof, { minGain: MIN_GAIN_M })) {
          const c = measureClimb(prof, range, ways);
          if (!inBbox(c.mid, box)) { outside++; continue; }
          climbs.push({ rel: r.ref, tags: r.tags, dir, ...c });
        }
      }
    }
  }
  if (outside) skipped.push({ reason: "midpoint outside area", osm: [], count: outside });

  const grouped = groupClimbs(climbs, loc.zones);
  skipped.push(...grouped.skipped);

  const existingFile = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null;
  const existing = existingFile?.areas?.[areaId] ?? [];
  const drafted = assignIds(grouped.drafted, existing);
  const { entries, report } = mergeClimbs(existing, drafted);

  const out = {
    version: 1,
    generated: today(),
    elevation_source: ELEVATION_SOURCE,
    areas: { ...(existingFile?.areas ?? {}), [areaId]: entries.map(ordered) },
  };
  writeFileSync(FILE, formatFile(out));

  log("");
  log(`Climbs found: ${climbs.length} route sections, ${grouped.mergedAway} merged into shared climbs, ${drafted.length} drafted.`);
  log(`Merge: ${report.added} added, ${report.refreshed} refreshed, ${report.removed} removed, ` +
    `${report.keptEdited} edited drafts not refreshed, ${report.keptOwner} owner entries kept` +
    (report.warnings.length ? `, ${report.warnings.length} with an unknown source kept.` : "."));
  for (const w of report.warnings) log(`  warning: ${w}`);
  const edited = entries.filter((e) => e?.source === "draft" && (!e.match || e.draft_hash !== draftHash(e)));
  for (const e of edited) log(`  edited draft, not refreshed: ${e.id}`);
  const counts = new Map();
  for (const s of skipped) counts.set(s.reason, (counts.get(s.reason) ?? 0) + (s.count ?? 1));
  log(`Skipped: ${[...counts].map(([k, v]) => `${v} ${k}`).join(", ") || "none"}`);
  for (const s of skipped) if (s.osm.length) log(`  ${s.reason}: ${s.osm.join(", ")}`);
  log(`Wrote ${entries.length} ${areaId} climbs to climbs.json.`);
}

const areaId = process.argv[2];
if (!areaId) {
  console.error("Usage: node tools/draft-climbs.mjs <areaId>");
  process.exit(2);
}
main(areaId).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
