import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";

/* Load only the DOM-free part of app.js (everything before the render section). */
const full = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const src = full.slice(0, full.indexOf("/* ---------- render"));
const {VERDICT_LABEL} = createRequire(import.meta.url)("../climbs-model.js");
const {loadClimbs, climbReasonLine, climbMeta} = new Function("LOCATIONS", "DEFAULT_LOC", "VERDICT_LABEL", src + "; return {loadClimbs, climbReasonLine, climbMeta};")([{id: "turin", zones: []}], "turin", VERDICT_LABEL);

const reply = (status, body) => async () => ({ok: status >= 200 && status < 300, status, json: async () => JSON.parse(body)});

test("loadClimbs resolves null on a 404", async () => {
  assert.equal(await loadClimbs(reply(404, "{}")), null);
});

test("loadClimbs resolves null on invalid JSON", async () => {
  assert.equal(await loadClimbs(reply(200, "{not json")), null);
});

test("loadClimbs resolves null when the request throws", async () => {
  assert.equal(await loadClimbs(async () => { throw new TypeError("network down"); }), null);
});

test("loadClimbs returns the parsed file and asks for the relative URL", async () => {
  let asked;
  const data = await loadClimbs(async url => { asked = url; return reply(200, JSON.stringify({version: 1, areas: {turin: []}}))(); });
  assert.equal(asked, "climbs.json");
  assert.ok(Array.isArray(data.areas.turin));
});

test("climbReasonLine is null when the verdict did not change", () => {
  assert.equal(climbReasonLine({base: "push", verdict: "push", reason: "muddy ground"}), null);
});

test("climbReasonLine explains a changed verdict", () => {
  assert.equal(climbReasonLine({base: "pedalable", verdict: "tough", reason: "soft ground on steep parts"}), "Normally Pedalable: soft ground on steep parts.");
});

test("climbReasonLine is null without a reason", () => {
  assert.equal(climbReasonLine({base: "pedalable", verdict: "tough", reason: null}), null);
});

test("climbMeta leaves out an empty zone name and missing figures", () => {
  assert.equal(climbMeta({zoneName: "", lengthKm: 1.2, avgPct: 7, maxPct: 12}), "1.2 km · avg 7% · steepest 12%");
  assert.equal(climbMeta({zoneName: "Sassi", lengthKm: null, avgPct: null, maxPct: 12}), "Sassi · steepest 12%");
  assert.equal(climbMeta({zoneName: "Sassi", lengthKm: 0.4, avgPct: 0, maxPct: 9}), "Sassi · 0.4 km · avg 0% · steepest 9%");
});
