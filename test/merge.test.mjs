import { test } from "node:test";
import assert from "node:assert/strict";
import { GENERATED_FIELDS, draftHash, matchKey, sameClimb, mergeClimbs } from "../tools/lib/merge.mjs";

const gen = (o = {}) => ({
  id: "a-1", name: "Alpha", zone: "sassi", length_m: 1000, gain_m: 80, avg_pct: 8,
  max100_pct: 12, uphill_scale: 2, osm: ["relation/1"],
  match: { osm: ["relation/1"], dir: "fwd", top: [45.0802, 7.7501] }, ...o,
});
const draftEntry = (o = {}) => {
  const e = { ...gen(), source: "draft", note: "", ...o };
  e.draft_hash = o.draft_hash ?? draftHash(e);
  return e;
};
const fresh = (o = {}) => gen(o); // what the drafting tool emits

test("GENERATED_FIELDS and draftHash", () => {
  assert.deepEqual(GENERATED_FIELDS, ["name", "zone", "length_m", "gain_m", "avg_pct", "max100_pct", "uphill_scale", "osm"]);
  const h = draftHash(gen());
  assert.match(h, /^[0-9a-f]{12}$/);
  assert.equal(draftHash({ ...gen(), note: "x", source: "owner" }), h);
  assert.notEqual(draftHash(gen({ max100_pct: 13 })), h);
});

test("owner entry is untouched even when the draft differs", () => {
  const owner = draftEntry({ source: "owner", max100_pct: 25, note: "wall" });
  const r = mergeClimbs([owner], [fresh({ max100_pct: 10 })]);
  assert.deepEqual(r.entries, [owner]);
  assert.equal(r.report.keptOwner, 1);
  assert.equal(r.report.added, 0);
});

test("rejected entry is kept and its draft never re-added", () => {
  const rej = draftEntry({ source: "rejected" });
  const r = mergeClimbs([rej], [fresh()]);
  assert.deepEqual(r.entries, [rej]);
  assert.equal(r.report.added, 0);
});

test("unedited draft is refreshed", () => {
  const old = draftEntry({ note: "n" });
  const r = mergeClimbs([old], [fresh({ length_m: 1200, max100_pct: 14 })]);
  assert.equal(r.entries.length, 1);
  const e = r.entries[0];
  assert.equal(e.length_m, 1200);
  assert.equal(e.max100_pct, 14);
  assert.equal(e.source, "draft");
  assert.equal(e.id, "a-1");
  assert.equal(e.note, "n");
  assert.equal(e.draft_hash, draftHash(e));
  assert.equal(r.report.refreshed, 1);
});

test("edited draft is kept as is and counted", () => {
  const old = draftEntry();
  old.name = "Alpha (my edit)";
  const r = mergeClimbs([old], [fresh({ length_m: 1200 })]);
  assert.deepEqual(r.entries, [old]);
  assert.equal(r.report.keptEdited, 1);
  assert.equal(r.report.refreshed, 0);
});

test("new draft is added with source draft and fresh hash", () => {
  const d = fresh({ id: "b-1", match: { osm: ["relation/2"], dir: "fwd", top: [45.1, 7.8] }, osm: ["relation/2"] });
  const r = mergeClimbs([], [d]);
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0].source, "draft");
  assert.equal(r.entries[0].draft_hash, draftHash(d));
  assert.equal(r.entries[0].note, "");
  assert.equal(r.report.added, 1);
});

test("vanished unedited draft is removed", () => {
  const r = mergeClimbs([draftEntry()], []);
  assert.deepEqual(r.entries, []);
  assert.equal(r.report.removed, 1);
});

test("vanished edited draft is kept", () => {
  const old = draftEntry();
  old.zone = "ridge";
  const r = mergeClimbs([old], []);
  assert.deepEqual(r.entries, [old]);
  assert.equal(r.report.keptEdited, 1);
  assert.equal(r.report.removed, 0);
});

test("vanished owner entry is kept", () => {
  const owner = draftEntry({ source: "owner" });
  const r = mergeClimbs([owner], []);
  assert.deepEqual(r.entries, [owner]);
  assert.equal(r.report.keptOwner, 1);
});

test("order is stable: existing order, new drafts appended", () => {
  const a = draftEntry({ id: "a", source: "owner" });
  const b = draftEntry({ id: "b", osm: ["relation/2"], match: { osm: ["relation/2"], dir: "fwd", top: [45.2, 7.9] } });
  const c = fresh({ id: "c", osm: ["relation/3"], match: { osm: ["relation/3"], dir: "rev", top: [45.3, 7.7] } });
  const r = mergeClimbs([a, b], [c, fresh({ id: "b2", osm: ["relation/2"], match: b.match })]);
  assert.deepEqual(r.entries.map((e) => e.id), ["a", "b", "c"]);
});

test("direction and osm set distinguish climbs", () => {
  const rev = fresh({ match: { osm: ["relation/1"], dir: "rev", top: [45.0802, 7.7501] } });
  const r = mergeClimbs([draftEntry()], [fresh(), rev]);
  assert.equal(r.report.added, 1);
  assert.equal(r.report.refreshed, 1);
});

test("matchKey: top shifted by 20 m gives the same key (mid-cell point)", () => {
  const a = gen({ match: { osm: ["relation/2", "relation/1"], dir: "fwd", top: [45.08, 7.75] } });
  const b = gen({ match: { osm: ["relation/1", "relation/2"], dir: "fwd", top: [45.08 + 20 / 111320, 7.75] } });
  assert.equal(matchKey(a), matchKey(b));
});

test("20 m shift across a grid boundary still matches in merge", () => {
  // Cell edges lie at odd multiples of 0.00025; this point is just south of one.
  const south = [45.08225 - 0.00005, 7.7502];
  const north = [south[0] + 20 / 111320, 7.7502];
  const a = gen({ match: { osm: ["relation/1"], dir: "fwd", top: south } });
  const b = gen({ match: { osm: ["relation/1"], dir: "fwd", top: north } });
  assert.notEqual(matchKey(a), matchKey(b));
  assert.ok(sameClimb(a, b));
  const old = draftEntry({ match: a.match });
  const r = mergeClimbs([old], [{ ...fresh({ length_m: 1111 }), match: b.match }]);
  assert.equal(r.report.refreshed, 1);
  assert.equal(r.report.added, 0);
  assert.equal(r.report.removed, 0);
});

test("far-apart tops do not match", () => {
  const a = gen();
  const b = gen({ match: { osm: ["relation/1"], dir: "fwd", top: [45.0902, 7.7501] } });
  assert.ok(!sameClimb(a, b));
});

test("owner and rejected entries without match are kept and do not throw", () => {
  const { match, ...bare } = draftEntry({ source: "owner" });
  const { match: _m, ...bareRej } = draftEntry({ id: "r", source: "rejected" });
  const r = mergeClimbs([bare, bareRej], [fresh()]);
  assert.deepEqual(r.entries.slice(0, 2), [bare, bareRej]);
  assert.equal(r.report.keptOwner, 1);
  assert.equal(r.report.added, 1);
});

test("draft entry without match is kept and counted as edited", () => {
  const { match, ...bare } = draftEntry();
  const r = mergeClimbs([bare], []);
  assert.deepEqual(r.entries, [bare]);
  assert.equal(r.report.keptEdited, 1);
  assert.equal(r.report.removed, 0);
});

test("sameClimb is false when either side lacks match", () => {
  const { match, ...bare } = gen();
  assert.equal(sameClimb(bare, gen()), false);
  assert.equal(sameClimb(gen(), bare), false);
});

test("unknown source is kept untouched, its draft not re-added, and warned about", () => {
  const typo = draftEntry({ source: "Owner", max100_pct: 25 });
  const gone = draftEntry({ id: "b-1", source: "checked", match: { osm: ["relation/9"], dir: "fwd", top: [45.2, 7.9] } });
  const r = mergeClimbs([typo, gone, null], [fresh({ max100_pct: 10 })]);
  assert.deepEqual(r.entries, [typo, gone, null]);
  assert.equal(r.report.added, 0);
  assert.equal(r.report.refreshed, 0);
  assert.equal(r.report.removed, 0);
  assert.equal(r.report.warnings.length, 3);
  assert.match(r.report.warnings[0], /"a-1" has source "Owner"/);
  assert.match(r.report.warnings[1], /"b-1" has source "checked"/);
});

test("known sources give no warnings", () => {
  const r = mergeClimbs([draftEntry(), draftEntry({ id: "o", source: "owner" })], [fresh()]);
  assert.deepEqual(r.report.warnings, []);
});

test("an osm list with the named route first still matches its sorted match.osm", () => {
  const two = { osm: ["relation/1", "relation/2"], dir: "fwd", top: [45.0802, 7.7501] };
  const old = draftEntry({ osm: ["relation/2", "relation/1"], match: two });
  const next = fresh({ osm: ["relation/2", "relation/1"], match: { ...two, osm: ["relation/1", "relation/2"] }, max100_pct: 15 });
  assert.equal(matchKey(old), matchKey(next));
  const r = mergeClimbs([old], [next]);
  assert.equal(r.report.refreshed, 1);
  assert.deepEqual(r.entries[0].osm, ["relation/2", "relation/1"]);
  assert.equal(r.entries[0].max100_pct, 15);
});
