# Award Chart Format Round 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Let award charts express what real charts say and today's format can't — a price unit, recurring seasons, kilometer bands, and per-table distance rules, zones and areas — so the remaining programs can be charted without wrong prices.

**Architecture:** Every change is an optional (or defaulted) field on the existing `award-chart` state, read by `awardPrice` in `src/awards.ts`, checked by `src/chart-checks.ts`, extracted by `pipelines/charts/extract.ts`, and documented in the spec's §3.1 and §11. Existing charts keep working unchanged except for one migration (the unit field).

**Tech Stack:** TypeScript ESM, tsx, node:test, ajv 2020, zod 4 (as before).

**Spec:** `docs/superpowers/specs/2026-12-08-award-charts-format-v2-design.md` (parent: `docs/superpowers/specs/2026-12-07-open-points-award-charts-design.md`). Owner approved the spec on 2026-12-08 ("good"), with the American English requirement added.

## Global Constraints

- A wrong price is worse than `unknown`. Every new rule fails toward `unknown`, a range, or a "Check these" line.
- American English in all code comments, docs, PR text and model-written notes; source quotes stay verbatim.
- No new dependencies. Never call the model, the session or live pages in tests.
- `npm test && npm run typecheck && npm run validate` pass after every task; the three goldens in `pipelines/charts/golden/` keep validating (update their `expected` only where a task adds a field).
- Each task adds a §11 line to the parent spec and updates the §3.1 field table for any new field.
- Data files are written with `formatJson` (src/canonical.ts).

**Refinement adopted here:** the unit is `{ "kind": "points" }`, `{ "kind": "currency", "currency": "<ISO 4217>" }` or `{ "kind": "named", "name": "<unit name>" }`. Air New Zealand's Airpoints Dollars is a program unit, not an ISO currency, so `named` is needed. Task 1 updates the round-2 spec §2.A to match.

## Review Focus

1. A travel date on a recurring season that wraps the year end (Dec 15–Jan 5) matches on both sides of New Year. (Task 2)
2. A kilometer band edge lands exactly on a printed edge after conversion: no airport distance falls between two bands. (Task 3)
3. Two table-level zone maps that list the same airport don't trip the overlap check, but one map listing an airport in two of its own zones still does. (Task 5)
4. A `within` table never prices a trip with any airport outside its area; the general table does. (Task 6)
5. `awardOptions` never ranks a currency or named-unit quote among points quotes. (Task 1)

---

### Task 1: American English prompts and the price unit (spec G and A)

**Files:** `pipelines/charts/extract.ts` (both prompts, schema, conversion), `schema/v0/award-chart.state.schema.json`, `src/awards.ts`, `src/test-fixtures.ts`, `pipelines/charts/fixtures.ts`, `pipelines/charts/report.ts`, the three golden `expected` states, every `data/global/award-charts/*.json` (migration), both specs, tests beside each.

**Interfaces — produces:** `type PriceUnit = { kind: "points" } | { kind: "currency"; currency: string } | { kind: "named"; name: string }` exported from `src/awards.ts`; `AwardChartState.unit: PriceUnit`; priced and dynamic `AwardQuote`s carry `unit`.

Requirements:
- G: add to AWARD_SYSTEM_PROMPT and HOTEL_SYSTEM_PROMPT: "Write every note in American English; copy quotes exactly as the page writes them." Pin with includes-assertions.
- Schema: `unit` required on the award-chart state; `currency` matches `^[A-Z]{3}$`; `name` non-empty.
- Migration: a one-off script (scripts/ or a scratch tsx, not committed if one-off) sets `unit: { kind: "points" }` on every existing award chart's `initial.state` (and in any event that replaces whole state — none exist today; assert that). Air New Zealand Airpoints: set `{ kind: "named", name: "Airpoints Dollars" }` only if its chart's own sources say so — check `data/global/award-charts/air-new-zealand-airpoints.json` sources' quotes/notes; if the saved evidence doesn't state the unit, still set named "Airpoints Dollars" and add a "Check these"-style note in the commit message citing the program's official site name (Airpoints Dollars is the program's published unit).
- Extraction: `unit_kind` (points | currency | named), `unit_currency`, `unit_name` fields; the prompt says "the unit the prices are quoted in: points or miles are 'points'; a cash currency is 'currency' with its ISO code; a program's own currency (e.g. Airpoints Dollars) is 'named'". Conversion builds `unit`.
- awardPrice: quotes carry `unit`. awardOptions: priced quotes with `unit.kind === "points"` sort by points first, then priced quotes with other units (sorted by program id, no cross-unit comparison), then dynamic, then unknown.
- Report: "Unit: <kind/name>" next to pricing.
- Tests: schema accepts the three forms and rejects a lowercase currency; awardOptions puts a 1,300 named-unit quote after a 75,000 points quote; conversion builds each unit; prompts contain the G sentence.

### Task 2: Recurring seasons (spec D)

**Files:** schema (`dateRange`), `src/awards.ts` (`pickTables`), `src/chart-checks.ts` (season range check), `pipelines/charts/extract.ts` (season schema, prompt, conversion, `coalesceRanges`/stale logic), `pipelines/charts/run.ts` (stale-season notice), spec, tests.

**Interfaces — produces:** a season range is `{ start: "YYYY-MM-DD", end: "YYYY-MM-DD" }` or `{ start: "MM-DD", end: "MM-DD", recurring: true }`; `inSeason(range, date): boolean` exported from `src/awards.ts`.

Requirements:
- Schema: the recurring form requires `recurring: true` and `MM-DD` strings (validate month 01–12, day 01–31).
- `inSeason`: full ranges compare as today; recurring ranges compare the date's `MM-DD`; `end < start` wraps the year (Dec 15–Jan 5 matches 12-20 and 01-03, not 06-01).
- chart-checks: a full range with start > end is still an error; recurring ranges are exempt from that check; reject an impossible MM-DD (02-30).
- Extraction: seasons gain `recurring: boolean`; prompt: "If a page gives season dates without a year, give them as MM-DD with recurring true." Conversion keeps valid recurring ranges (drop and report invalid ones, as today for full dates); `coalesceRanges` merges only within the same form.
- Stale-season notice ignores seasons that have any recurring range.
- Tests: wrap-around match on both sides of New Year; a recurring range matches in 2027 and 2031; chart-checks rejects 02-30; conversion keeps "01-10"–"03-14" recurring; stale notice not raised for a recurring season.

### Task 3: Kilometer bands (spec E)

**Files:** `pipelines/charts/extract.ts` (schema, prompt, conversion), `pipelines/charts/report.ts` or run.ts notices, spec, tests.

Requirements:
- Extraction: `distance_unit: "mi" | "km"`; prompt: "distance_unit is the unit the chart prints its distance bands in."
- Conversion: for km, convert each band to statute miles (× 0.621371) with `min` rounded down and `max` rounded up, then make consecutive bands of the same pair contiguous (a band's `min` equals the previous band's converted `max`) so no distance falls between bands. Add a "Check these" line: "Distance bands converted from kilometers to miles".
- Tests: bands 0–800 / 800–1,600 km convert to contiguous mile bands (0–498, 498–995 or as computed with the stated rounding); no integer distance in 0..2000 mi is unmatched across the converted bands of one pair; mi charts are unchanged.

### Task 4: Table-level distance basis (spec C)

**Files:** schema (`table.distance_basis` optional), `src/awards.ts` (priceTable/awardPrice uses the table's basis), `pipelines/charts/extract.ts` (table field, prompt, conversion), spec, tests.

Requirements:
- A table may set `distance_basis` ("trip" | "segment"); absent means the chart's.
- awardPrice: when tables of one quote use different bases, each table prices with its own basis (the existing "only one-way units combine" rule still applies).
- Prompt: "If one table prices per flight and another per trip (e.g. own flights per segment, partner awards per direction), set distance_basis on each table."
- Tests: a chart with a segment own table and a trip partner table prices SFO→ICN→HND per leg for own flights and per trip for partners.

### Task 5: Table-level zones (spec B)

**Files:** schema (`table.zones` optional, same shape as chart zones), `src/awards.ts` (zone resolution per table), `src/chart-checks.ts` (zone-key checks and overlap per zone set; clash check unchanged), `pipelines/charts/extract.ts` (zone maps: chart zones plus named maps; tables name their map), `pipelines/charts/compare.ts`/`run.ts` (union and alignment per zone set; carve-outs per set; empty-zone notice per set), spec, tests.

Requirements:
- A table with `zones` resolves its rows only against its own zones; tables without use the chart's.
- Validation: row zone names must exist in the table's zone set; overlap is checked within each set separately; carve-outs run within each set.
- Extraction: `zone_maps: [{ name, zones: [...] }]` beside the chart `zones`; each table has `zone_map: string | null` (null = chart zones). Conversion moves a named map's zones onto every table that names it; unknown map names drop the table with a report line.
- Two-run union and alignment apply per set (chart set with chart set; table set with the same-named table set in run 2).
- Tests: two partner tables with different zone maps that both list LHR validate and each prices LHR from its own map; one map listing LHR in two of its zones fails; a table naming an unknown map is dropped and reported.

### Task 6: Conditional tables (spec F)

**Files:** schema (`table.within` optional: `{ countries, regions, airports }` lists or a zone slug of the table's zone set), `src/awards.ts` (pickTables precedence), `src/chart-checks.ts`, `pipelines/charts/extract.ts`, spec, tests.

Requirements:
- `within` restricts a table to itineraries whose every airport (origin, via, destination) is inside the area. Matching `within` tables take precedence over tables without `within` for the same carriers; outside the area they are skipped.
- The zone/distance clash check treats a `within` table as clashing only with tables of the same `within` area.
- Prompt: "If a table applies only inside one area (e.g. flights within North America under a distance limit), set within to that area. A table for flights from one airport or country to anywhere is not a within table; leave within null."
- Tests: BA-style — a `within` North America distance table prices JFK→ORD, the general table prices JFK→LHR; a trip with one airport outside the area never uses the `within` table; precedence holds when both match.

### Task 7: Goldens, gate and reruns (operational; controller)

- Run `npm run eval:charts` once; the three goldens must still match apart from the known ANA zone-7 metro airports.
- Rerun, through the usual review: the 11 programs that failed on zone structure (asiana-club, china-eastern-eastern-miles, china-southern-sky-pearl-club, copa-connectmiles, eva-air-infinity-mileage-lands, finnair-plus, hainan-fortune-wings-club, jal-mileage-bank, cathay-asia-miles, saudia-alfursan, velocity-frequent-flyer), the held BA (#264) and Turkish (#263) after closing their PRs with owner approval, and Air China and TAP (km bands). Royal Orchid (#269) stays held: its from-Bangkok table is not expressible this round (round-2 spec §3). Merges need the owner's approval.
