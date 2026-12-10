import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {LOCATIONS, DEFAULT_LOC} = createRequire(import.meta.url)("../locations.js");

test("zone ids are unique within each location", () => {
  for(const l of LOCATIONS){
    const ids = l.zones.map(z => z.id);
    assert.ok(ids.every(i => typeof i === "string" && i), l.id + " has a missing id");
    assert.equal(new Set(ids).size, ids.length, l.id + " has duplicate zone ids");
  }
});

test("every turin zone has id and anchor", () => {
  const turin = LOCATIONS.find(l => l.id === "turin");
  assert.deepEqual(turin.zones.map(z => z.id), ["north","sassi","rivodora","cordova","ridge","madd","south"]);
  for(const z of turin.zones){
    assert.ok(z.anchor.lat >= 45.0 && z.anchor.lat <= 45.12, z.id + " lat");
    assert.ok(z.anchor.lon >= 7.70 && z.anchor.lon <= 7.85, z.id + " lon");
  }
});

test("DEFAULT_LOC is \"turin\"", () => {
  assert.equal(DEFAULT_LOC, "turin");
});
