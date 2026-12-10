// Climb verdict model: classic script, globals in the browser, exports under Node.
const CLIMB_RULES = {pedalable: {max: 15, uphill: 2}, tough: {max: 20, uphill: 3}, softSteep: 12};
const VERDICT_LABEL = {pedalable: "Pedalable", tough: "Tough", push: "Push or motor", off: "Stay off", snow: "Snow"};
const CLIMB_LEVELS = ["pedalable", "tough", "push"];
const CLIMB_RANK = {pedalable: 0, tough: 1, push: 2, off: 3, snow: 3};

function baseVerdict(climb){
  const m = climbNumber(climb.max100_pct), u = climb.uphill_scale;
  if(m === null) return "push";
  if(m <= CLIMB_RULES.pedalable.max && (u == null || u <= CLIMB_RULES.pedalable.uphill)) return "pedalable";
  if(m <= CLIMB_RULES.tough.max && (u == null || u <= CLIMB_RULES.tough.uphill)) return "tough";
  return "push";
}

function climbDrop(level){
  return CLIMB_LEVELS[Math.min(CLIMB_LEVELS.indexOf(level) + 1, CLIMB_LEVELS.length - 1)];
}

function todayVerdict(climb, zoneClass){
  const base = baseVerdict(climb);
  if(zoneClass === "off") return {verdict: "off", base, reason: "zone is too wet"};
  if(zoneClass === "snow") return {verdict: "snow", base, reason: "snow on the ground"};
  if(zoneClass === "mud") return {verdict: climbDrop(base), base, reason: "muddy ground"};
  if(zoneClass === "care" && climb.max100_pct > CLIMB_RULES.softSteep){
    return {verdict: climbDrop(base), base, reason: "soft ground on steep parts"};
  }
  return {verdict: base, base, reason: null};
}

// A finite number, or null. Hand-edited entries may miss figures; the page shows
// what is there, and a missing max100_pct rates the climb as "push" (when unsure, rate harder).
function climbNumber(v){
  if(v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function climbRows(climbs, zoneClassById, zoneNameById){
  return climbs.filter(c => c && typeof c === "object" && c.source !== "rejected").map(c => {
    const t = todayVerdict(c, zoneClassById[c.zone]);
    const length = climbNumber(c.length_m);
    const osm = Array.isArray(c.osm) && typeof c.osm[0] === "string" && c.osm[0] ? c.osm[0] : null;
    return {
      id: c.id, name: String(c.name || c.id || "Unnamed climb"),
      href: osm ? "https://www.openstreetmap.org/" + osm : null,
      zoneName: zoneNameById[c.zone] || "",
      lengthKm: length === null ? null : Math.round(length / 100) / 10,
      avgPct: climbNumber(c.avg_pct), maxPct: climbNumber(c.max100_pct),
      verdict: t.verdict, base: t.base, reason: t.reason,
      unchecked: c.source === "draft",
      greyed: t.verdict === "off" || t.verdict === "snow",
      note: c.note,
    };
  }).sort((a, b) => CLIMB_RANK[a.verdict] - CLIMB_RANK[b.verdict] || (a.maxPct ?? Infinity) - (b.maxPct ?? Infinity) || 0);
}

if (typeof module !== "undefined") module.exports = {CLIMB_RULES, VERDICT_LABEL, baseVerdict, todayVerdict, climbRows};
