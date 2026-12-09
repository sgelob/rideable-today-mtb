import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {CLIMB_RULES, VERDICT_LABEL, baseVerdict, todayVerdict, climbRows} = createRequire(import.meta.url)("../climbs-model.js");

const c = (max, scale = null) => ({max100_pct: max, uphill_scale: scale});

test("rules and labels", () => {
  assert.deepEqual(CLIMB_RULES, {pedalable:{max:15, uphill:2}, tough:{max:20, uphill:3}, softSteep:12});
  assert.equal(VERDICT_LABEL.push, "Push or motor");
});

test("baseVerdict thresholds", () => {
  assert.equal(baseVerdict(c(15, 2)), "pedalable");
  assert.equal(baseVerdict(c(15.1, null)), "tough");
  assert.equal(baseVerdict(c(20, 3)), "tough");
  assert.equal(baseVerdict(c(20.1, null)), "push");
  assert.equal(baseVerdict(c(10, 4)), "push");
});

test("care leaves 12 alone", () => {
  assert.equal(todayVerdict(c(12, 1), "care").verdict, "pedalable");
});

test("care drops steeper climbs one level", () => {
  const r = todayVerdict(c(13, 1), "care");
  assert.equal(r.verdict, "tough");
  assert.equal(r.base, "pedalable");
  assert.equal(r.reason, "soft ground on steep parts");
});

test("mud drops one level, capped at push", () => {
  assert.equal(todayVerdict(c(10, 1), "mud").verdict, "tough");
  assert.equal(todayVerdict(c(18, 3), "mud").verdict, "push");
  assert.equal(todayVerdict(c(30, 4), "mud").verdict, "push");
  assert.equal(todayVerdict(c(10, 1), "mud").reason, "muddy ground");
});

test("off and snow keep base", () => {
  const o = todayVerdict(c(10, 1), "off");
  assert.deepEqual([o.verdict, o.base, o.reason], ["off", "pedalable", "zone is too wet"]);
  const s = todayVerdict(c(18, 3), "snow");
  assert.deepEqual([s.verdict, s.base, s.reason], ["snow", "tough", "snow on the ground"]);
});

test("go and ice leave verdict as base", () => {
  for(const z of ["go", "ice"]){
    const r = todayVerdict(c(18, 3), z);
    assert.equal(r.verdict, "tough");
    assert.equal(r.reason, null);
  }
});

const entry = (id, max, extra = {}) => ({id, name: id, max100_pct: max, uphill_scale: null, zone: "z", osm: ["relation/1"], source: "auto", length_m: 1234, avg_pct: 7, note: "", ...extra});

test("unknown zone falls back to base verdict", () => {
  const rows = climbRows([entry("a", 10, {zone: "typo"})], {z: "mud"}, {z: "Zed"});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].verdict, "pedalable");
  assert.equal(rows[0].reason, null);
  assert.equal(rows[0].zoneName, "");
});

test("climbRows maps fields", () => {
  const [r] = climbRows([entry("a", 10, {source: "draft"})], {z: "off"}, {z: "Zed"});
  assert.equal(r.href, "https://www.openstreetmap.org/relation/1");
  assert.equal(r.zoneName, "Zed");
  assert.equal(r.lengthKm, 1.2);
  assert.equal(r.avgPct, 7);
  assert.equal(r.maxPct, 10);
  assert.equal(r.unchecked, true);
  assert.equal(r.greyed, true);
});

test("climbRows drops rejected and sorts by verdict then maxPct", () => {
  const rows = climbRows([
    entry("push", 25), entry("tough2", 18), entry("rej", 5, {source: "rejected"}),
    entry("ped", 14), entry("tough1", 16), entry("ped0", 8),
  ], {z: "go"}, {z: "Zed"});
  assert.deepEqual(rows.map(r => r.id), ["ped0", "ped", "tough1", "tough2", "push"]);
});

test("climbRows skips non-object entries and links only when osm is there", () => {
  const rows = climbRows([
    null, "junk", 7,
    entry("no-osm", 12, {osm: undefined}),
    entry("empty-osm", 13, {osm: []}),
    entry("ok", 14),
  ], {z: "go"}, {z: "Zed"});
  assert.deepEqual(rows.map(r => r.id), ["no-osm", "empty-osm", "ok"]);
  assert.equal(rows[0].href, null);
  assert.equal(rows[0].name, "no-osm");
  assert.equal(rows[1].href, null);
  assert.equal(rows[2].href, "https://www.openstreetmap.org/relation/1");
});

test("climbRows tolerates missing figures without NaN and rates a missing max100 as push", () => {
  const [r] = climbRows([{id: "bare", name: "Bare", zone: "z", source: "owner"}], {z: "go"}, {z: "Zed"});
  assert.equal(r.lengthKm, null);
  assert.equal(r.avgPct, null);
  assert.equal(r.maxPct, null);
  assert.equal(r.verdict, "push");
  assert.equal(baseVerdict({max100_pct: null}), "push");
  assert.equal(baseVerdict({max100_pct: "x"}), "push");
});
