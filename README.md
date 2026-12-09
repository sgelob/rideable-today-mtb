# Rideable today?

Mud index for mountain bike trails in Piedmont. Turin Hills (Superga, Rivodora, Cordova, Pino, Maddalena, Moncalieri) is the default. A selector at the top switches to other areas: Langhe and Roero, Monferrato, Serra d'Ivrea, lower Val di Susa, Oasi Zegna, Mottarone and Lake Orta, Via Lattea, Limone Piemonte, and Domobianca and Ossola. The chosen area is remembered, and can be linked with `#loc=<id>` (for example `index.html#loc=langhe`).

A single static page (`index.html`). It reads the last 14 days and the next 3 days of weather from [Open-Meteo](https://open-meteo.com/) in the browser and scores each area's trail zones from 0 (dry) to 100 (saturated). Snow deeper than 3 cm marks a zone as snow covered.

The drying speeds, slope aspects and thresholds are first guesses and have not been calibrated against real rides. The areas outside Turin Hills have only two or three broad zones each, set from soil type and exposure.

## Climbs

The "Climbs without a motor" section reads `climbs.json`, next to `index.html`. Each climb gets a verdict for today (Pedalable, Tough, Push or motor) from its steepest 100 m, its `mtb:scale:uphill` and the mud in its zone. Gradients come from coarse elevation data, so treat them as estimates.

### Drafting climbs

`climbs.json` is drafted by a script and then checked by hand. Run it with Node 22 (no `npm install` needed):

```sh
node tools/draft-climbs.mjs turin
```

It asks Overpass for hiking, MTB and bicycle routes around the area, looks up elevation every 25 m from OpenTopoData (EU-DEM 25 m, about 300 calls of the 1000 a day the public API allows, so about 7 minutes), finds the climbs in both directions, and merges them into `climbs.json`. It prints how many climbs were added, refreshed and removed, and which were skipped and why (no route name or ref, missing elevation, and so on). Only Turin Hills has climbs in this release.

### Editing `climbs.json`

Each climb has a `source`:

- `"draft"`: written by the script, shown with an "unchecked" marker. The next run refreshes it, or removes it if the climb is no longer found.
- `"owner"`: checked by you. The script never changes or removes it. After checking a climb, fix what's wrong (`name`, `zone`, `max100_pct`, `uphill_scale`, `note`) and set `"source": "owner"`.
- `"rejected"`: junk. The page hides it and the script never adds it back. To remove a climb, set `"source": "rejected"` instead of deleting the entry, or the next run will add it again.

If you edit a draft but leave `"source": "draft"`, the script notices (the fields no longer match `draft_hash`) and leaves it alone, listing it as "edited draft, not refreshed". Leave `match` as it is: the script uses it to recognise the same climb between runs. `note` is free text shown under the climb.

Any other `source` (a typo such as `"Owner"`) is kept as it is and the script prints a warning naming the entry.

To add a climb by hand, give it `id`, `name`, `zone` (a zone id of the area), `length_m`, `gain_m`, `avg_pct`, `max100_pct`, `uphill_scale` (or `null`), `osm` (a list such as `["relation/123"]`; the first one is linked) and `"source": "owner"`. Leave out `match` and `draft_hash`. A climb with no `max100_pct` is shown as "Push or motor".
