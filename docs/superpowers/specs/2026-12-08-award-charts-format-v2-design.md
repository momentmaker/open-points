# open-points: Award chart format, round 2 — Design

**Date:** 2026-12-08
**Status:** Draft for review
**Parent spec:** `docs/superpowers/specs/2026-12-07-open-points-award-charts-design.md`

## 1. Why

The bulk run charted 36 of 57 programs. The rest fail, or were held back, because the chart format can't say things real charts say. Every gap below was seen in a real chart during the run; each one either blocks a chart (validation stops it) or would make the planner quote a wrong price. The rule from round 1 still holds: a wrong price is worse than `unknown`.

| Gap | Seen in | Today |
|---|---|---|
| A. Prices in a currency, not points | Air New Zealand (Airpoints Dollars) | 1,300 sorts as the cheapest option in `awardOptions` |
| B. Zones that differ by table | Finnair, Copa, Saudia, Asiana, EVA, China Eastern, Velocity, JAL (11 programs) | overlap → validation stops the chart |
| C. Distance rule that differs by table | Turkish (own flights per segment, partners per direction) | one chart-wide `distance_basis` |
| D. Seasons given without a year | AAdvantage, BA, Iberia ("Jan 10 – Mar 14") | the season is dropped, so off-peak dates quote the regular price |
| E. Distances in kilometers | Air China, Air New Zealand | stored as miles unless the model converts |
| F. A table that applies only inside one area | BA (flights within North America under 1,151 miles) | not expressible; the general table quotes them |

## 2. Changes

### A. Price unit
- Chart state gains `unit`: `{ "kind": "points" }`, `{ "kind": "currency", "currency": "<ISO 4217>" }` or `{ "kind": "named", "name": "<unit name>" }`. Airpoints Dollars is a program's own unit, not an ISO currency, so it is `named`. Existing data is migrated to `points` explicitly, except Air New Zealand (`named`, "Airpoints Dollars").
- Quotes carry the unit. `awardOptions` sorts priced quotes by points only among `points` charts; priced quotes in any other unit are listed after them, ordered by program id, with their unit. No conversion.
- Extraction reports `unit_kind`, `unit_currency` and `unit_name`; the converter records the unit. A currency without a valid ISO code, or a named unit without a name, stops the run (`<program>: the price unit is unclear (...); check the pages`), in either of the two runs; the two-run comparison flags a unit that differs.
- Both prompts ask for American English notes and quotes copied exactly as the page writes them.

### B. Table-level zones
- A table may carry its own `zones` (same shape as the chart's). Rows in that table resolve against the table's zones; tables without `zones` use the chart's.
- Validation runs zone-overlap per zone set (chart-level and each table-level set separately), so two partners' different zone maps no longer collide.
- Extraction: one zone list per distinct zone map the chart uses, and each table names which map it uses.

### C. Table-level distance basis
- A table may carry `distance_basis`, overriding the chart's. `awardPrice` reads the table's basis when present.

### D. Recurring seasons
- A season range may be `{ "start": "MM-DD", "end": "MM-DD", "recurring": true }`, meaning every year (an end before the start wraps the new year).
- `pickTables` resolves a travel date against recurring ranges by month and day. The stale-season flag ignores recurring ranges.
- Extraction keeps month-day ranges as recurring instead of dropping them.

### E. Distance unit
- Extraction reports the unit the chart's bands are printed in. The converter converts kilometers to statute miles (1 km = 0.621371 mi): a band edge `min` rounds down and `max` rounds up, so a distance on a printed edge never falls between bands. The PR lists the conversion.

### F. Conditional tables
- A table may carry `within`: a zone slug, region or country list. It applies only when every airport of the itinerary is inside it, and it takes precedence over tables without `within` for the same carriers.
- Covers BA's short North America flights (`within` North America, with its own distance bands). A table for flights from one airport or country to anywhere (Thai's own flights from Bangkok) is not a `within` table, since every airport of a trip must be inside the area.

### G. American English
- The award and hotel extraction prompts ask for notes in American English (the owner's standard for all open-points prose). Source quotes stay verbatim.

## 3. Not in this round
- Tables for flights from one airport or country to anywhere (Thai's own flights from Bangkok): not expressible yet. The converter merges tables with the same carriers, trip, season, basis, zones and area, so such a table may be merged into its general table; validation then flags or stops the chart only when the merged rows overlap or mix zone and distance-only rows, and a merge without either passes. Royal Orchid (#269) therefore stays held and is not rerun this round.
- Dynamic pricing, live availability, stopover maths: unchanged from round 1.
- Unit conversion between programs (Airpoints Dollars to miles): consumers compare units themselves.

## 4. Build and order
One plan, tasks in this order: G and A (smallest, fixes a misleading ranking now) → D → E → C → B → F. Each task: schema, pricing, checks, extraction prompt and converter, spec §11 line, tests, and the affected goldens. After the plan lands, rerun the 11 failed and 2 format-held programs (Turkish, BA) through the usual review; Thai stays held (§3).

## 5. Testing
- Schema and validation fixtures for each new field, valid and invalid.
- Pricing: a currency quote sorts after points quotes; a table-level zone set prices its rows and doesn't collide with another set; a table-level basis overrides the chart's; a recurring season matches dates in two different years and across a year end; km bands convert with outward rounding; a `within` table wins inside its area and is skipped outside it.
- The three existing goldens still pass the gate.
