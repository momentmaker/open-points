# Award Chart Format Round 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Let award charts express price tiers, an "everywhere else" zone and same-country tables, and fix the extraction mistakes the diagnosis found, so Turkish, China Eastern, JAL, Cathay, Velocity and Royal Orchid can be charted without wrong prices.

**Architecture:** Each change is an optional field on the existing `award-chart` state (`tables[].tier`, a catch-all zone form, `within: "same-country"`), read by `awardPrice` in `src/awards.ts` and `src/geo.ts`, checked by `src/chart-checks.ts`, extracted and converted by `pipelines/charts/extract.ts`, aligned by `pipelines/charts/compare.ts`, and documented in the round-1 spec's §3.1 and §11. No migration: existing charts carry none of the new fields.

**Tech Stack:** TypeScript ESM, tsx, node:test, ajv 2020, zod 4 (as before).

**Spec:** `docs/superpowers/specs/2026-12-08-award-charts-format-v3-design.md` (parents: `2026-12-07-open-points-award-charts-design.md`, `2026-12-08-award-charts-format-v2-design.md`). Owner approved the spec on 2026-12-08 ("good"), and chose "range + tiers" for tier quotes.

## Global Constraints

- A wrong price is worse than `unknown`. Every new rule fails toward `unknown`, a stopped run, or a "Check these" line.
- American English in all code comments, docs, PR text and model-written notes; source quotes stay verbatim.
- No new dependencies. Never call the model, the session or live pages in tests.
- `npm test && npm run typecheck && npm run validate` pass after every task; the three goldens in `pipelines/charts/golden/` keep validating.
- Each task adds a §11 line to the round-1 spec and updates its §3.1 field table (and §5.2 / §6.1 where it changes zone membership or pricing steps).
- Data files are written with `formatJson` (src/canonical.ts).

## Review Focus

1. A tiered chart where one tier has season tables and the other doesn't: a date-less quote ranges across both, and each `tiers` entry carries its own range. (Task 1)
2. A `within` zone slug that names the catch-all zone resolves with the same rule as rows (named zones first): an airport in a named zone is not "within" the catch-all. (Task 2)
3. Two-run union where run 1 marks a zone `rest` and run 2 lists countries for the same zone: the union never adds members to a catch-all, and alignment pairs catch-all with catch-all. (Task 2)
4. A same-country trip with a connection in a third country (ORD→MEX→LAX) is not same-country. (Task 3)
5. `awardOptions` ranks a tiered quote whose cheapest tier doesn't offer the cabin (`"none"`) by its cheapest *offered* tier. (Task 1)

---

### Task 1: Price tiers (spec A)

**Files:** `schema/v0/award-chart.state.schema.json` (table `tier`), `src/awards.ts` (types, `awardPrice`, `awardOptions`), `src/chart-checks.ts` (`checkTables` keys), `pipelines/charts/extract.ts` (extraction schema, AWARD_SYSTEM_PROMPT, `tableKey`, `tableLabel`, conversion), `pipelines/charts/compare.ts` (`tableCells` key, union/alignment by tier), `pipelines/charts/report.ts` (table heading shows the tier), `src/test-fixtures.ts`, `pipelines/charts/fixtures.ts`, round-1 spec §3.1/§6.1/§11, tests beside each.

**Interfaces — produces:** `type PriceTier = { name: string; rank: number }`; `Table.tier?: PriceTier`; the priced `AwardQuote` gains `tiers: { name: string; rank: number; points: number | { min: number; max: number } }[] | null`.

Requirements:
- Schema: `tier` optional on a table; `name` non-empty string; `rank` integer ≥ 1; no other keys.
- chart-checks: group tables by the existing key (`carriers, trip, season, basis, area`). Within a group: tables must either all carry `tier` or none ("tables[a] and tables[b] match the same trips; give both a tier or neither"); two tables with the same rank are reported ("… both have tier rank N"); the "merge them" message fires only for two untiered tables. The zone-map comparison stays across the whole group (tiers of one route share one zone map). The zone/distance clash check (`checkTableClashes`) compares tables of the same tier rank only (untiered counts as its own rank).
- awardPrice: rename `matchingTables`'s local `tier` helper to `group` (it means precedence group, not price tier). After `pickTables`, partition the tables by `tier?.rank`. Price each partition with today's logic (seasons give a range; `"none"` tables are skipped). If any partition returns `unknown`, return that `unknown`. Partitions where every table is `"none"` are left out; if all are left out → `not-bookable` (`cabin`). `points` = min of all kept partitions' lows … max of their highs; `tiers` = kept partitions in rank order with their own `points`; `tiers: null` when no picked table carries `tier`. `season`, `zones`, `trip`, `halved` keep today's rules across all chosen units.
- awardOptions: unchanged rule (rank priced quotes by their lowest points); add the test that a tiered quote ranks by its lowest offered tier.
- Extraction: tables gain `tier_name: string | null` and `tier_rank: number | null`; prompt: "If a chart prints parallel price columns for the same routes, such as Saver and Standard, Promotion and Award, or base and PLUS miles, write one table per column with tier_name as the page names it and tier_rank 1 for the cheapest." Conversion sets `tier` when both are present, drops a half-filled tier with a report line, and includes `tier` in `tableKey` and `tableLabel` (label: "… (Saver)").
- compare.ts: `tableCells` includes the tier name in the table key; zone alignment and union treat tier tables like any other table (they share their zone set).
- Tests: schema accepts a tier and rejects rank 0; checks reject a tiered and an untiered table for the same trips and two tables with the same rank, and accept Turkish-style promotion/standard tables with paired rows; awardPrice returns `points {4500, 8500}` and `tiers` in rank order; a single untiered chart gives `tiers: null`; one tier `unknown` makes the quote `unknown`; a tier whose cabin is `"none"` is left out of the range; Review Focus 1 and 5; conversion builds `tier` and the label.

### Task 2: Catch-all zone (spec B)

**Files:** schema (zone `oneOf`: today's lists, or `{ rest: true, except: [ISO country] }`), `src/geo.ts` (`Zone` type, `inZone`, `zonesOf`), `src/awards.ts` (zone resolution in `priceTable` and `areaTest`), `src/chart-checks.ts` (overlap, member checks, `hasNoMembers`), `pipelines/charts/extract.ts` (zone schema, prompt, `buildZoneSet`, `carveOutOwnZones`, `tidyAirportsInclude`), `pipelines/charts/check.ts` (`checkZones` adds removed countries to the set's catch-all `except`), `pipelines/charts/compare.ts` (`matchZones`, `unionZones`), `pipelines/charts/run.ts` (empty-zone guard and notice), `pipelines/charts/report.ts` (zone list shows "everywhere else, except …"), round-1 spec §3.1/§5.2/§11, tests.

**Interfaces — produces:** `type Zone = ListedZone | RestZone` with `RestZone = { rest: true; except: string[] }` (exported from `src/geo.ts`); `zonesOf(airport, zones): string[]` returns the named zones holding the airport, or `[restSlug]` when none does and its country is not in `except`, or `[]`.

Requirements:
- Resolution: everything that resolves an airport to a zone goes through `zonesOf`; `inZone` on a `RestZone` throws (it can't answer without the set) so no caller uses it by mistake. `areaTest` for a zone-slug `within` uses `zonesOf(...).includes(slug)`.
- chart-checks: at most one `RestZone` per zone set; the one-zone-per-airport overlap check skips it; `hasNoMembers` is false for a `RestZone` (it has implicit members) and the "zone has no members" checks skip it; a `RestZone` with a non-ISO `except` code is reported.
- Extraction: zones gain `rest: boolean`; prompt: "If a chart defines a zone as all other countries, any route not involving the listed countries, or other destinations, give that zone rest true and no members." A zone with `rest: true` and members is converted to a catch-all with a report line (members dropped).
- Guards (spec B): `checkZones` appends each removed country to the catch-all's `except` in the same zone set (create no catch-all if the set has none). After conversion, a zone set with a catch-all and any named zone with no members loses its catch-all and the rows naming it, with the Check these line "Zone <slug> has no members, so the catch-all zone <rest> was dropped; trips there are unknown".
- compare.ts: `matchZones` pairs a run-2 catch-all only with a run-1 catch-all (score 1), never by Jaccard; `unionZones` never adds members to a catch-all and unions `except` lists.
- Tests: an airport in a named zone never resolves to the catch-all; an airport in an `except` country resolves to no zone (`unknown`, `no-zone`); Cathay-style Type 2 {BD, IN, ID, JP, NP, LK} / Type 1 rest prices NRT→HKG at Type 2 and HKG→SIN at Type 1; checks reject two catch-alls and a catch-all with members; a removed country lands in `except`; the empty-zone guard drops the catch-all; Review Focus 2 and 3.

### Task 3: Same-country tables (spec C)

**Files:** schema (`within` accepts the literal `"same-country"`; a zone slug `"same-country"` is rejected), `src/awards.ts` (`withinHolds`, `partlyInside`, `areaName`), `src/chart-checks.ts` (`areaKey`, within checks), `pipelines/charts/extract.ts` (within form, prompt, `tableArea`, `extractedAreaLabel`), `pipelines/charts/compare.ts` (`areaLabel`), round-1 spec §3.1/§6.1/§11, tests.

**Interfaces — produces:** `Table.within?: string | Area` where the string `"same-country"` is reserved; `SAME_COUNTRY = "same-country"` exported from `src/awards.ts`.

Requirements:
- `withinHolds`: for `"same-country"`, true when every stop (origin, vias, destination) has the same `country`. `partlyInside` (per-segment charts): true when at least one leg has both airports in one country and the whole trip is not same-country, which makes the quote `unknown` with today's "price it leg by leg" detail.
- Precedence: unchanged — a same-country table is a `within` table.
- chart-checks: `"same-country"` skips the zone-slug checks; the clash check treats it as its own area; a zone named `same-country` is reported.
- Extraction: within gains the form `{ "same_country": true }` in the model's schema (so a zone can't be mistaken for it); prompt: "If a table applies to flights within one country, whichever country that is (for example partner domestic flights), set within to same_country." Conversion writes `"same-country"` and adds the Check these line "Table <label> applies within one country; trips to territories with their own country code (for example US–Puerto Rico) take the general table; confirm against the source".
- Tests: Turkish-style partner same-country table prices ORD→LAX and never ORD→YYZ (the general table does); China Eastern-style table with its own zones prices group II ↔ group II only inside one country; a per-segment trip with one domestic leg and one international leg is `unknown`; Review Focus 4; checks reject a zone named `same-country`.

### Task 4: Prompt fixes (spec D)

**Files:** `pipelines/charts/extract.ts` (AWARD_SYSTEM_PROMPT), `pipelines/charts/extract.test.ts`, round-1 spec §11.

Requirements — add these sentences to AWARD_SYSTEM_PROMPT and pin each with an includes-assertion:
- "Zones within one map must not overlap. If two printed routes share an airport, make a smaller zone for that airport and repeat the row for each zone."
- "Skip round-the-world and multi-carrier itinerary charts; mention them in notes."
- "A seasonal table carries every cabin the chart prices in that season; copy cabins printed once for all seasons into each season's table."
- "If a price depends on the flight number, leave it null."
- "Keep charts with different zone maps (for example short-haul and long-haul) as separate tables."

### Task 5: Goldens, gate and reruns (operational; controller)

- Run `npm run eval:charts` once; the three goldens must still match apart from the known ANA zone-7 metro airports.
- Rerun, through the usual review (subagent review against sources, owner's merge approval): Turkish, China Eastern, JAL, Cathay, Velocity; Royal Orchid after closing #269 with the owner's approval; Copa and Saudia (tiers); EVA, Air China and TAP (prices recovered by #289). JAL's Bangkok rows are checked by hand for the JL031/JL034 price.
