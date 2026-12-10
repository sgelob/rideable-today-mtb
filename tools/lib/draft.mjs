// Pure helpers for tools/draft-climbs.mjs: query building, tag parsing, naming,
// climb measurement and the grouping of shared climbs. No I/O.
import { haversine, steepestWindow, overlapRatio } from "./sections.mjs";
import { sameClimb } from "./merge.mjs";

export const BBOX_PAD_DEG = 0.06;
export const DEM_FACTOR = 0.8; // calibrated on the owner's GPS rides, see spec "Calibration"
export const SHORT_WAY_M = 300;
export const SHARED_OVERLAP = 0.7;

// Round up to 0.1. The epsilon keeps float noise (e.g. 11.5000000001) from adding 0.1.
export const ceil1 = (x) => Math.ceil(x * 10 - 1e-9) / 10;
const round1 = (x) => Math.round(x * 10) / 10;
const round5 = (x) => Math.round(x * 1e5) / 1e5;

export function areaBbox(points, pad = BBOX_PAD_DEG) {
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  return {
    s: round5(Math.min(...lats) - pad),
    w: round5(Math.min(...lons) - pad),
    n: round5(Math.max(...lats) + pad),
    e: round5(Math.max(...lons) + pad),
  };
}

export const inBbox = (p, b) => p.lat >= b.s && p.lat <= b.n && p.lon >= b.w && p.lon <= b.e;

// One request: route relations (with their member lists), then their member ways
// inside the box plus tagged path/track ways, all with geometry and tags.
export function routeQuery(b) {
  const box = `(${b.s},${b.w},${b.n},${b.e})`;
  return [
    "[out:json][timeout:180];",
    `relation["type"="route"]["route"~"^(hiking|mtb|bicycle)$"]${box}->.routes;`,
    ".routes out body;",
    "(",
    `  way(r.routes)${box};`,
    `  way["highway"~"^(path|track)$"]["mtb:scale:uphill"]${box};`,
    `  way["highway"~"^(path|track)$"]["incline"]${box};`,
    ");",
    "out geom;",
  ].join("\n");
}

// Numeric incline in percent, signed along the way's node order; null for
// "up", "down" and anything else non-numeric. Degrees are converted.
export function parseIncline(value) {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^([+-]?\d+(?:[.,]\d+)?)\s*(%|°)?$/);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  if (!Number.isFinite(n)) return null;
  return m[2] === "°" ? Math.tan((n * Math.PI) / 180) * 100 : n;
}

export function parseUphillScale(value) {
  if (typeof value !== "string" || !/^\d$/.test(value.trim())) return null;
  return Number(value.trim());
}

const LONG_NETWORK = /^(iwn|nwn|rwn|icn|ncn|rcn|imtb|nmtb|rmtb)$/;
const LONG_NAME = /traversata|cammino|tappa|tratto/i;
const LOOP_NAME = /^(anello|giro|loop|circuito)\b/i;

// Lower is more specific (spec, "Directions and shared climbs"):
// 0 numbered trail (ref starts with a digit), 1 named loop, 2 other named route,
// 3 long-distance route (regional or wider network, a stage/traverse name, or a
// letters-only ref such as GTC). Local networks (lwn, lcn) say nothing here:
// almost every numbered trail around Turin is lwn.
export function routeRank(tags = {}) {
  const ref = tags.ref?.trim() ?? "";
  const name = tags.name ?? "";
  if (/^\d/.test(ref)) return 0;
  if (LONG_NETWORK.test(tags.network ?? "") || LONG_NAME.test(name)) return 3;
  if (tags.roundtrip === "yes" || LOOP_NAME.test(name)) return 1;
  if (ref && !/\d/.test(ref)) return 3;
  return 2;
}

const refInName = (name, ref) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u").test(name);

// Display name from the route's name and ref only; null when it has neither.
export function climbName(tags = {}) {
  const name = tags.name?.trim();
  const ref = tags.ref?.trim();
  if (name && ref) {
    if (refInName(name, ref)) return name;
    return /^\d/.test(ref) ? `${name}, trail ${ref}` : `${name} (${ref})`;
  }
  if (name) return name;
  if (ref) return `Trail ${ref}`;
  return null;
}

export function slugify(text) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function baseId(tags, dir) {
  const name = tags.name?.trim() ?? "";
  const ref = tags.ref?.trim() ?? "";
  const words = name && ref && refInName(name, ref) ? name : `${name} ${ref}`;
  return `${slugify(words)}-${dir}`;
}

// Gives each drafted climb a unique id. A drafted climb that matches an existing
// entry keeps that entry's id through mergeClimbs, so only new ones need care.
export function assignIds(drafted, existing) {
  const taken = new Set(existing.map((e) => e?.id));
  return drafted.map((d) => {
    const old = existing.find((e) => sameClimb(e, d));
    if (old) return { ...d, id: old.id };
    let id = d.id;
    for (let n = 2; taken.has(id); n++) id = `${d.id}-${n}`;
    taken.add(id);
    return { ...d, id };
  });
}

export function nearestZone(zones, p) {
  let best = null;
  for (const z of zones) {
    if (!z.anchor) continue;
    const d = haversine(p, z.anchor);
    if (!best || d < best.d) best = { id: z.id, d };
  }
  return best ? best.id : null;
}

// A profile walked the other way. A sample's wayId names the way of the segment
// that ends at it, so wayIds shift by one sample when the order flips.
export function reverseProfile(profile) {
  const total = profile.length ? profile[profile.length - 1].d : 0;
  const rev = [...profile].reverse();
  return rev.map((s, i) => ({ ...s, d: total - s.d, wayId: i > 0 ? rev[i - 1].wayId : s.wayId }));
}

export function wayLength(nodes) {
  let m = 0;
  for (let i = 1; i < nodes.length; i++) m += haversine(nodes[i - 1], nodes[i]);
  return m;
}

// Distance along the way's nodes to the point on the way closest to p.
function positionAlong(nodes, p) {
  const kx = Math.cos((p.lat * Math.PI) / 180) * 111320;
  const ky = 110540;
  let best = null;
  let walked = 0;
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1];
    const b = nodes[i];
    const ax = (a.lon - p.lon) * kx, ay = (a.lat - p.lat) * ky;
    const dx = (b.lon - a.lon) * kx, dy = (b.lat - a.lat) * ky;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const dist = Math.hypot(ax + t * dx, ay + t * dy);
    const len = haversine(a, b);
    if (!best || dist < best.dist) best = { dist, pos: walked + t * len };
    walked += len;
  }
  return best ? best.pos : 0;
}

// +1 when the climb runs along the way in node order, -1 against it, 0 if unclear.
export function travelSign(nodes, from, to) {
  const a = positionAlong(nodes, from);
  const b = positionAlong(nodes, to);
  return b > a ? 1 : b < a ? -1 : 0;
}

// Figures for one climb {start, end} on a profile of samples {lat, lon, ele, d, wayId}.
// ways: Map of way id -> {tags, nodes}.
export function measureClimb(profile, { start, end }, ways) {
  const length = profile[end].d - profile[start].d;
  const gain = profile[end].ele - profile[start].ele;
  const win = steepestWindow(profile, start, end);

  let uphill = null;
  const seen = new Map(); // wayId -> [first, last] sample index of its segments on the climb
  for (let i = start + 1; i <= end; i++) {
    const id = profile[i].wayId;
    const range = seen.get(id);
    if (range) range[1] = i;
    else seen.set(id, [i, i]);
  }
  for (const id of seen.keys()) {
    const s = parseUphillScale(ways.get(id)?.tags?.["mtb:scale:uphill"]);
    if (s !== null && (uphill === null || s > uphill)) uphill = s;
  }

  let incline = -Infinity;
  for (let i = start + 1; i <= end; i++) {
    if (!(profile[i - 1].d < win.to && profile[i].d > win.from)) continue;
    const way = ways.get(profile[i].wayId);
    const v = parseIncline(way?.tags?.incline);
    if (v === null || wayLength(way.nodes) > SHORT_WAY_M) continue;
    const [first, last] = seen.get(profile[i].wayId);
    const sign = travelSign(way.nodes, profile[first - 1], profile[last]);
    if (sign !== 0) incline = Math.max(incline, v * sign);
  }

  let top = start;
  for (let i = start; i <= end; i++) if (profile[i].ele > profile[top].ele) top = i;
  const midD = (profile[start].d + profile[end].d) / 2;
  let mid = start;
  while (mid < end && profile[mid].d < midD) mid++;

  return {
    length_m: Math.round(length),
    gain_m: Math.round(gain),
    avg_pct: round1((gain / length) * 100),
    max100_pct: ceil1(Math.max(ceil1(win.pct * DEM_FACTOR), incline)),
    uphill_scale: uphill,
    top: [round5(profile[top].lat), round5(profile[top].lon)],
    mid: { lat: profile[mid].lat, lon: profile[mid].lon },
    pts: profile.slice(start, end + 1).map((s) => ({ lat: s.lat, lon: s.lon })),
    bottom: { lat: profile[start].lat, lon: profile[start].lon },
  };
}

const bounds = (pts) => ({
  s: Math.min(...pts.map((p) => p.lat)), n: Math.max(...pts.map((p) => p.lat)),
  w: Math.min(...pts.map((p) => p.lon)), e: Math.max(...pts.map((p) => p.lon)),
});
const PAD = 0.0003; // about 30 m, more than overlapRatio's 15 m tolerance
const boxesTouch = (a, b) =>
  a.s - PAD <= b.n && b.s - PAD <= a.n && a.w - PAD <= b.e && b.w - PAD <= a.e;

// Two climbs are one when they share SHARED_OVERLAP of their geometry and go the
// same way: the top of one is nearer the other's top than its bottom.
function shared(a, b) {
  if (!boxesTouch(a.box, b.box)) return false;
  const topA = { lat: a.top[0], lon: a.top[1] };
  if (haversine(topA, { lat: b.top[0], lon: b.top[1] }) >= haversine(topA, b.bottom)) return false;
  return overlapRatio(a.pts, b.pts) >= SHARED_OVERLAP;
}

const relId = (ref) => Number(ref.split("/")[1]);
// routeRank decides first, so a numbered trail always wins. Within a rank a route
// with both name and ref is preferred, then the lower relation id, so the choice is stable.
const preference = (a, b) =>
  routeRank(a.tags) - routeRank(b.tags) ||
  Number(!(a.tags.name && a.tags.ref)) - Number(!(b.tags.name && b.tags.ref)) ||
  relId(a.rel) - relId(b.rel) ||
  (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0);

// climbs: [{rel: "relation/1", tags, dir, ...measureClimb()}]
// Returns {drafted, skipped, mergedAway}: drafted entries in the climbs.json shape
// plus `match`; skipped [{reason, osm}] for groups with no route name or ref.
export function groupClimbs(climbs, zones) {
  const items = climbs.map((c) => ({ ...c, box: bounds(c.pts) }));
  const parent = items.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (find(i) !== find(j) && shared(items[i], items[j])) parent[find(j)] = find(i);
    }
  }
  const groups = new Map();
  items.forEach((c, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(c);
  });

  const drafted = [];
  const skipped = [];
  let mergedAway = 0;
  for (const members of groups.values()) {
    const rels = [...new Set(members.map((m) => m.rel))].sort();
    const named = members.filter((m) => climbName(m.tags)).sort(preference);
    if (!named.length) {
      skipped.push({ reason: "unnamed route", osm: rels });
      continue;
    }
    mergedAway += members.length - 1;
    const rep = named[0];
    // The page links osm[0], so the route the climb is named after comes first.
    const osm = [rep.rel, ...rels.filter((r) => r !== rep.rel)];
    // Members of a group climb the same way, so the steepest figures of any of
    // them hold for the shared climb (when unsure, rate harder).
    const scales = members.map((m) => m.uphill_scale).filter((u) => u !== null && u !== undefined);
    drafted.push({
      id: baseId(rep.tags, rep.dir),
      name: climbName(rep.tags),
      zone: nearestZone(zones, rep.mid),
      length_m: rep.length_m,
      gain_m: rep.gain_m,
      avg_pct: rep.avg_pct,
      max100_pct: Math.max(...members.map((m) => m.max100_pct)),
      uphill_scale: scales.length ? Math.max(...scales) : null,
      osm,
      source: "draft",
      draft_hash: "",
      note: "",
      match: { osm: rels, dir: rep.dir, top: rep.top },
    });
  }
  return { drafted, skipped, mergedAway };
}
