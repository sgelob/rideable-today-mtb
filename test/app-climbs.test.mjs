import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

/* Load only the DOM-free part of app.js (everything before the render section). */
const full = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const src = full.slice(0, full.indexOf("/* ---------- render"));
const {loadClimbs} = new Function("LOCATIONS", "DEFAULT_LOC", src + "; return {loadClimbs};")([{id: "turin", zones: []}], "turin");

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
