import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ceil1, areaBbox, routeQuery, parseIncline, parseUphillScale, routeRank, climbName,
  slugify, baseId, assignIds, nearestZone, reverseProfile, travelSign, measureClimb, groupClimbs,
} from "../tools/lib/draft.mjs";

// A straight line heading north from (45, 7.7): 25 m per sample.
const M_PER_DEG = 111195;
const north = (i, step = 25) => ({ lat: 45 + (i * step) / M_PER_DEG, lon: 7.7 });
const profileOf = (eles, wayIdAt = () => 1) =>
  eles.map((ele, i) => ({ ...north(i), ele, d: i * 25, wayId: wayIdAt(i) }));
const wayNodes = (i0, i1) => [north(i0), north(i1)];

test("ceil1 rounds up to 0.1 and ignores float noise", () => {
  assert.equal(ceil1(11.51), 11.6);
  assert.equal(ceil1(10 * 1.15), 11.5);
  assert.equal(ceil1(20 * 1.15), 23);
  assert.equal(ceil1(12), 12);
});

test("areaBbox pads the points by 0.06 degrees", () => {
  const b = areaBbox([{ lat: 45.081, lon: 7.767 }, { lat: 45.036, lon: 7.722 }]);
  assert.deepEqual(b, { s: 44.976, w: 7.662, n: 45.141, e: 7.827 });
});

test("routeQuery asks for route relations and their ways with geometry, in the box", () => {
  const q = routeQuery({ s: 1, w: 2, n: 3, e: 4 });
  assert.match(q, /\[out:json\]/);
  assert.match(q, /relation\["type"="route"\]\["route"~"\^\(hiking\|mtb\|bicycle\)\$"\]\(1,2,3,4\)/);
  assert.match(q, /way\(r\.routes\)\(1,2,3,4\)/);
  assert.match(q, /mtb:scale:uphill/);
  assert.match(q, /\["incline"\]/);
  assert.match(q, /out geom;/);
});

test("parseIncline keeps numeric values and ignores up/down", () => {
  assert.equal(parseIncline("15%"), 15);
  assert.equal(parseIncline("-12%"), -12);
  assert.equal(parseIncline("8"), 8);
  assert.equal(parseIncline("7,5%"), 7.5);
  assert.ok(Math.abs(parseIncline("45°") - 100) < 1e-9);
  assert.equal(parseIncline("up"), null);
  assert.equal(parseIncline("down"), null);
  assert.equal(parseIncline(undefined), null);
});

test("parseUphillScale takes a single digit only", () => {
  assert.equal(parseUphillScale("2"), 2);
  assert.equal(parseUphillScale("0"), 0);
  assert.equal(parseUphillScale("2-3"), null);
  assert.equal(parseUphillScale(undefined), null);
});

test("routeRank: numbered trail, then named loop, then other, then long-distance", () => {
  assert.equal(routeRank({ ref: "58", name: "Anello di Rivodora", network: "lwn" }), 0);
  assert.equal(routeRank({ name: "Anello di Rivodora" }), 1);
  assert.equal(routeRank({ name: "Giro dei colli", roundtrip: "no" }), 1);
  assert.equal(routeRank({ name: "Collina loop", roundtrip: "yes" }), 1);
  assert.equal(routeRank({ name: "Sentiero dei Franchi" }), 2);
  assert.equal(routeRank({ name: "Grande Traversata", ref: "GTC", network: "rwn" }), 3);
});

test("climbName uses name and ref only", () => {
  assert.equal(climbName({ name: "Anello di Rivodora", ref: "58" }), "Anello di Rivodora, trail 58");
  assert.equal(climbName({ name: "Sentiero 58 Rivodora", ref: "58" }), "Sentiero 58 Rivodora");
  assert.equal(climbName({ name: "Grande Traversata", ref: "GTC" }), "Grande Traversata (GTC)");
  assert.equal(climbName({ ref: "28" }), "Trail 28");
  assert.equal(climbName({ name: " Bob " }), "Bob");
  assert.equal(climbName({ route: "hiking" }), null);
});

test("slugify and baseId give readable ids with the direction", () => {
  assert.equal(slugify("Strada dell'Eremo, Pecetto"), "strada-dell-eremo-pecetto");
  assert.equal(slugify("Città"), "citta");
  assert.equal(baseId({ name: "Anello di Rivodora", ref: "58" }, "fwd"), "anello-di-rivodora-58-fwd");
  assert.equal(baseId({ ref: "28" }, "rev"), "28-rev");
});

test("assignIds de-duplicates new ids and keeps an existing match's id", () => {
  const match = (top) => ({ osm: ["relation/1"], dir: "fwd", top });
  const existing = [{ id: "a-fwd", match: match([45.1, 7.7]) }];
  const out = assignIds(
    [
      { id: "a-fwd", match: match([45.1, 7.7]) }, // same climb as existing
      { id: "a-fwd", match: match([45.2, 7.7]) }, // new, clashes
      { id: "a-fwd", match: match([45.3, 7.7]) },
    ],
    existing,
  );
  assert.deepEqual(out.map((d) => d.id), ["a-fwd", "a-fwd-2", "a-fwd-3"]);
});

test("nearestZone picks the closest anchor and skips zones without one", () => {
  const zones = [
    { id: "far", anchor: { lat: 46, lon: 7.7 } },
    { id: "none" },
    { id: "near", anchor: { lat: 45.01, lon: 7.7 } },
  ];
  assert.equal(nearestZone(zones, { lat: 45, lon: 7.7 }), "near");
});

test("reverseProfile flips distances and shifts wayIds to the segment they end", () => {
  // way 1 covers samples 0..2, way 2 covers the segment 2->3
  const p = profileOf([0, 1, 2, 3], (i) => (i <= 2 ? 1 : 2));
  const r = reverseProfile(p);
  assert.deepEqual(r.map((s) => s.d), [0, 25, 50, 75]);
  assert.deepEqual(r.map((s) => s.ele), [3, 2, 1, 0]);
  // reversed segment 0->1 is the old 2->3 (way 2); the rest are way 1
  assert.deepEqual(r.map((s) => s.wayId), [2, 2, 1, 1]);
});

test("travelSign follows the node order of the way", () => {
  const nodes = wayNodes(0, 10);
  assert.equal(travelSign(nodes, north(2), north(6)), 1);
  assert.equal(travelSign(nodes, north(6), north(2)), -1);
  assert.equal(travelSign(nodes, north(3), north(3)), 0);
});

// 1 km at a steady 10% (2.5 m per 25 m sample), on one long way with no tags.
const steady = () => profileOf(Array.from({ length: 41 }, (_, i) => i * 2.5));

test("measureClimb: length, gain, avg and max100 with the 1.15 margin", () => {
  const ways = new Map([[1, { tags: {}, nodes: wayNodes(0, 40) }]]);
  const c = measureClimb(steady(), { start: 0, end: 40 }, ways);
  assert.equal(c.length_m, 1000);
  assert.equal(c.gain_m, 100);
  assert.equal(c.avg_pct, 10);
  assert.equal(c.max100_pct, 11.5);
  assert.equal(c.uphill_scale, null);
  assert.deepEqual(c.top, [Math.round(north(40).lat * 1e5) / 1e5, 7.7]);
});

test("measureClimb: uphill_scale is the highest along the climb only", () => {
  const p = profileOf(Array.from({ length: 41 }, (_, i) => i * 2.5), (i) => (i <= 20 ? 1 : i <= 30 ? 2 : 3));
  const ways = new Map([
    [1, { tags: { "mtb:scale:uphill": "1" }, nodes: wayNodes(0, 20) }],
    [2, { tags: { "mtb:scale:uphill": "3" }, nodes: wayNodes(20, 30) }],
    [3, { tags: { "mtb:scale:uphill": "5" }, nodes: wayNodes(30, 40) }],
  ]);
  assert.equal(measureClimb(p, { start: 0, end: 30 }, ways).uphill_scale, 3);
});

// Steady 10% except a 100 m wall at 20% over samples 16..20, which lies on a
// short (100 m) way 2. Everything else is way 1.
const withWall = () => {
  const eles = [0];
  for (let i = 1; i <= 40; i++) eles.push(eles[i - 1] + (i > 16 && i <= 20 ? 5 : 2.5));
  return profileOf(eles, (i) => (i > 16 && i <= 20 ? 2 : 1));
};

test("measureClimb: a short way's numeric incline raises max100 in the travel direction", () => {
  const ways = new Map([
    [1, { tags: {}, nodes: wayNodes(0, 40) }],
    [2, { tags: { incline: "30%" }, nodes: wayNodes(16, 20) }],
  ]);
  assert.equal(measureClimb(withWall(), { start: 0, end: 40 }, ways).max100_pct, 30);
});

test("measureClimb: an incline tagged against the travel direction counts negated", () => {
  const ways = new Map([
    [1, { tags: {}, nodes: wayNodes(0, 40) }],
    [2, { tags: { incline: "-30%" }, nodes: wayNodes(20, 16) }], // drawn downhill
  ]);
  assert.equal(measureClimb(withWall(), { start: 0, end: 40 }, ways).max100_pct, 30);
  const flipped = new Map([
    [1, { tags: {}, nodes: wayNodes(0, 40) }],
    [2, { tags: { incline: "30%" }, nodes: wayNodes(20, 16) }], // says 30% down our way
  ]);
  assert.equal(measureClimb(withWall(), { start: 0, end: 40 }, flipped).max100_pct, 23);
});

test("measureClimb: incline on a way over 300 m, or 'up', is ignored", () => {
  const long = new Map([[1, { tags: { incline: "40%" }, nodes: wayNodes(0, 40) }]]);
  assert.equal(measureClimb(steady(), { start: 0, end: 40 }, long).max100_pct, 11.5);
  const up = new Map([
    [1, { tags: {}, nodes: wayNodes(0, 40) }],
    [2, { tags: { incline: "up" }, nodes: wayNodes(16, 20) }],
  ]);
  assert.equal(measureClimb(withWall(), { start: 0, end: 40 }, up).max100_pct, 23);
});

test("measureClimb: an incline outside the steepest window is ignored", () => {
  const p = withWall().map((s, i) => ({ ...s, wayId: i >= 2 && i <= 4 ? 2 : 1 }));
  const ways = new Map([
    [1, { tags: {}, nodes: wayNodes(0, 40) }],
    [2, { tags: { incline: "30%" }, nodes: wayNodes(1, 4) }],
  ]);
  assert.equal(measureClimb(p, { start: 0, end: 40 }, ways).max100_pct, 23);
});

const climbOn = (rel, tags, dir, offsetLon = 0, extra = {}) => {
  const ways = new Map([[1, { tags: {}, nodes: wayNodes(0, 40) }]]);
  const p = steady().map((s) => ({ ...s, lon: s.lon + offsetLon }));
  return { rel, tags, dir, ...measureClimb(p, { start: 0, end: 40 }, ways), ...extra };
};
const zones = [{ id: "sassi", anchor: { lat: 45.004, lon: 7.7 } }, { id: "far", anchor: { lat: 46, lon: 7 } }];

test("groupClimbs merges shared climbs under the most specific route", () => {
  const out = groupClimbs([
    climbOn("relation/30", { name: "Grande Traversata", ref: "GTC", network: "rwn" }, "fwd"),
    climbOn("relation/20", { name: "Anello di Rivodora" }, "rev"),
    climbOn("relation/10", { name: "Anello di Rivodora", ref: "58", network: "lwn" }, "fwd"),
  ], zones);
  assert.equal(out.drafted.length, 1);
  assert.equal(out.mergedAway, 2);
  const d = out.drafted[0];
  assert.equal(d.name, "Anello di Rivodora, trail 58");
  assert.equal(d.id, "anello-di-rivodora-58-fwd");
  assert.equal(d.zone, "sassi");
  assert.deepEqual(d.osm, ["relation/10", "relation/20", "relation/30"]);
  assert.deepEqual(d.match, { osm: d.osm, dir: "fwd", top: d.match.top });
  assert.deepEqual(Object.keys(d), [
    "id", "name", "zone", "length_m", "gain_m", "avg_pct", "max100_pct", "uphill_scale",
    "osm", "source", "draft_hash", "note", "match",
  ]);
  assert.equal(d.source, "draft");
  assert.equal(d.note, "");
});

test("groupClimbs keeps apart climbs that are 100 m apart", () => {
  const out = groupClimbs([
    climbOn("relation/1", { ref: "1" }, "fwd"),
    climbOn("relation/2", { ref: "2" }, "fwd", 100 / (M_PER_DEG * Math.cos((45 * Math.PI) / 180))),
  ], zones);
  assert.equal(out.drafted.length, 2);
});

test("groupClimbs keeps apart climbs going opposite ways on the same line", () => {
  const down = climbOn("relation/2", { ref: "2" }, "fwd");
  // same line, but the top is at the other end
  const flipped = { ...down, top: [45, 7.7], bottom: { lat: north(40).lat, lon: 7.7 } };
  const out = groupClimbs([climbOn("relation/1", { ref: "1" }, "fwd"), flipped], zones);
  assert.equal(out.drafted.length, 2);
});

test("groupClimbs skips a climb whose routes have neither name nor ref", () => {
  const out = groupClimbs([climbOn("relation/5", { route: "hiking" }, "fwd")], zones);
  assert.deepEqual(out.drafted, []);
  assert.deepEqual(out.skipped, [{ reason: "unnamed route", osm: ["relation/5"] }]);
});

// Tags as they are on the real Turin relations.
const GTC = { name: "Grande Traversata della Collina Tratto 5", ref: "GTC", network: "lwn", route: "hiking" };
const AV = { name: "Anello Verde", ref: "AV", network: "lwn", route: "hiking", roundtrip: "yes" };
const PBM = { name: "Percorso Bruno Marasso", ref: "PBM", network: "lwn", route: "hiking", roundtrip: "yes" };
const T016 = { ref: "016", network: "lwn", route: "hiking" };
const T003A = { ref: "003A", network: "lwn", route: "hiking" };
const CDB = { name: "Cammino Don Bosco Tappa 1", ref: "CDB 1", network: "rwn", route: "hiking" };
const SDP = { name: "Sentiero dei Pianeti", ref: "SdP", network: "lwn", route: "hiking", roundtrip: "no" };

test("routeRank on real-shaped tags: digit refs first, letter refs and stages last", () => {
  assert.equal(routeRank(T016), 0);
  assert.equal(routeRank(T003A), 0);
  assert.equal(routeRank({ ref: "065", name: "L'Antica Strada della Pulchra Rada", network: "lwn" }), 0);
  assert.equal(routeRank(AV), 1);
  assert.equal(routeRank(PBM), 1);
  assert.equal(routeRank({ name: "Il sentiero di Valle San Pietro", network: "lwn", roundtrip: "no" }), 2);
  assert.equal(routeRank(GTC), 3);
  assert.equal(routeRank(CDB), 3);
  assert.equal(routeRank(SDP), 3);
});

test("groupClimbs names a shared climb after the numbered trail, not GTC, AV or PBM", () => {
  for (const other of [GTC, AV, PBM]) {
    const out = groupClimbs([
      climbOn("relation/12571685", other, "fwd"),
      climbOn("relation/332138", T016, "rev"),
    ], zones);
    assert.equal(out.drafted.length, 1);
    assert.equal(out.drafted[0].name, "Trail 016", `against ${other.name}`);
  }
  const out = groupClimbs([climbOn("relation/1", GTC, "fwd"), climbOn("relation/2", AV, "fwd")], zones);
  assert.equal(out.drafted[0].name, "Anello Verde (AV)");
});

test("groupClimbs puts the named route's relation first in osm and keeps match.osm sorted", () => {
  const out = groupClimbs([
    climbOn("relation/10", GTC, "fwd"),
    climbOn("relation/9", AV, "fwd"),
    climbOn("relation/30", T016, "fwd"),
  ], zones);
  const d = out.drafted[0];
  assert.equal(d.name, "Trail 016");
  assert.deepEqual(d.osm, ["relation/30", "relation/10", "relation/9"]);
  assert.deepEqual(d.match.osm, ["relation/10", "relation/30", "relation/9"]);
});

test("groupClimbs takes the steepest max100 and highest uphill scale of the group", () => {
  const out = groupClimbs([
    climbOn("relation/1", T016, "fwd", 0, { max100_pct: 14.2, uphill_scale: null, length_m: 900 }),
    climbOn("relation/2", GTC, "fwd", 0, { max100_pct: 19.7, uphill_scale: 3, length_m: 1200 }),
    climbOn("relation/3", AV, "fwd", 0, { max100_pct: 16, uphill_scale: 2 }),
  ], zones);
  const d = out.drafted[0];
  assert.equal(d.name, "Trail 016");
  assert.equal(d.max100_pct, 19.7);
  assert.equal(d.uphill_scale, 3);
  assert.equal(d.length_m, 900);
});

test("groupClimbs keeps uphill_scale null when no member has one", () => {
  const out = groupClimbs([
    climbOn("relation/1", T016, "fwd", 0, { uphill_scale: null }),
    climbOn("relation/2", GTC, "fwd", 0, { uphill_scale: null }),
  ], zones);
  assert.equal(out.drafted[0].uphill_scale, null);
});
