import { test } from "node:test";
import assert from "node:assert/strict";
import {
  haversine, chainRoute, resample, findClimbs, steepest100, steepestWindow, smoothProfile, overlapRatio,
} from "../tools/lib/sections.mjs";

const M_PER_DEG_LAT = 111195; // metres per degree of latitude (sphere, R = 6371 km)
const line = (n, stepM, lat0 = 45, lon0 = 7) =>
  Array.from({ length: n }, (_, i) => ({ lat: lat0 + (i * stepM) / M_PER_DEG_LAT, lon: lon0 }));
const way = (id, nodes) => ({ id, tags: {}, nodes });

test("haversine: 0.001 deg of latitude is about 111 m", () => {
  const d = haversine({ lat: 45, lon: 7 }, { lat: 45.001, lon: 7 });
  assert.ok(Math.abs(d - 111.2) < 0.5, String(d));
  assert.equal(haversine({ lat: 45, lon: 7 }, { lat: 45, lon: 7 }), 0);
});

test("chainRoute: two ways 400 m apart give 2 pieces", () => {
  const a = line(3, 100);                         // 0..200 m
  const b = line(3, 100, 45 + 600 / M_PER_DEG_LAT); // 600..800 m
  const pieces = chainRoute([way(1, a), way(2, b)]);
  assert.equal(pieces.length, 2);
});

test("chainRoute: out-of-order and reversed ways join into 1 piece with no jump over 50 m", () => {
  const all = line(13, 50); // 0..600 m
  const w1 = all.slice(0, 5);        // 0..200
  const w2 = all.slice(4, 9);        // 200..400
  const w3 = all.slice(8, 13);       // 400..600
  const pieces = chainRoute([way(3, w3), way(1, w1), way(2, [...w2].reverse())]);
  assert.equal(pieces.length, 1);
  const p = pieces[0];
  for (let i = 1; i < p.length; i++) {
    assert.ok(haversine(p[i - 1], p[i]) <= 50, `jump at ${i}`);
  }
  assert.ok(haversine(p[0], p[p.length - 1]) > 590);
  assert.deepEqual(new Set(p.map((n) => n.wayId)), new Set([1, 2, 3]));
});

test("resample: cumulative d every 25 m, keeps wayId, ends on the last point", () => {
  const piece = line(3, 100).map((n) => ({ ...n, wayId: 7 })); // 200 m
  const r = resample(piece, 25);
  assert.equal(r.length, 9);
  assert.equal(r[0].d, 0);
  assert.ok(Math.abs(r[1].d - 25) < 0.5);
  assert.ok(Math.abs(r[8].d - 200) < 0.5);
  assert.ok(r.every((p) => p.wayId === 7));
});

const prof = (eles, step = 25) => eles.map((ele, i) => ({ d: i * step, ele }));

test("findClimbs: 0 to 100 m over 1 km with an 8 m dip is one climb", () => {
  const eles = [];
  for (let i = 0; i <= 40; i++) eles.push(i * 2.5);
  // dip of 8 m at the middle
  for (let i = 20; i <= 22; i++) eles[i] -= 8;
  const climbs = findClimbs(prof(eles));
  assert.equal(climbs.length, 1);
  assert.equal(climbs[0].start, 0);
  assert.equal(climbs[0].end, 40);
});

test("findClimbs: 12 m dip with 45 m gain each side gives no climbs", () => {
  const up = Array.from({ length: 19 }, (_, i) => i * 2.5); // 0..45
  const down = [45 - 12];
  const up2 = Array.from({ length: 19 }, (_, i) => 33 + i * 2.5); // 33..78
  const climbs = findClimbs(prof([...up, ...down, ...up2]));
  assert.deepEqual(climbs, []);
});

test("findClimbs: descending profile gives no climbs", () => {
  assert.deepEqual(findClimbs(prof(Array.from({ length: 40 }, (_, i) => 100 - i * 2))), []);
});

test("steepest100: flat 500 m, 100 m at 20%, 400 m at 5% is 20", () => {
  const eles = [];
  let e = 0;
  for (let d = 0; d <= 1000; d += 25) {
    eles.push(e);
    const slope = d < 500 ? 0 : d < 600 ? 0.2 : 0.05;
    e += 25 * slope;
  }
  const p = prof(eles);
  const pct = steepest100(p, 0, p.length - 1);
  assert.ok(Math.abs(pct - 20) <= 0.5, String(pct));
});

test("steepest100: interpolates when spacing does not divide 100 m", () => {
  const p = Array.from({ length: 20 }, (_, i) => ({ d: i * 30, ele: i * 30 * 0.1 }));
  const pct = steepest100(p, 0, p.length - 1);
  assert.ok(Math.abs(pct - 10) <= 0.5, String(pct));
});

test("steepestWindow: reports where the steepest 100 m lies", () => {
  const eles = [];
  let e = 0;
  for (let d = 0; d <= 1000; d += 25) {
    eles.push(e);
    e += 25 * (d >= 500 && d < 600 ? 0.2 : 0);
  }
  const p = prof(eles);
  const w = steepestWindow(p, 0, p.length - 1);
  assert.deepEqual(w, { pct: 20, from: 500, to: 600 });
  assert.equal(steepest100(p, 0, p.length - 1), w.pct);
});

test("steepestWindow: a climb under 100 m is one window over its length", () => {
  const p = prof([0, 5, 10]);
  assert.deepEqual(steepestWindow(p, 0, 2), { pct: 20, from: 0, to: 50 });
});

test("smoothProfile: a single 10 m spike in a flat profile drops to at most 3.4 m", () => {
  const p = prof([0, 0, 0, 10, 0, 0, 0]);
  const s = smoothProfile(p);
  assert.ok(Math.max(...s.map((x) => x.ele)) <= 3.4);
  assert.deepEqual(s.map((x) => x.d), p.map((x) => x.d));
  assert.equal(p[3].ele, 10); // input untouched
});

test("smoothProfile: a constant slope is unchanged in the interior; ends average what exists", () => {
  const p = prof([0, 2.5, 5, 7.5, 10]);
  const s = smoothProfile(p).map((x) => x.ele);
  assert.deepEqual(s.slice(1, -1), [2.5, 5, 7.5]);
  assert.equal(s[0], 1.25);
  assert.equal(s[4], 8.75);
});

test("overlapRatio: identical line is 1, parallel line 100 m away is 0", () => {
  const a = line(10, 25);
  const off = a.map((p) => ({ lat: p.lat, lon: p.lon + 0.0013 })); // ~100 m east at 45N
  assert.equal(overlapRatio(a, a), 1);
  assert.equal(overlapRatio(a, off), 0);
});
