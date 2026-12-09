// Climb verdict model: classic script, globals in the browser, exports under Node.
const CLIMB_RULES = {pedalable: {max: 15, uphill: 2}, tough: {max: 20, uphill: 3}, softSteep: 12};
const VERDICT_LABEL = {pedalable: "Pedalable", tough: "Tough", push: "Push or motor", off: "Stay off", snow: "Snow"};
const CLIMB_LEVELS = ["pedalable", "tough", "push"];
const CLIMB_RANK = {pedalable: 0, tough: 1, push: 2, off: 3, snow: 3};

function baseVerdict(climb){
  const m = climb.max100_pct, u = climb.uphill_scale;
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

function climbRows(climbs, zoneClassById, zoneNameById){
  return climbs.filter(c => c.source !== "rejected").map(c => {
    const t = todayVerdict(c, zoneClassById[c.zone]);
    return {
      id: c.id, name: c.name,
      href: "https://www.openstreetmap.org/" + c.osm[0],
      zoneName: zoneNameById[c.zone] || "",
      lengthKm: Math.round(c.length_m / 100) / 10,
      avgPct: Number(c.avg_pct), maxPct: Number(c.max100_pct),
      verdict: t.verdict, base: t.base, reason: t.reason,
      unchecked: c.source === "draft",
      greyed: t.verdict === "off" || t.verdict === "snow",
      note: c.note,
    };
  }).sort((a, b) => CLIMB_RANK[a.verdict] - CLIMB_RANK[b.verdict] || a.maxPct - b.maxPct);
}

if (typeof module !== "undefined") module.exports = {CLIMB_RULES, VERDICT_LABEL, baseVerdict, todayVerdict, climbRows};
