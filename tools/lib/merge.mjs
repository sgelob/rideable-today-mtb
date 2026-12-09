// Merge rules for climbs.json: a fresh draft never overwrites the owner's work.
// Pure functions, Node built-ins only.
import { createHash } from "node:crypto";

export const GENERATED_FIELDS = ["name", "zone", "length_m", "gain_m", "avg_pct", "max100_pct", "uphill_scale", "osm"];

const GRID = 0.0005; // degrees, about 55 m of latitude

export function draftHash(entry) {
  const values = GENERATED_FIELDS.map((f) => entry[f] ?? null);
  return createHash("sha1").update(JSON.stringify(values)).digest("hex").slice(0, 12);
}

const cell = (deg) => Math.round(deg / GRID);

function parts(entry) {
  const m = entry.match;
  return {
    osm: [...m.osm].sort().join(","),
    dir: m.dir,
    ci: cell(m.top[0]),
    cj: cell(m.top[1]),
  };
}

export function matchKey(entry) {
  const p = parts(entry);
  return `${p.osm}|${p.dir}|${p.ci},${p.cj}`;
}

// Grid rounding can split two nearby points across a cell edge, so matching
// accepts the same osm set and direction with tops in the same or an adjacent cell.
export function sameClimb(a, b) {
  if (!a?.match || !b?.match) return false;
  const x = parts(a);
  const y = parts(b);
  return x.osm === y.osm && x.dir === y.dir &&
    Math.abs(x.ci - y.ci) <= 1 && Math.abs(x.cj - y.cj) <= 1;
}

function distance(a, b) {
  const x = parts(a);
  const y = parts(b);
  return Math.hypot(x.ci - y.ci, x.cj - y.cj);
}

// Closest drafted climb that matches `entry`, or null.
function findMatch(entry, drafted) {
  let best = null;
  for (const d of drafted) {
    if (!sameClimb(entry, d)) continue;
    if (!best || distance(entry, d) < distance(entry, best)) best = d;
  }
  return best;
}

const KNOWN_SOURCES = new Set(["draft", "owner", "rejected"]);

// report.warnings lists entries kept untouched because their `source` is not one
// the tool knows (a typo such as "Owner" must not let a run refresh or delete them).
export function mergeClimbs(existing, drafted) {
  const report = { added: 0, refreshed: 0, removed: 0, keptEdited: 0, keptOwner: 0, warnings: [] };
  const entries = [];
  const consumed = new Set();

  for (const entry of existing) {
    if (!entry || typeof entry !== "object" || !KNOWN_SOURCES.has(entry.source)) {
      const what = entry && typeof entry === "object" ? `"${entry.id ?? "(no id)"}" has source ${JSON.stringify(entry.source ?? null)}` : `an entry is ${JSON.stringify(entry)}`;
      report.warnings.push(`${what}, not "draft", "owner" or "rejected"; kept as is.`);
      if (entry?.match) drafted.filter((d) => sameClimb(entry, d)).forEach((d) => consumed.add(d));
      entries.push(entry);
      continue;
    }
    // An entry without `match` (hand-written) can't be matched to a draft.
    const matches = entry.match ? drafted.filter((d) => sameClimb(entry, d)) : [];
    matches.forEach((d) => consumed.add(d));
    const match = entry.match ? findMatch(entry, drafted) : null;

    if (entry.source === "owner") {
      report.keptOwner++;
      entries.push(entry);
    } else if (entry.source === "rejected") {
      entries.push(entry);
    } else { // "draft"
      const unedited = entry.draft_hash === draftHash(entry);
      if (!unedited || !entry.match) {
        report.keptEdited++;
        entries.push(entry);
      } else if (match) {
        const next = { ...entry };
        for (const f of GENERATED_FIELDS) next[f] = match[f] ?? null;
        next.match = match.match;
        next.source = "draft";
        next.draft_hash = draftHash(next);
        report.refreshed++;
        entries.push(next);
      } else {
        report.removed++;
      }
    }
  }

  for (const d of drafted) {
    if (consumed.has(d)) continue;
    const entry = { ...d, source: "draft", note: d.note ?? "" };
    entry.draft_hash = draftHash(entry);
    report.added++;
    entries.push(entry);
  }

  return { entries, report };
}
