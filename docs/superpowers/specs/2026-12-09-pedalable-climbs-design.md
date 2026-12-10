# Pedalable climbs: design

Date: 2026-12-09. Status: awaiting owner approval (builder check done).

## Intent

Many popular MTB loops around Turin are now drawn by e-MTB riders on route apps. They include climbs that can't be pedalled without a motor, so a rider following one ends up pushing. Rideable today will add a **Climbs** section to each area. It lists the area's named climbs, says whether each one can be pedalled without a motor, and adjusts that verdict for today's mud.

The rider is browsing an area to plan a loop. They are not checking a specific GPX.

## Goals

- A list of named climbs per area, below the zones, sorted from easiest to hardest.
- Each climb shows its name, its zone, its length, its average gradient, its steepest 100 m, and a verdict.
- The verdict reflects today's ground: a climb that can be pedalled dry can drop a level when its zone is wet.
- Climb data is drafted by a script from OpenStreetMap and elevation data. The owner then edits it by hand, and the hand edits win.
- First release: **Turin Hills only**. The format must allow other areas later without changes to the page.

## Non-goals

- No map, map library or map tiles.
- No GPX upload or route checking.
- No live calls to OpenStreetMap or elevation services from the page. The page reads only a static file from its own origin.
- No climbs for areas other than Turin Hills in this release.

## Anti-goals (failures even if it technically works)

- Calling a climb "Pedalable" when it has a wall that forces riders off. Underestimating the steepest stretch is the worst error. When unsure, rate harder.
- Invented local names. A climb name must come from OSM (route name or number) or from the owner.
- The script overwriting the owner's edits.
- Any new loosening of the olegs.be Content-Security-Policy. Everything must work under the current page-scoped rule (`script-src 'self'`, `connect-src 'self'` plus Open-Meteo and Cloudflare Insights).
- A noticeably heavier page. The climbs file should stay small (target under 30 KB for Turin Hills).

## Constraints

- Static site: GitHub Pages behind Cloudflare at `olegs.be/rideable-today-mtb/`. No server code.
- Page code lives in `app.js`. Inline scripts are blocked by the CSP.
- Cloudflare caches HTML and JS for at least 10 minutes. After deploying, purge the page URL, `index.html`, `app.js` and the new `climbs.json` (zone `olegs.be`, using `cf cache purge --body '{"files":[...]}' --force`).
- Free elevation data is on a roughly 30–90 m grid and smooths short walls. The data must allow for that (see "Steepest stretch" below).
- The public Overpass API is often at capacity. The script must retry with backoff and allow a second Overpass server.

## Approaches considered

- **A. Hand-curated list.** The owner types in every climb. Accurate, but slow to build, and it doesn't grow.
- **B. Fully automatic from OSM.** Fast coverage, but raw names, odd fragments and smoothed gradients get published unchecked.
- **C. Script drafts, owner edits.** Chosen. B's coverage with A's accuracy wherever the owner has checked. The page reads only the edited file.

## Decided design

### Data file: `climbs.json` (committed, served next to `index.html`)

One file for all areas, keyed by location id, as in `app.js`'s `LOCATIONS`:

```json
{
  "version": 1,
  "generated": "2026-12-09",
  "areas": {
    "turin": [
      {
        "id": "sassi-superga-28",
        "name": "Sassi to Superga, trail 28",
        "zone": "sassi",
        "length_m": 2900,
        "gain_m": 260,
        "avg_pct": 9.0,
        "max100_pct": 18.0,
        "uphill_scale": 2,
        "osm": ["relation/123456"],
        "source": "draft",
        "draft_hash": "3f9a…",
        "note": ""
      }
    ]
  }
}
```

- `zone` refers to a zone id. **Zones in `app.js` get stable ids** (for example `north`, `sassi`, `rivodora`, `cordova`, `ridge`, `madd`, `south`). Today they have none.
- `source` is `"draft"` (written by the script), `"owner"` (checked by the owner) or `"rejected"` (junk the owner removed). The page shows draft climbs with a small "unchecked" marker and never shows rejected ones.
- `osm` is a list: one physical climb can belong to several routes (see "Directions and shared climbs").
- `draft_hash` is a hash of the fields the script generated, written by the script. *(Builder's call, recorded here.)*
- `uphill_scale` is the highest OSM `mtb:scale:uphill` value along the climb, or `null`.
- `note` is free text from the owner and is shown on the page if present.

### Draft script: `tools/draft-climbs.mjs`

Run by hand with Node, outside the browser: `node tools/draft-climbs.mjs turin`. No dependencies beyond Node 22.

1. Query Overpass for hiking and MTB route relations inside the area's bounding box, plus `highway=path|track` ways with `mtb:scale:uphill` or `incline`.
2. Build each route's geometry, sample elevation along it every 20–25 m, and find its uphill sections (net gain of at least 60 m, ignoring dips under 10 m).
3. For each uphill section, compute length, gain, average gradient, steepest 100 m, and the highest `mtb:scale:uphill`.
4. Name it from the route's `name` and `ref` (for example "Anello di Rivodora, trail 58"). If neither exists, skip it rather than invent a name.
5. Assign the zone whose weather point and description fit best: the nearest zone anchor point. Zones get an anchor coordinate for this; see below.
6. **Merge, never overwrite.** *(Decided after the builder check.)*
   - Entries with `source: "owner"` or `"rejected"` are never changed or removed, and a rejected climb is never added back. To delete junk, the owner sets `source: "rejected"` rather than deleting the entry.
   - A `"draft"` entry is refreshed only if its current fields still match its `draft_hash`. If the owner edited anything but forgot to set `source: "owner"`, the script leaves it alone and lists it as "edited draft, not refreshed".
   - New climbs are added as drafts. Draft climbs that no longer appear, and are unedited, are removed.
   - Matching between runs uses the OSM relation ids plus direction and the climb's top point (rounded to about 50 m), not the slug, so a small shift in the start point doesn't create a "new" climb.
7. Print a summary: added, refreshed, removed and skipped (with reasons).

Zone anchors: each zone in `app.js` gets an optional `anchor: {lat, lon}` (its middle). The script reads `LOCATIONS` out of `app.js` so the two stay in one place. *(Decided after the builder check.)* The builder estimates the seven Turin anchors from OSM place names and the zone descriptions, and lists them in the pull request for the owner to check. The owner then corrects `zone` on individual climbs while editing. Other areas get anchors when their climbs are added.

### Directions and shared climbs *(decided after the builder check)*

- Every route is scanned in both directions. Only sections that meet the uphill rule in that direction become climbs, so a descent is never listed as a climb, and a loop can give one climb per direction.
- Climbs that share at least 70% of their geometry, in the same direction, are merged into one entry. Its `osm` lists every route, and it is named after the most specific route: a numbered trail first, then a named loop, then a long-distance route like GTC.
- Standalone ways with `mtb:scale:uphill` or `incline` never become climbs on their own. They only add their tags to route climbs that run along them.

### Steepest stretch and grid smoothing

The verdict uses `max100_pct`, the steepest 100 m. The elevation profile is smoothed over 3 samples (75 m), then scaled by a calibrated factor: `max100_pct = max(DEM steepest 100 m × 0.8, numeric incline)`. The `incline` term counts only numeric `incline` tags on ways of 300 m or less along that stretch; "up", "down" and long-way averages are ignored. *(Decided after the builder check, so a tag can only make a climb harder, never easier.)* The owner can always override `max100_pct` and set `source: "owner"`.

### Calibration

The first draft used a 1.15 safety margin, on the guess that coarse elevation smooths walls. On the first Turin run that put 47 of 74 climbs at 25% or steeper, so almost everything read "Push or motor".

The owner's own rides were then used as reference: 61 non-motor rides (trail, XC, gravel) from the GPX traces on sgelob.github.io that cross the Turin Hills. On 158 uphill stretches (31 routes) where the GPS trace and the DEM agree on height gained within ±25%, the GPS steepest 100 m was 0.63× the DEM's at the median (p75 0.68, p90 0.80). Gains agree, so the DEM error is local spikes on steep ground, not a wrong overall height.

The GPS elevation is itself heavily smoothed (no stretch above 17%), so it understates walls. The factor is therefore set at the p90 ratio, 0.8, not the median: on 90% of the stretches the result is at least as hard as the GPS says, in keeping with "when unsure, rate harder". With 0.8 the 74 Turin climbs split 16 Pedalable, 23 Tough and 35 Push or motor on dry ground; some climbs move down a level because of their `mtb:scale:uphill` tag.

The traces have no timestamps, so they show which climbs the owner got up, not whether all of it was pedalled. They are not used to mark climbs as checked. The owner still corrects individual climbs by overriding `max100_pct` and setting `source: "owner"`.

### Base verdict (dry ground)

| Verdict | Rule |
|---|---|
| Pedalable | `max100_pct` ≤ 15 and `uphill_scale` ≤ 2 (or null) |
| Tough | `max100_pct` ≤ 20 and `uphill_scale` ≤ 3 (or null) |
| Push or motor | anything steeper, or `uphill_scale` ≥ 4 |

Thresholds live in one constant in `app.js`, for tuning.

### Today's verdict (mud adjustment)

Uses the climb's zone class right now, from the existing model:

| Zone now | Effect |
|---|---|
| Go, Frozen firm | base verdict |
| Soft in places | climbs with `max100_pct` > 12 drop one level |
| Muddy, skip it | every climb drops one level |
| Stay off | climb shown greyed out, verdict "Stay off" |
| Snow cover | climb shown greyed out, verdict "Snow" |

"Dropping a level" means Pedalable → Tough → Push or motor. When the verdict changed, the row says why, for example "Tough today (normally Pedalable): soft ground".

### Page

A new section between "By zone" and "Rain behind the numbers":

```
Climbs without a motor
Steepest 100 m decides it. Wet ground makes steep climbs harder.

Sassi to Superga, trail 28                      [Tough today]
Superga from Sassi · 2.9 km · avg 9% · steepest 18%
Normally Pedalable: soft ground on steep parts.

Anello di Rivodora, trail 58  unchecked         [Pedalable]
Rivodora valley · 3.4 km · avg 7% · steepest 13%
```

- Sorted by today's verdict (Pedalable first), then by `max100_pct`.
- Pills reuse the existing colour set: Pedalable uses Go, Tough uses Soft in places, Push or motor uses Stay off, and Stay off/Snow use the greyed style.
- If an area has no climbs in the file, the whole section is hidden.
- If `climbs.json` fails to load, the section is hidden and the rest of the page works as now.
- Each name links to the OSM relation (`https://www.openstreetmap.org/relation/<id>`), in a new tab.
- The "How the index works" notes get two lines: how the verdict is set, and that gradients come from coarse elevation data.

### Loading

`app.js` fetches `climbs.json` once, with relative URL `climbs.json`, at start-up, alongside the weather. This is allowed by `connect-src 'self'`. Climbs render once both have arrived. In example-data mode, climbs still render, with the example zones' classes.

## Left to the builder

- The exact uphill-section detection (smoothing, minimum gain), within the rules above.
- Which elevation source the script uses. Prefer the finest free grid available (30 m or better). Record the source in the file's top-level fields.
- The ids of climbs (stable, readable slugs).
- How the script parses `LOCATIONS` from `app.js`. A small, clearly marked export block is fine.
- Tests: the verdict and mud-adjustment rules are pure functions and should have unit tests that run with plain Node.

## Release steps

1. Owner runs the script for Turin Hills, then edits `climbs.json`: fix names, delete junk, set `source: "owner"` on checked climbs, and override gradients where known.
2. Commit and push to `main`, then purge the Cloudflare cache for the four files.
