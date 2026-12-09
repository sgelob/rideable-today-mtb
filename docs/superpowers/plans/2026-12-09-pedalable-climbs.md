# Pedalable Climbs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "Climbs without a motor" section to Turin Hills. Each climb's pedalable verdict is adjusted for today's mud. The climbs come from a `climbs.json` that a Node script drafts from OpenStreetMap and the owner then edits.

**Architecture:** The page stays static. Pure browser logic goes into small classic scripts that also export to Node for tests: `locations.js` holds the data and `climbs-model.js` holds the verdicts. `app.js` fetches `climbs.json` from its own origin and renders the section. A separate Node tool, `tools/draft-climbs.mjs`, builds and merges `climbs.json` offline. Its pure pieces live in `tools/lib/` and are unit-tested.

**Tech Stack:** Vanilla JS (browser), Node 22 (`node:test`, `fetch`, `node:crypto`), Overpass API, OpenTopoData `eudem25m` elevation (25 m grid).

**Spec:** `docs/superpowers/specs/2026-12-09-pedalable-climbs-design.md`

## Global Constraints

- No new outside requests from the page. It fetches only `climbs.json` (same origin) and Open-Meteo. No inline `<script>`. The CSP must not change.
- No npm dependencies anywhere. The tool and tests use Node 22 built-ins only.
- Climbs for `turin` only in this release. `climbs.json` stays under 30 KB.
- Verdict thresholds: Pedalable if `max100_pct` ≤ 15 and `uphill_scale` ≤ 2 or null. Tough if ≤ 20 and ≤ 3 or null. Otherwise Push or motor.
- Mud: `care` drops climbs with `max100_pct` > 12 one level. `mud` drops all one level. `off` is greyed out as "Stay off". `snow` is greyed out as "Snow". `go` and `ice` leave the verdict as it is.
- `max100_pct = max(ceil1(DEM steepest 100 m × 1.15), numeric incline on ways ≤ 300 m)`, where `ceil1` rounds up to 0.1.
- Names come only from the OSM route `name` and `ref`. Skip climbs that have neither.
- The script never changes or removes `owner` or `rejected` entries, and never re-adds a rejected climb.
- Deploy: push `main`, then purge the Cloudflare cache for `/`, `index.html`, `app.js`, `locations.js`, `climbs-model.js` and `climbs.json` under `https://olegs.be/rideable-today-mtb/`. **Pushing and purging need the owner's go-ahead.**

## Review Focus

1. **A climb whose `zone` id doesn't exist** (a typo while editing): show the base verdict with no mud adjustment. Never crash. *Test in Task 2.*
2. **`climbs.json` missing, 404, invalid JSON or a stale cache**: the Climbs section is hidden and the weather part works as before. *Test in Task 3.*
3. **Switching to an area with no climbs**: the section is hidden, with no leftover rows from Turin. *Test in Task 3.*
4. **OSM route with gaps or unordered members**: split into connected pieces at gaps over 50 m. Never draw a straight jump across a gap, because that would give a fake gradient. *Test in Task 4.*
5. **The elevation API returns `null` for some points**: skip that climb and report "missing elevation". Never treat a null as 0. *Test in Task 5.*

---

### Task 1: Move locations into `locations.js` with zone ids and anchors

**Files:**
- Create: `locations.js`, `test/locations.test.mjs`
- Modify: `app.js` (remove `LOCATIONS` and `DEFAULT_LOC`), `index.html` (script tags)

**Interfaces:**
- Produces: global `LOCATIONS` and `DEFAULT_LOC`, also exported as `module.exports = {LOCATIONS, DEFAULT_LOC}` when `module` exists. Each zone gets `id: string` and `anchor: {lat, lon}` (Turin only, for now).

- [ ] **Step 1: Write the failing test** `test/locations.test.mjs`. Use `createRequire` to load `../locations.js`, then:
  - `zone ids are unique within each location`
  - `every turin zone has id and anchor` — ids equal, in order, `["north","sassi","rivodora","cordova","ridge","madd","south"]`. Every anchor lat is in 45.0–45.12 and every lon in 7.70–7.85.
  - `DEFAULT_LOC is "turin"`
- [ ] **Step 2:** Run `node --test test/` and expect FAIL (cannot find `locations.js`).
- [ ] **Step 3:** Move the `LOCATIONS` array and `DEFAULT_LOC` from `app.js` into `locations.js`, unchanged except for the ids and anchors on the Turin zones. Estimate the anchors from OSM place names: Rivodora hamlet is at 45.0875, 7.7872 and Cordova at 45.0894, 7.8134. End the file with `if (typeof module !== "undefined") module.exports = {LOCATIONS, DEFAULT_LOC};`. In `index.html`, load `locations.js` before `app.js`. Ids for other areas: kebab-case of the zone name.
- [ ] **Step 4:** Run `node --test test/` and expect PASS. Open the page in a browser and check that Turin still shows 7 zones and switching areas works.
- [ ] **Step 5: Commit** `feat: move locations to locations.js, add zone ids and anchors`

### Task 2: Verdict model `climbs-model.js`

**Files:**
- Create: `climbs-model.js`, `test/climbs-model.test.mjs`
- Modify: `index.html` (load after `locations.js`, before `app.js`)

**Interfaces:**
- Consumes: zone classes from `app.js`'s `simulate()`: `"go"|"ice"|"care"|"mud"|"off"|"snow"`.
- Produces (global, and in `module.exports`):
  - `CLIMB_RULES = {pedalable:{max:15, uphill:2}, tough:{max:20, uphill:3}, softSteep:12}`
  - `VERDICT_LABEL = {pedalable:"Pedalable", tough:"Tough", push:"Push or motor", off:"Stay off", snow:"Snow"}`
  - `baseVerdict(climb) -> "pedalable"|"tough"|"push"`
  - `todayVerdict(climb, zoneClass) -> {verdict, base, reason}`. `verdict` is one of base's values or `"off"|"snow"`. `reason` is `null` or the exact copy `"soft ground on steep parts"`, `"muddy ground"`, `"zone is too wet"` or `"snow on the ground"`.
  - `climbRows(climbs, zoneClassById, zoneNameById) -> Row[]`, where `Row = {id, name, href, zoneName, lengthKm, avgPct, maxPct, verdict, base, reason, unchecked, greyed, note}`. It drops `source:"rejected"` rows and sorts by verdict rank (pedalable 0, tough 1, push 2, off/snow 3), then by `maxPct`. `href` is `https://www.openstreetmap.org/` + `osm[0]`, `unchecked` is `source === "draft"`, and `greyed` is verdict off/snow.

- [ ] **Step 1: Write failing tests**, one assertion each:
  - `baseVerdict({max100_pct:15, uphill_scale:2})` → `"pedalable"`, `{15.1, null}` → `"tough"`, `{20, 3}` → `"tough"`, `{20.1, null}` → `"push"`, `{10, 4}` → `"push"`
  - `todayVerdict({max100_pct:12,...}, "care").verdict` → `"pedalable"` (12 is not over 12); `{13}` with `"care"` → `"tough"` with reason `"soft ground on steep parts"`
  - `"mud"`: pedalable → tough, tough → push, push stays push, reason `"muddy ground"`
  - `"off"` → verdict `"off"` and `"snow"` → verdict `"snow"`, both with `base` kept
  - `"go"` and `"ice"` → verdict equals base and reason is null
  - **Review Focus 1:** `climbRows` with a climb whose `zone:"typo"` is missing from `zoneClassById` → base verdict, `reason: null`, `zoneName: ""`, and no throw
  - `climbRows` drops rejected entries, sorts pedalable before tough before push, and breaks ties by `maxPct` ascending
- [ ] **Step 2:** Run `node --test test/` and expect FAIL.
- [ ] **Step 3:** Implement in `climbs-model.js`. The level drop is an index step along `["pedalable","tough","push"]`, capped at push.
- [ ] **Step 4:** Run `node --test test/` and expect PASS.
- [ ] **Step 5: Commit** `feat: climb verdict and mud adjustment model`

### Task 3: Climbs section on the page

**Files:**
- Modify: `index.html` (section markup, CSS, two notes in "How the index works"), `app.js`
- Test: `test/app-climbs.test.mjs`

**Interfaces:**
- Consumes: `climbRows`, `VERDICT_LABEL` (Task 2); zone `id` (Task 1); `climbs.json` shape from the spec.
- Produces: `loadClimbs() -> Promise<object|null>` in `app.js`, which resolves `null` on any failure. `renderClimbs(rows)` hides `#climbs-section` when `rows.length === 0`.

- [ ] **Step 1: Write failing tests.** Pull `loadClimbs` out with the `new Function` slice pattern already used in this repo, with a stubbed `fetch`:
  - **Review Focus 2:** 404 → `null`; invalid JSON → `null`; a thrown network error → `null`
  - Valid file → `data.areas.turin` is an array
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3: Implement.**
  - Markup goes between "By zone" and "Rain behind the numbers": `<section id="climbs-section" hidden>` with the heading "Climbs without a motor", the subtitle "Steepest 100 m decides it. Wet ground makes steep climbs harder." and `<div id="climbs">`.
  - Each row shows the name as a link (`target="_blank" rel="noopener"`), plus "unchecked" in small muted text when `unchecked`. The pill shows `VERDICT_LABEL[verdict]`, with " today" appended when `verdict !== base`. The detail line reads `zoneName · 2.9 km · avg 9% · steepest 18%`. When `reason` is set, add the line `Normally <VERDICT_LABEL[base]>: <reason>.` and add the `note` when present.
  - Pill colours: pedalable uses go, tough uses care, push uses off. Greyed rows get `opacity:.5` and a neutral pill.
  - `loadClimbs()` is called once at start-up. `render()` calls `renderClimbs(climbRows(climbs?.areas?.[LOC.id] || [], classById, nameById))` with the current zone classes, in both live and example mode.
  - Notes: "Climbs: the verdict is set by the steepest 100 m. Soft or muddy ground drops it a level." and "Gradients come from 25 m elevation data plus a 15% safety margin. They are estimates; climbs marked unchecked have not been verified."
- [ ] **Step 4:** Run tests and expect PASS. In the browser, with a hand-made 3-climb `climbs.json` for Turin:
  - The section shows sorted rows.
  - **Review Focus 3:** switching to Langhe hides the section with no leftover rows, and switching back shows it again.
  - Deleting `climbs.json` hides the section and the weather still renders.
- [ ] **Step 5: Commit** `feat: render climbs section with today's verdict`. Don't commit the hand-made `climbs.json`.

### Task 4: Geometry — routes, uphill sections, steepest 100 m, overlap

**Files:**
- Create: `tools/lib/sections.mjs`, `test/sections.test.mjs`

**Interfaces:**
- Produces:
  - `haversine(a, b) -> metres`, where `a` and `b` are `{lat, lon}`
  - `chainRoute(ways, gapM = 50) -> Piece[]`, where `ways` is `[{id, tags, nodes:[{lat,lon}]}]` in any order and orientation, and `Piece = [{lat, lon, wayId}]`
  - `resample(piece, stepM = 25) -> [{lat, lon, wayId, d}]`
  - `findClimbs(profile, {minGain = 60, dip = 10}) -> [{start, end}]`, where `profile` is `[{d, ele, ...}]` in travel direction
  - `steepest100(profile, start, end) -> pct`, the best 100 m window, as a percentage
  - `overlapRatio(aPts, bPts, tolM = 15) -> 0..1`, the share of the shorter line's points within `tolM` of the other line

- [ ] **Step 1: Write failing tests:**
  - **Review Focus 4:** two ways 400 m apart → `chainRoute` returns 2 pieces. Ways given out of order and one reversed → 1 piece whose nodes run end to end with no jump over 50 m.
  - `findClimbs` on a profile rising 0 → 100 m over 1 km with one 8 m dip → one climb. With a 12 m dip in the middle and 45 m of gain on each side → no climbs (each side is under 60 m). A profile that only descends → no climbs.
  - `steepest100`: a flat 500 m, then 100 m at 20%, then 400 m at 5% → `20` (±0.5).
  - `overlapRatio` of a line with itself → `1`; with a parallel line 100 m away → `0`.
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement. `chainRoute` greedily joins the nearest unused way end, reversing ways where needed, and starts a new piece when the nearest end is more than `gapM` away. `findClimbs` tracks the running low point and closes a climb when the descent from the running high exceeds `dip`.
- [ ] **Step 4:** Run and expect PASS.
- [ ] **Step 5: Commit** `feat: climb geometry helpers`

### Task 5: Fetchers — Overpass with fallback, elevation in batches

**Files:**
- Create: `tools/lib/fetchers.mjs`, `test/fetchers.test.mjs`

**Interfaces:**
- Produces:
  - `overpass(query, {servers = ["https://overpass-api.de/api/interpreter","https://overpass.kumi.systems/api/interpreter"], tries = 4, fetchImpl = fetch}) -> json`. It alternates servers, backs off 5, 10, 20 s, and treats non-JSON or 429/502/504 as retryable. The User-Agent is `rideable-today-draft-climbs`.
  - `elevations(points, {fetchImpl = fetch, sleep}) -> (number|null)[]`. It calls `https://api.opentopodata.org/v1/eudem25m?locations=lat,lon|…` in batches of 100, waiting at least 1.1 s between calls.
  - `ELEVATION_SOURCE = "OpenTopoData eudem25m"`

- [ ] **Step 1: Write failing tests** with stub `fetchImpl` and `sleep`:
  - The first server returns 502 HTML and the second returns JSON → the JSON is returned and the stub was called twice.
  - All attempts fail → it throws with a message naming both servers.
  - **Review Focus 5:** `elevations` passes a `null` from the API through as `null`, never `0`.
  - 250 points → 3 calls and `sleep` called 2 times.
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS.
- [ ] **Step 5: Commit** `feat: overpass and elevation fetchers`

### Task 6: Merge rules

**Files:**
- Create: `tools/lib/merge.mjs`, `test/merge.test.mjs`

**Interfaces:**
- Produces:
  - `GENERATED_FIELDS = ["name","zone","length_m","gain_m","avg_pct","max100_pct","uphill_scale","osm"]`
  - `draftHash(entry) -> string`, the first 12 hex characters of the sha1 of `GENERATED_FIELDS` as JSON
  - `matchKey(entry) -> string`, built from `entry.match = {osm: [...sorted], dir: "fwd"|"rev", top: [lat, lon]}` with `top` rounded to 0.0005°. This adds a `match` field to the spec's entry shape. It's needed for the rule in the spec's matching section.
  - `mergeClimbs(existing, drafted) -> {entries, report: {added, refreshed, removed, keptEdited, keptOwner}}`

- [ ] **Step 1: Write failing tests.** Each rule in spec step 6 gets one test:
  - Owner entry: untouched even when the draft differs.
  - Rejected entry: kept, and its draft is never added.
  - Unedited draft (hash matches): refreshed.
  - Edited draft (hash differs): kept as is and counted in `keptEdited`.
  - New draft: added with `source:"draft"` and a fresh hash.
  - Vanished unedited draft: removed.
  - Vanished owner entry: kept.
  - A `top` shifted by 20 m gives the same `matchKey`.
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS.
- [ ] **Step 5: Commit** `feat: climbs.json merge rules`

### Task 7: CLI and the first Turin draft

**Files:**
- Create: `tools/draft-climbs.mjs`, `climbs.json`
- Modify: `README.md` (a "Climbs" section: how to run the tool and how to edit, including `owner` and `rejected`)

**Interfaces:**
- Consumes: Tasks 1, 4, 5 and 6. `LOCATIONS` is loaded through `createRequire("../locations.js")`.

- [ ] **Step 1:** Wire up `node tools/draft-climbs.mjs <areaId>`:
  1. Bounding box from the area's points ± 0.06°.
  2. Overpass: hiking/mtb/bicycle route relations, with member ways and geometry, plus `highway=path|track` ways with `mtb:scale:uphill` or `incline`.
  3. Per relation: `chainRoute`, then `resample`, then `elevations`. Skip with "missing elevation" if any sample is null.
  4. Run `findClimbs` forward and reversed.
  5. Per climb: length, gain, avg, `max100_pct` per the Global Constraints formula, and `uphill_scale` as the max along it (tags looked up by `wayId`).
  6. Merge climbs with `overlapRatio ≥ 0.7` in the same direction. The name comes from the most specific route (numbered trail, then named loop, then long-distance). Skip unnamed climbs.
  7. Zone: the nearest anchor to the climb's midpoint.
  8. `mergeClimbs` with the existing file, then write pretty JSON with `version: 1`, `generated` (YYYY-MM-DD) and `elevation_source`.
  9. Print the report, plus the skipped climbs with their reasons.
- [ ] **Step 2:** Run `node tools/draft-climbs.mjs turin`. Expect a report with at least 10 climbs added and a file under 30 KB (`wc -c climbs.json`). Expect "Anello di Rivodora" to appear.
- [ ] **Step 3:** Run it again straight away. Expect 0 added, 0 removed, and everything refreshed: this checks the run-to-run stability of `matchKey`.
- [ ] **Step 4:** Run `node --test test/`. Everything should pass.
- [ ] **Step 5:** Open the page locally and check that Turin shows the draft climbs, marked unchecked.
- [ ] **Step 6: Commit** `feat: draft-climbs tool and first Turin draft`

### Task 8: Owner review and deploy (needs the owner)

- [ ] **Step 1:** Hand `climbs.json` to the owner with the estimated zone anchors and the list of skipped climbs. The owner renames, rejects, corrects zones and sets `owner` where checked.
- [ ] **Step 2:** With the owner's go-ahead: push `main`, wait for GitHub Pages, then purge the six URLs listed in Global Constraints. Check that the live page shows the section.
