# open-points: Award charts — Design

**Date:** 2026-12-07
**Status:** Draft for review
**Parent spec:** `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§4 data model, §4.6 sources)
**Sibling spec:** `docs/superpowers/specs/2026-12-06-open-points-application-rules-design.md`

## 1. Purpose

A points planner (the first consumer is iexj.com) sequences card applications, then transfers, then an award booking. The last step needs prices: how many points a seat or a hotel night costs in each program. open-points knows which bank currencies reach which programs and which carriers each program can book, but not what anything costs.

This part adds:
- **award charts as data:** two new timeline kinds, one for airline programs and one for hotel programs, dated and sourced like every other record;
- **an airports table** so charts can be applied to airport codes;
- **reference pricing functions** in the library that quote a seat or a night from the charts as of a date.

### Success means

Given an origin, a destination, a cabin and the operating carrier, a consumer can ask every program that can book that carrier what the seat costs, and get back for each one a price (or a range), the surcharge level, whether the price is verified, and its source; or a plain statement that the program prices dynamically, can't book it, or is unknown. Combined with the existing transfer routes, the planner can say "this seat is 75k Aeroplan (from Amex, Chase, Capital One, Bilt) with low surcharges, or 88k LifeMiles (unofficial)".

### Not in this part

- Live award availability and dynamic prices. These come from seats.aero and belong in iexj.
- Whole-itinerary pricing: stopover charges, mixed-cabin math, exact taxes. Rules for these are recorded as notes, not computed.
- Which hotel is in which category. `hotelPrice` takes the category as input.
- Per-hotel peak calendars (Hyatt).
- Chart history before today. Past devaluations are a later backfill project (the "sweet-spot graveyard").

## 2. Decisions

| Decision | Choice |
|---|---|
| Programs | All 48 airline programs and all 9 hotel programs in the dataset (57). Each gets a chart record, even if it only says `dynamic` or `unknown` |
| Structure | Two new timeline kinds, `award-chart` and `hotel-chart`, one file per program at `global/award-charts/<program-slug>.json` and `global/hotel-charts/<program-slug>.json` |
| Geography | A generated airports table from OurAirports (public domain) at `global/geo/airports.json`; zones are defined by country, ISO 3166-2 region and airport |
| Sources | Official charts where published; blog and forum sources otherwise, marked unverified (as with Chase 5/24) |
| History | Current charts now; changes recorded going forward by the watcher. No backfill in this part |
| Pricing depth | One-way saver price per cabin, with seasons, own vs partner tables, round-trip-only programs, and surcharge flags. Stopovers, open jaws and mixed cabins are notes |
| Library | `awardPrice`, `awardOptions` and `hotelPrice` in `src/awards.ts` |
| Filling | A `charts` pipeline (session by default), with price and zone checks against the source text and a three-chart accuracy gate before the bulk run |

## 3. The award-chart record

A normal timeline (`initial` plus `events`, parent spec §4.2). The id's slug equals the program's slug: `global/award-charts/aeroplan` charts `global/programs/aeroplan`.

### 3.1 State

```jsonc
{
  "program": "global/programs/aeroplan",
  "pricing": "chart",
  "unit": { "kind": "points" },
  "one_way": "allowed",
  "zones": {
    "north-america": { "countries": ["US", "CA", "MX"], "regions": [], "regions_exclude": ["US-HI"], "airports_include": [], "airports_exclude": [] },
    "hawaii":        { "countries": [], "regions": ["US-HI"], "regions_exclude": [], "airports_include": [], "airports_exclude": [] },
    "asia-1":        { "countries": ["JP", "KR"], "regions": [], "regions_exclude": [], "airports_include": [], "airports_exclude": [] }
  },
  "tables": [
    {
      "carriers": "partners",
      "trip": "one-way",
      "season": null,
      "rows": [
        { "from": "north-america", "to": "asia-1", "symmetric": true, "distance": { "min": 0, "max": 6000 },
          "prices": { "economy": 35000, "premium": null, "business": 75000, "first": 100000 } }
      ]
    }
  ],
  "distance_basis": "trip",
  "seasons": null,
  "surcharges": { "default": "low", "by_carrier": { "global/carriers/lh": { "level": "high", "typical_usd": 450 } } },
  "dynamic": null,
  "dynamic_carriers": [],
  "notes": { "stopovers": "One stopover for 5,000 points on one-way awards", "open_jaw": null, "mixed_cabin": null }
}
```

| Field | Meaning |
|---|---|
| `program` | The program id. Must be an airline program |
| `pricing` | `chart`, `dynamic` or `unknown`. With `dynamic` or `unknown`, `zones`, `tables`, `seasons` and `distance_basis` are `null` |
| `unit` | Required in every pricing mode (airline charts only): the unit the prices are quoted in. `{ "kind": "points" }`, `{ "kind": "currency", "currency": "NZD" }` (ISO 4217, three capital letters) or `{ "kind": "named", "name": "Airpoints Dollars" }` (a program's own unit, non-empty name). Priced and dynamic quotes carry it |
| `one_way` | `allowed`, `half-round-trip` (a one-way costs half the round-trip price), `not-allowed`, or `null` |
| `zones` | Zone slug → membership (§5.2), or a catch-all zone `{ "rest": true, "except": [ISO countries] }`: every airport no other zone of the set holds, minus airports in the `except` countries (Cathay's "any route not involving Type 2 countries", Velocity's "Other Destinations"). At most one catch-all per zone set; it lists no members. `null` for charts priced on distance alone |
| `tables` | A list of price tables, each for one carrier set, one trip unit, one season and one price tier |
| `tables[].carriers` | `own` (the program's operator), `partners` (everything else it can book), `all`, or `{ "carriers": [ids] }` |
| `tables[].trip` | The unit the table's prices are quoted in: `one-way` or `round-trip` |
| `tables[].season` | `null`, or a key of `seasons` |
| `tables[].distance_basis` | Optional: `trip` or `segment`, overriding the chart's `distance_basis` for this table (Turkish prices its own flights per segment and partner awards per direction). Absent means the chart's |
| `tables[].zones` | Optional: the table's own zone set, shaped like `zones` (Finnair, Copa and Saudia use a different zone map per partner). The table's rows name its zones and resolve only against them; absent means the chart's `zones`. Zone sets are independent: two tables' maps may list the same airport |
| `tables[].within` | Optional: the only area the table applies in, a zone slug of the table's zone set (its own `zones`, else the chart's) or `{ "countries": [...], "regions": [...], "airports": [...] }` with at least one code (British Airways' flights within North America under 1,151 miles), or `"same-country"`: the area is whichever one ISO 3166-1 country the trip is in (Turkish's partner same-country awards, China Eastern's "within one country" partner chart). A zone may not be named `same-country`. A table for flights from one airport or country to anywhere is not a `within` table. The table prices a trip only when every airport of it (origin, connections, destination) is inside the area, and then takes precedence over the tables without `within` for the same carriers. Absent means everywhere |
| `tables[].tier` | Optional: `{ "name": "<as printed>", "rank": <integer ≥ 1> }`, one price tier of a chart that prints parallel price columns for the same routes (Turkish's Promotion and Award Ticket, Copa's Saver and Standard). `rank` 1 is the cheapest. Tables that match the same trips (same carriers, trip, season, distance basis and area) either all carry `tier`, with distinct ranks, sharing one zone map, or none do. Absent means the chart has one price per route |
| `tables[].connections_change_price` | Optional, only `true`: the program prices a trip with connections differently from what this table implies, because its awards must be nonstop (China Eastern's own flights, "客票全程需为直达航班", the whole ticket must be nonstop flights) or a connection counts as a break (Velocity's domestic connection before a long-haul flight). A quote with any connection (`via`) that would use the table is `unknown` (`no-row`); trips without connections price as usual. Absent means connections price as today |
| `rows[].from`, `rows[].to` | Zone slugs of the table's zone set (its own `zones`, else the chart's), or `null` on distance-only charts. A row with both `null` and a distance band matches any origin and destination and is priced by distance alone; this is also allowed in a zoned chart, in a table whose rows are all distance-only (a table may not mix the two kinds of row). Exactly one `null` is an error |
| `rows[].symmetric` | Required; the pipeline writes `true` unless the chart says otherwise: the row also prices `to` → `from` |
| `rows[].distance` | `null`, or a band `{ min, max }` in statute miles, inclusive of `min`, exclusive of `max`; `max` may be `null` for "and over" |
| `rows[].prices` | Per cabin (`economy`, `premium`, `business`, `first`): points, `null` (unknown) or `"none"` (not bookable in that cabin) |
| `distance_basis` | `trip` (bands apply to the flown distance of the whole trip) or `segment` (each flight is priced on its own and the prices are added, as with Avios) |
| `seasons` | `null`, or season key → list of date ranges: `{ start, end }` with full `YYYY-MM-DD` dates, or `{ start, end, recurring: true }` with `MM-DD` dates that repeat every year (an `end` before the `start` wraps the year end) |
| `surcharges` | `default` level (`none`, `low`, `high` or `null`) and per-carrier overrides with an optional `typical_usd` |
| `dynamic` | For `pricing: "dynamic"`: `{ floor, cap }`, each `null` or a per-cabin price object. Otherwise `null` |
| `dynamic_carriers` | Required in every pricing mode; carrier ids a `chart` program prices dynamically rather than from its tables (Aeroplan's own flights and Select Partners). `[]` when there are none, and for `dynamic` and `unknown` charts |
| `notes` | Short text for rules that aren't computed: `stopovers`, `open_jaw`, `mixed_cabin`. Each may be `null` |

Rows within one table must not overlap: for a given zone pair (in either direction for symmetric rows), distance bands may not intersect.

### 3.2 Events

Events follow parent spec §4.2. The pipeline writes whole-subtree replacements (`/tables`, `/zones`, `/surcharges`) rather than single-cell patches, so each event is one chart version; the PR shows which cells changed.

## 4. The hotel-chart record

Same timeline shape, at `global/hotel-charts/<program-slug>.json`.

```jsonc
{
  "program": "global/programs/world-of-hyatt",
  "pricing": "chart",
  "categories": {
    "1": { "off-peak": 3500, "standard": 5000, "peak": 6500 },
    "2": { "off-peak": 6500, "standard": 8000, "peak": 9500 }
  },
  "dynamic": null,
  "notes": { "free_night": "Every 5th night free on award stays", "other": null }
}
```

| Field | Meaning |
|---|---|
| `program` | Must be a hotel program |
| `pricing` | `chart`, `dynamic` or `unknown` |
| `categories` | Category key → season key → points (or `null`). `null` unless `pricing` is `chart` |
| `dynamic` | For `dynamic`: `{ floor, cap }`, each a number or `null` |
| `notes` | `free_night` and `other`, each text or `null` |

## 5. Airports and zones

### 5.1 The airports table

`data/global/geo/airports.json`, kind `airports`, a generated non-timeline file like the taxonomy. `npm run airports` builds it from OurAirports' `airports.csv` (public domain), keeping airports that have an IATA code, scheduled service, and type `large_airport` or `medium_airport`.

```jsonc
{
  "source": { "url": "https://davidmegginson.github.io/ourairports-data/airports.csv", "fetched": "2026-12-07" },
  "airports": [
    { "iata": "HND", "name": "Tokyo Haneda International Airport", "country": "JP", "region": "JP-13", "lat": 35.5523, "lon": 139.78 }
  ]
}
```

Sorted by `iata`; codes unique. Refreshed by hand and shipped as a normal data PR; the watcher doesn't track it.

### 5.2 Zone membership

A zone is `{ countries, regions, regions_exclude, airports_include, airports_exclude }`. Countries are ISO 3166-1 alpha-2, regions ISO 3166-2, airports IATA codes. An airport is in a zone when:

1. its code is in `airports_include` → in; in `airports_exclude` → out;
2. otherwise, its region is in `regions` → in; in `regions_exclude` → out;
3. otherwise, its country is in `countries` → in.

A catch-all zone `{ rest, except }` holds an airport only when no named zone of its set does and the airport's country is not in `except`; an airport in an `except` country is in no zone. `zonesOf` resolves every airport this way, named zones first, and `inZone` refuses a catch-all, since it can't answer without the zone set.

Validation resolves every airport in the table against every chart: an airport may be in at most one named zone per chart (the catch-all never counts as an overlap). Airports in no zone are allowed; pricing them returns `unknown` with reason `no-zone`.

### 5.3 Distance

Great-circle distance between airports in statute miles (haversine, Earth radius 3,958.8 mi), rounded to the nearest mile. With `via`, the trip distance is the sum of its legs. If the distance is within 1% of a band edge, the quote carries `near_band_edge: true`.

## 6. The pricing functions

In `src/awards.ts`. Each reads charts as of `asOf` (default today) with the same timeline replay used everywhere else.

### 6.1 awardPrice

```ts
awardPrice(dataset, {
  program: string,          // a program id
  from: string, to: string, // IATA codes
  via?: string[],           // connection airports, in order
  cabin: "economy" | "premium" | "business" | "first",
  carrier: string,          // the operating carrier id
  date?: string,            // travel date, for seasons
}, { asOf?: string }): AwardQuote
```

Steps:
1. No chart, or `pricing: "unknown"` → `unknown` (`no-chart`).
2. The carrier must be bookable by the program: the program's operator, or allowed by its `bookable` field (alliance default, `include`, `exclude`). If not → `not-bookable` (`carrier`).
3. `pricing: "dynamic"` → `dynamic` with the floor and cap for the cabin. With `pricing: "chart"`, a carrier listed in `dynamic_carriers` (the operator included) → `dynamic` with `floor` and `cap` `null`.
4. Pick the tables whose `carriers` match (`own` for the operator, `partners` otherwise, or an explicit list). Drop each `within` table unless every airport of the trip is inside its area; for `"same-country"`, unless every airport of the trip has the same country code (Hawaii is US; Puerto Rico is PR, so JFK–SJU is not same-country). Of the rest, use the first non-empty group of: listed tables with `within`, listed tables, general tables with `within`, general tables; when both listed tables without `within` and general tables with `within` remain, and no listed table with `within`, → `unknown` (`no-row`), since either could be meant. A `within` zone its zone set lacks → `unknown` too. With seasons: if `date` falls in a season, use that season's table; if `date` is given and falls in none, use the `season: null` table; if no `date`, quote every matching season's table and return a `{ min, max }` range. With price tiers, seasons are picked per tier, and a tier with no table for `date` → `unknown` (`no-row`); tiered and untiered tables both applying → `unknown` (`no-row`).
5. `distance_basis: "trip"`: resolve the zones of `from` and `to` (skipped for a table whose rows are all distance-only, so an airport in no zone can still be priced), compute the trip distance, and find the row. `segment`: price each leg (`from` → `via`… → `to`) the same way and add the prices.
6. A `"none"` price → `not-bookable` (`cabin`). A `null` price or no row → `unknown` (`no-price` / `no-row`).
7. Trip unit: a `round-trip` table with `one_way: "half-round-trip"` returns half the price with `halved: true`; with `not-allowed` it returns the round-trip price with `trip: "round-trip"`.
8. Price tiers: each tier is priced by steps 5–7 on its own. Any tier `unknown` → the quote is `unknown`. A tier whose cabin is `"none"` is left out; if every tier is left out → `not-bookable` (`cabin`). `points` runs from the cheapest tier's lowest price to the dearest tier's highest, and `tiers` lists `{ name, rank, points }` per tier in rank order; `tiers` is `null` when no table carries `tier`.

```ts
type AwardQuote =
  | { status: "priced"; program: string; points: number | { min: number; max: number };
      tiers: { name: string; rank: number; points: number | { min: number; max: number } }[] | null;
      trip: "one-way" | "round-trip"; halved: boolean;
      unit: PriceUnit; zones: { from: string | null; to: string | null } | null; distance: number; near_band_edge: boolean;
      season: string | null; surcharges: { level: "none" | "low" | "high" | null; typical_usd: number | null };
      verified: boolean; verified_as_of: string | null; sources: Source[]; notes: Notes }
  | { status: "dynamic"; program: string; floor: number | null; cap: number | null; verified: boolean; sources: Source[] }
  | { status: "not-bookable"; program: string; reason: "carrier" | "cabin" }
  | { status: "unknown"; program: string; reason: "no-chart" | "no-zone" | "no-row" | "no-price"; detail: string };
```

`verified` follows parent spec §4.6: true if any source of the chart version in force is primary.

### 6.2 awardOptions

`awardOptions(dataset, { from, to, via?, cabin, carrier, date? }, { asOf })` quotes every airline program that can book `carrier` and returns the quotes in order: `priced` by points (a range, a tiered quote's included, sorts by its `min`), then `dynamic`, then `unknown`. `not-bookable` quotes are left out.

### 6.3 hotelPrice

`hotelPrice(dataset, { program, category, season? }, { asOf })` returns `priced` (a number when `season` is given, else a `{ min, max }` over the category's seasons), `dynamic` (floor and cap), or `unknown` (`no-chart`, `no-category`, `no-price`).

## 7. Filling the charts

### 7.1 The pipeline

`npm run charts -- <program-id> [--dry-run] [--via session|api]`, session by default.

1. **Sources.** `pipelines/charts/targets.json` lists, per program, the official chart URLs and known blog guides. With no official URL, a session web search finds blog and forum sources, as the partners pipeline does.
2. **Text.** Pages are read with the existing fetcher and renderer. PDFs are read with `pdfjs-dist` (new dependency).
3. **Extraction.** Opus extracts the chart state (§3.1 or §4) from the text against a zod schema, twice with the same pages and prompt. Each run goes through the checks below on its own. The written state is run 1's, except that each zone present in both runs gets the sorted union of both runs' checked membership lists (in the accuracy runs zone members were sometimes dropped while prices were stable). A zone only in run 2 is reported, not added. The runs' tables, seasons, one-way rule, distance basis, dynamic carriers and pricing are compared; any difference is listed under "Check these" (up to 10 cells) and the chart keeps run 1's values.
4. **Checks**, before anything is written:
   - each source's quote is found on its page (existing quote check);
   - **price check:** each extracted price appears in its source's text in some form (`75,000`, `75000`, `75k`, `75K`). Prices not found become `null` and are listed in the PR;
   - **zone check:** each country placed in a zone is named in the source text (by English name or common alias). Unnamed ones are removed and listed;
   - **cross-check:** when official and blog sources both give a cell, they must agree; disagreements are listed and the official value is kept.

   Curated zones: when a program's page names zones only as continents, a maintainer records the zone's members in `targets.json` (`zones.<slug>` with the membership lists, a required `source` URL and an optional `note`). After the checks, a curated zone replaces the extracted zone of the same slug, skips the zone check and is listed under "Check these" with its source. A curated slug the extraction didn't produce is reported and ignored. Overlaps with other zones still fail validation before any write.
5. **PR.** The record is written (a new file, or an event dated when the source says the chart took effect, else today) and a PR is opened. Its body renders each table as markdown for side-by-side review with the source.

A program the pipeline finds no fixed prices for gets `pricing: "dynamic"` (with a quoted source saying so where one exists) or `unknown`.

### 7.2 Accuracy gate

Three charts are hand-checked cell by cell and kept as fixtures with their source text: Aeroplan (zones and distance bands), ANA (round-trip, own vs partner, seasons) and World of Hyatt (hotel categories and seasons). The bulk run over all 57 programs starts only when the pipeline reproduces all three exactly.

### 7.3 Going forward

Official chart URLs join the watcher's weekly page list. A changed official page opens a watcher issue with the diff, as program pages do today; the event PR comes from running `npm run charts` for that program. The watcher does not re-extract in Actions.

## 8. Build, schema and docs

- New schemas: `award-chart.schema.json` / `award-chart.state.schema.json`, `hotel-chart.schema.json` / `hotel-chart.state.schema.json`, `airports.schema.json`.
- `award-chart` and `hotel-chart` join the kinds and `TIMELINE_KINDS` (folders `award-charts`, `hotel-charts`); `airports` joins the kinds as a non-timeline kind (folder `geo`).
- **Checks:** `program` exists, has the right type (airline or hotel) and matches the id's slug; carrier ids in `tables` and `surcharges` exist; zone keys used in rows exist; no airport in two zones; no overlapping rows; `seasons` keys used by tables exist.
- Charts appear in `build/index.json` and `build/current/` with `verified`. The airports table is copied to `build/` as is.
- The parent spec gets §4.4 entries for both chart kinds and the airports table; the README credits OurAirports.

## 9. Testing

- **Schema:** valid and invalid fixtures for both chart kinds and the airports table; `dynamic` and `unknown` charts must have null tables.
- **Checks:** an airport in two zones fails; precedence airport > region > country (Hawaii, Canary Islands); overlapping bands fail; unknown zone keys and season keys fail.
- **Pricing,** on small hand-made fixture charts, not live data:
  - zone pairs in both directions, and `symmetric: false`;
  - distance bands, band edges (min inclusive, max exclusive) and the 1% `near_band_edge` flag;
  - `via` legs under `trip` and `segment` bases;
  - `half-round-trip` halving and `not-allowed` round-trip quotes;
  - seasons with a date inside, a date outside, and no date (range);
  - own vs partner tables, and a carrier the program can't book;
  - `"none"` vs `null` cabin prices;
  - a dynamic program's floor and cap;
  - `asOf` before and after a chart event returns the old and new prices;
  - `awardOptions` ordering, ranges sorted by `min`, not-bookable left out;
  - `hotelPrice` with and without a season.
- **Pipeline,** on recorded pages and model outputs: price-check formats, nulling unfound prices, zone-check removal, official-vs-blog disagreement.
- **Accuracy gate:** the three golden charts, as an opt-in live test like the extraction accuracy set.
- **Live smoke check** after the bulk run, reported rather than asserted: SFO→HND business on ANA via Aeroplan returns `priced`.

## 10. Risks

| Risk | Mitigation |
|---|---|
| The model misreads a chart table | Price and zone checks against the source text; three-chart gate; PRs render tables for human comparison |
| Blog charts are out of date or approximate | Marked unverified; official sources replace them; the watcher tracks official pages |
| Programs measure distance differently | Statute great-circle miles; `near_band_edge` flags the ambiguous cases |
| A price looks bookable but the seat never is | Out of scope: availability comes from seats.aero in iexj; quotes carry surcharges and notes, not availability |
| Charts change without notice | Weekly watcher re-extraction on official pages; `asOf` keeps old answers reproducible |
| Zone definitions on pages are vague ("Asia 1") | Zone check requires named countries; ambiguous ones stay out of the zone and are listed in the PR |

## 11. Refinements during planning

- A distance band's `max` may be `null`: "and over".
- `rows[].symmetric` is required in the data; the pipeline writes `true` unless the chart says otherwise.
- A round-trip table with `one_way: "half-round-trip"` quotes half, rounded up, with `halved: true`; with `"allowed"`, `"not-allowed"` or `null` it quotes the round-trip price with `trip: "round-trip"`.
- When tables name specific carriers (`{ "carriers": [...] }`), they take precedence over the general `own`/`partners`/`all` tables for those carriers.
- `verified_as_of` is the latest `accessed` date among the primary sources in force.
- Only countries are name-checked against the source text; ISO 3166-2 regions and airport codes are not.
- §7.3: a changed official chart page opens a watcher issue with the diff; the event PR comes from `npm run charts`. The watcher does not re-extract in Actions.
- `canBook` (can a program book a carrier) moves from a closure inside `routes()` to an exported function in `src/routes.ts`, shared by routes and pricing.
- Program and carrier ids are checked: an unknown program, carrier or airport code is an error naming it.
- The watcher skips official chart pages that are PDFs, with a warning; it doesn't read PDFs yet.
- A rerun that replaces a fixed chart (`pricing: "chart"`) with dynamic or unknown pricing is not refused; the PR's "Check these" list opens with it, and also lists each source page that could not be read, with the reason.
- Extraction returns the chart in force today; a page announcing a future chart sets `effective_future`, and the PR's "Check these" list asks for a rerun from that date. A stated effective date after today is dated today and flagged there too.
- A chart can name carriers it prices dynamically: `dynamic_carriers` (required, `[]` when none). `awardPrice` returns `dynamic` for them, with no floor or cap, before it looks at any table, the program's own airline included.
- The pipeline extracts twice (`runs: 2` in `npm run charts` and the eval) and unions zone members, because the accuracy gate showed zone members dropped in some single runs while prices were stable. Other disagreements between the runs are flagged in the PR; the chart keeps run 1's values, never a mix of prices.
- A rerun whose chart no longer lists a carrier the existing chart priced dynamically adds a "Check these" line naming it.
- A `targets.json` entry may carry curated `zones` (membership lists, required `source` URL, optional `note`); `loadTargets` throws naming the program and zone when one is malformed. The union also lists, per zone, the codes run 2 added, and the "no longer priced dynamically" line appears only when the new chart is priced from the table.
- A curated zone in `targets.json` is strict: an unknown key (a misspelled `airport_exclude`) makes `loadTargets` throw naming the program, zone and key, and zone keys must be slugs. Curated airport codes missing from the airports table are listed under "Check these".
- A carrier only run 2 marks as dynamic is written as dynamic (the written `dynamic_carriers` is the sorted union of both runs') and flagged, so a disagreement fails toward dynamic, never toward a table price.
- A season range may be recurring (`{ "start": "01-10", "end": "03-14", "recurring": true }`) when a page gives dates without a year. `inSeason(range, date)` in `src/awards.ts` compares full ranges by date and recurring ranges by month and day; Dec 15 to Jan 5 matches dates on both sides of New Year. `checkCharts` exempts recurring ranges from the start-after-end check and rejects an impossible month and day (02-30). The stale-season notice skips any season with a recurring range. Round-2 spec §D.
- A table in a zoned chart may be distance-only (every row has `from` and `to` `null` and a distance band), as JAL and Alaska price partner flights; `checkCharts` rejects a table that mixes such rows with zone rows, and `awardPrice` skips zone resolution for it.
- `toAwardState` carves a region that has its own zone out of the country zone that contains it (AAdvantage's US/Canada zone vs its Hawaii and Alaska zones): a zone listing country X gets `regions_exclude` for each region `X-…` another zone lists, and `airports_exclude` for each airport another zone includes in X (only for zones that list X as a country). Two zones that both list country X are a real overlap and are left to validation. Trade-off: a carve can hide a model mistake in the zones, so each one is the first kind of line under the PR's "Check these" ("Zone A now excludes C because zone B lists it; confirm the chart prices C from B"), not a routine dropped line.
- In a zoned chart, `checkCharts` rejects a distance-only table and a zone table that can match the same carrier (`all` against any table, the same `own` or `partners`, overlapping listed sets, a listed set against `partners` or against `own` when it includes the operator), whatever their trip or season, so `awardPrice` never blends the two into a range.
- The award prompt says a chart that prices each flight of a connecting itinerary separately (Avios-style: British Airways, Iberia, Qatar) has `distance_basis` `"segment"`; the bulk run extracted several such charts as `"trip"`.
- A zone left with no countries, regions or airports after the checks, the union and curation is listed under "Check these" with the number of rows naming it, since those rows can never match.
- A season whose every range ended before today is listed under "Check these" with its last end date: the page may describe a chart that has since been replaced.
- Before the union and the comparison, each run 2 zone is matched to a run 1 zone: the same slug first, otherwise by membership (Jaccard overlap of countries, regions and airports_include of at least 0.5, assigned best score first). A run 2 zone is left unmatched when its best score ties between two run 1 zones or it shares any member with a run 1 zone other than its candidate, so two run 1 zones are never merged. A matched zone is unioned into its run 1 zone and its rows are renamed before comparing, and a rename is listed ("run 2 zone <a> matched run 1 zone <b>"); a zone both runs name but list with under 0.5 overlap is flagged. This handles run 2 renaming a zone with substantially the same members (language, IATA codes versus names); it does not repair zones run 1 left empty or near-empty, which G2 flags. Unmatched run 2 zones are still reported and not added.
- Round 2, price unit: `unit` is required on award chart state; `awardOptions` ranks priced quotes with a `points` unit by points first, then priced quotes in any other unit by program id (never compared across units), then dynamic, then unknown. The `unit_kind`, `unit_currency` and `unit_name` extraction fields build it; both extraction prompts ask for American English notes and exact quotes.
- Round 2, kilometer bands: extraction reports `distance_unit` (`mi` or `km`). For `km` the converter multiplies each band edge by 0.621371, rounds `min` down and `max` up, then chains a band to the previous band of its zone pair (its `min` equals that band's converted `max`) only when the page prints them adjacent (the next printed `min` is at most 1 km above the previous printed `max`), so no integer mile falls between adjacent bands while a printed gap stays unpriced; a pair whose printed bands overlap or repeat is converted band by band, so validation still stops the run; a conversion line goes under Check these. Season ranges that wrap the year also get a Check these line, and recurring ranges that overlap an earlier one (including ones ending 12-31) merge. Round-2 spec §E.
- Round 2, table distance basis: a table may carry `distance_basis` (`trip` or `segment`); absent means the chart's. `awardPrice` prices each table with its own basis, so one quote can combine a per-leg own table with a per-trip partner table; the one-way-units-only rule is unchanged, and tables of one quote that differ in basis and price differently give a range. Extraction returns a per-table `distance_basis` (null when it follows the chart's); the converter omits it when it equals the chart's, never merges tables that differ in it, and the "assumed trip" line under Check these appears whenever the chart basis is unstated unless some kept table states `segment`. The two-run comparison and the PR table heading ("per segment") show it. Round-2 spec §C.
- Round 2, table zones: a table may carry its own `zones`; `awardPrice` resolves its rows only against them, and tables without use the chart's. A "zone set" (the chart's zones, or one distinct table map, shared by every table carrying it) is the unit of every zone operation: `checkCharts` checks row zone names against the table's set and zone overlap within each set separately (`tables[1] zones "a" and "b" both contain LHR`), so two partners' maps may list the same airport while one map listing it twice still fails; the zone/distance clash check runs whenever any set exists. Extraction returns `zone_maps` (`{ name, zones }`) beside `zones`, and each table a `zone_map` name (null for the chart's zones); the converter builds each named map like the chart's zones (slug checks, carve-outs, airport tidy, each line naming the map) and copies it onto every table naming it, omitting a map identical to the chart's zones. A table naming an unknown, nameless, repeated or empty map is dropped with a line; two maps sharing a name are both dropped; an unused map is listed. Tables on different maps never merge and never fill each other's cabins with `none`. The country check, the two-run alignment and union, and the empty-zone notice run per set (chart set with chart set, a map with the same-named map of run 2; a run 2 map run 1 lacks is listed, not added). A curated zone applies to the chart's zones only; a slug found only in table maps is ignored with a line ("Curated zone <slug> is only in a table's zone map; ignored"), and the union's "run 2 added" line is suppressed only for chart zones a curated zone replaces. The two-run comparison marks a table with its own zones, and the PR lists a table's zones under its heading. Round-2 spec §B.
- Round 2, carried from table distance basis: every table-level `distance_basis` the converter keeps gets a Check these line ("Table <carriers> <trip> <season> prices per segment while the chart prices per trip; confirm"), and the "assumed trip" line appears whenever the chart basis is unstated unless a kept table states `segment` (whose own line then flags it).
- Round 2, conditional tables: a table may carry `within`, a zone slug of its zone set or `{ countries, regions, airports }`. `awardPrice` skips a `within` table unless every airport of the trip (origin, connections, destination) is inside the area, so a `within` table never prices a trip with any airport outside it and the general table does; inside it a `within` table takes precedence over tables without `within` for the same carriers, before seasons are picked. Listed-carrier precedence still holds once the area is applied: a listed `within` table outside its area never hides the general tables; a listed table without `within` and a general `within` table both applying gives `unknown`; a `within` zone its zone set lacks gives `unknown`. A trip inside the area that the `within` table has no row for is `unknown`, not the general price (British Airways' North America table must carry every band it applies to). `checkCharts` requires a `within` zone to be in the table's set, keys the same-carriers-trip-season check and the zone/distance clash check by area, and says "use different zone maps; one carrier set can use one zone map per trip and season" when such tables differ only in their map. Extraction returns a per-table `within` (`zone` or code lists); the converter keeps a zone only when the table's set has it, and a `within` table it would drop for any reason (an area naming nothing, both a zone and codes, or a missing zone; no rows; an unknown or dropped zone map; a season with no dates; no known listed carriers) stops the run ("<program>: the table limited to <area> was dropped (<reason>); trips inside it would be priced from the general table"), since its trips would otherwise get the general price; `checkCharts` rejects a `within` zone with no members ("tables[i] is limited to zone "z", which has no members"), the empty-zone notice counts the tables limited to the zone, and areas listing the same codes in another order are the same area; the prompt says a table for flights from one airport or country to anywhere is not a `within` table; `within` joins the merge, sibling `none` and sort keys, the two-run comparison path and the PR heading ("within CA, US"), and the two-run alignment renames a `within` zone with its rows. A multi-table quote reports `zones` only when every chosen table resolved the same ones, else `null`. Zone sets are compared by canonical JSON. Round-2 spec §F.
- Round 2, final review: a per-segment `within` table whose area holds some legs of a trip (both airports of the leg inside) but not the whole trip makes the quote `unknown` ("part of this trip is inside <area>, whose table this chart prices per flight; price it leg by leg"), since the general table would price the legs the area's table covers; a per-trip `within` table that holds only partly is skipped as before. The country check never removes a country from a zone some table is limited to (in that zone's set): it keeps it and lists "Zone <z> limits a table; no page names <codes>; trips there take that table's price" under Check these, and an area given as codes gets the same line ("Area <codes> ..."); with two runs the check reruns on the union, so countries run 2 adds to such a zone are kept and listed too. A `within` area (codes, or a zone used as `within`, read before the airport tidy) listing a country code that is neither in the airports table nor a valid ISO 3166-1 alpha-2 code (Intl names it, it is its own canonical form, so UK and SU fail, and it is not a reserved or user-assigned code such as EU, UN or ZZ), or an airport code the table lacks, stops the run; a real country with no airport in the data (Monaco, the Vatican) does not ("<program>: the area of table <label> lists unknown code(s) <codes>; fix the chart's area before it can be priced"), since a wrong code (UK for GB) leaves the real country's trips to the general table. A `points` unit with a non-blank `unit_currency` or `unit_name` is unclear, so the run stops. `checkCharts` keys the same-carriers-trip-season check by the table's effective distance basis too, so tables differing only in basis are not told to merge (a quote matching both gives a range).
- Price check, number notations: the "price on page" check also accepts a full value written with a space or dot thousands separator ("29 000", "20.000"), and accepts a value written in thousands ("115" for 115,000, "90.5" for 90,500) only in the 6,000 characters after a label saying the values are in thousands ("in thousands", "thousands of miles", "(in 1,000", "('000)", "x 1,000", and the Chinese unit label "单位：千", unit: thousand), and only on a line with at least three standalone numbers (a table row), or on a line holding one number alone when at least two other lone-number lines sit within three lines of it (a table extracted one cell per line). A number touching a letter or a percent sign never counts in thousands.
- Price check, ranges: a price counts as stated only if the page prints it alone at least once. A price the page prints only as one end of a range ("5,900 – 12,900", "5,900-12,900", "5,900 to 12,900") becomes `unknown`, with the Check these line "is printed on page N only as one end of a range". The dash and both numbers must sit on one line, and a line with a dash that is not between two numbers ("8,500 - 14,500 -") uses dashes for empty cells, so none of its dashes is a range. Dynamic floors and caps are exempt: the low end of a range is a floor. A scan of the 30 merged charts with prices on 2026-12-08 found no price taken from a range; one Finnair cell ("North America–Mexico 12,500 - 49,500") is ambiguous and would become unknown on its next run.
- Round 3, price tiers: a table may carry `tier` (`{ name, rank }`, rank 1 the cheapest) when a chart prints parallel price columns for the same routes. `checkCharts` groups tables by carriers, trip, season, effective distance basis and area: within a group they all carry `tier` or none do ("tables[a] and tables[b] match the same trips; give both a tier or neither"), no two share a rank ("… both have tier rank N"), "merge them" applies only to untiered tables, and the zone-map comparison spans the whole group; the zone/distance clash check compares tables of the same rank only (untiered counts as its own rank). `awardPrice` picks seasons per tier, prices each tier with the usual rules, and returns `unknown` if any tier is `unknown` (a partial range would hide the dearer price), leaves out a tier that doesn't offer the cabin, and returns `points` over all kept tiers with `tiers` (`{ name, rank, points }` in rank order, each after the same one-way/round-trip handling), or `tiers: null` with no tier tables. Tiered and untiered tables both applying, a tier with no table for the travel date, or a tier priced only per round trip while another tier prices one-ways, are `unknown`. `awardOptions` ranks a tiered quote by its lowest offered tier. Extraction returns `tier_name` and `tier_rank` per table; the converter sets `tier` when both are given and drops a half-filled tier with a Check these line; `tier` joins the merge, sibling `none` and sort keys, the label ("partners one-way regular (Saver)"), the two-run comparison path and the PR heading ("Partners, one-way, Saver (tier 1)"). A tier table the converter drops (no rows, every row naming a dropped catch-all, a season with no dates, an unknown zone map or carriers) while a table of the same trips (carriers, trip, season, distance basis and area) is kept stops the run ("the <tier> tier table for … was dropped (<reason>) while another tier of the same trips remains; a quote would leave that tier's price out"), and so does a tier table the catch-all guard leaves with no rows beside a kept table of the same trips, since the kept tiers would price those trips alone. Round-3 spec §A.
- Round 3, catch-all zone: a zone may be `{ "rest": true, "except": [...] }`, every airport no named zone of its set holds, minus airports in the `except` countries; such an airport is in no zone (`unknown`, `no-zone`). Rows and a `within` zone slug resolve through `zonesOf`, named zones first, so an airport in a named zone is never in the catch-all, nor "within" it; `inZone` throws on a catch-all. `checkCharts` reports two catch-alls in one zone set (`zones "a" and "b" are both catch-all zones; keep one`) and an `except` code that is not an ISO 3166-1 country; the schema rejects a catch-all with members; the overlap check and the "has no members" checks skip it. Extraction returns `rest` per zone ("If a chart defines a zone as all other countries, any route not involving the listed countries, or other destinations, give that zone rest true and no members."); the converter writes a catch-all and drops any members it lists with a Check these line. `except` is never asked of the model: the country check appends each country it removes from a named zone to the catch-all of the same zone set (creating none), so that country's trips are `unknown` rather than priced as "everywhere else". After curated zones, a zone set with a catch-all and an empty named zone loses the catch-all and the rows naming it ("Zone <z> has no members, so the catch-all zone <rest> was dropped; trips there are unknown"), and a table limited to that catch-all, or a limited table left with no rows, stops the run, since dropping it would leave its trips to the general table. A named zone the converter drops (a repeated slug, or a name with no letters or digits) drops its set's catch-all the same way, with its rows ("zone "<z>" was dropped, so the catch-all zone <rest> was dropped; trips there are unknown"). The two-run alignment pairs a run-2 catch-all only with run 1's catch-all, never by members, and flags a zone only one run makes the catch-all; the union never adds members to a catch-all and unites `except` lists ("Zone <z>: run 2 added except <codes>"). The PR's zone list shows a catch-all as "everywhere else, except …". A named-zone member that matches no airport (a country code that is not ISO 3166-1, such as UK for GB; a region whose country prefix is not, or that no airport in the airports table has, such as GB-LND where the table files London under GB-ENG; an `airports_include` code not in the airports table) would leave the country meant to the catch-all, so the converter drops the set's catch-all and its rows the same way ("zone <z> lists <codes>, which match no airport, so the catch-all zone <rest> was dropped; trips there are unknown"); `checkCharts` reports such a country or region in a named zone of a set with a catch-all (`zone "<z>" lists <codes>, which name no ISO 3166-1 country; the country meant would be priced from catch-all zone "<rest>"`), and a region no airport has (`zone "<z>" lists <codes>, which no airport in the airports table has; its airports would be priced from catch-all zone "<rest>"`), and its message for a non-ISO `except` code says to fix the named zone that listed it. A zone only run 2 found is not added, so the union adds to run 1's catch-all `except` the countries that zone names (its countries, its regions' countries and its airports' countries) that no run-1 named zone lists ("run 2 also found zone <z>; not added, so the catch-all zone <rest> excepts <codes> and trips there are unknown"). A table limited to a catch-all does not know whether it applies when an airport of the trip is in no zone because its country is in that catch-all's `except`, and no airport is plainly outside: the quote is `unknown` ("<IATA> is in a country the catch-all zone "<z>" excepts, so whether its table applies is unknown") rather than priced from the general table, and on a per-flight chart a leg that may be inside makes the trip `unknown` too. Round-3 spec §B.
- Round 3, same-country table: `within` may be `"same-country"` (`SAME_COUNTRY` in `src/awards.ts`): the table applies only when every airport of the trip (origin, connections, destination) has one ISO 3166-1 country code, whichever country, so US→Canada, and a US trip connecting in Mexico, never take it. It is a `within` table for precedence, and may carry its own `zones` (a catch-all among them) and distance bands, so China Eastern's group II ↔ group II row prices only inside one country. On a per-segment chart, a trip with some legs inside one country but not the whole trip is `unknown` ("part of this trip is inside one country, whose table this chart prices per flight; price it leg by leg"). `checkCharts` skips the zone-slug checks for it, keys it as its own area in the same-trips and clash checks, and reports a zone named `same-country` in any zone set ("zone "same-country" has the name same-country tables use; rename it"). Extraction returns `within` as `{ "same_country": true }`, a form apart from the zone and code form so a zone can't be mistaken for it ("If a table applies to flights within one country, whichever country that is (for example partner domestic flights), set within to same_country."); the converter writes `"same-country"`, labels it "within one country", and lists "Table <label> applies within one country; trips to territories with their own country code (for example US–Puerto Rico) take the general table; confirm against the source" under Check these. A dropped same-country table stops the run like any `within` table. Round-3 spec §C.
- Round 3, prompt fixes: five extraction rules, each pinned by an includes-assertion in `extract.test.ts`: zones within one map must not overlap (an airport two printed routes share gets its own smaller zone, and the row is repeated per zone); round-the-world and multi-carrier itinerary charts are skipped and mentioned in notes; a seasonal table carries every cabin the chart prices in that season, copying cabins printed once for all seasons into each season's table; a price that depends on the flight number is null; charts with different zone maps (for example short-haul and long-haul) stay separate tables. Round-3 spec §D.
- Round 3, flat prices in limited tables: in a table with `within`, an any-to-any row the model gives with no distance band is written with the open band `{ min: 0, max: null }`, so it prices every trip inside the area (Turkish's partner same-country 15,000 / 22,500 / 30,000). In a general table the row keeps no band, and validation still stops it.
- Round 3, connection-sensitive tables: a table may carry `connections_change_price: true` (the schema allows only `true`). After table selection (carriers, area, precedence, season and tier), `awardPrice` returns `unknown` (`no-row`, "this chart's <own-flight or partner> table prices a trip with connections differently; price it without connections or check the program") when the request has at least one connection and any chosen table carries the flag, since its tables would quote a connecting trip too low (China Eastern PVG→PEK→URC at 25,000 though its own awards must be nonstop; Velocity SYD–PER–DOH–LHR business at 158,500 instead of 174,500). A flagged table the trip does not use changes nothing, and trips without connections are priced as before. Extraction returns `connections_change_price` per table ("Set connections_change_price on a table when the page says its awards must be nonstop, or that a connection or stopover changes the price (for example a domestic connection counted as a separate award)."); the converter writes it only when true, tables merged from parts keep it when any part sets it (it is not part of the merge key, so a model that flags one part never splits a table), and the two-run comparison path names it ("connections change price"), so a table only one run flags shows as a disagreement. Since the chart keeps run 1's tables, a flag only run 2 sets is copied onto run 1's table of the same trips (carriers, trip, season, distance basis, area and tier) and listed under Check these ("Run 2 also says connections change the price of table <label>; treated as such"), so a disagreement fails toward unknown, as with dynamic carriers. Set by hand on China Eastern's own-flight tables and on every Velocity table except Australia-domestic.
- Robots.txt: `readSource` checks every source page, HTML or PDF, against robots.txt with the watcher's `RobotsGate` (project user agent) before fetching or rendering it. A disallowed page, or one whose robots.txt lookup fails, is never fetched; it is skipped and listed under Check these ("<url> skipped: robots.txt disallows it", or "skipped: robots.txt could not be checked: <error>"). PDFs go through `PoliteFetcher.getBytes` (pacing, user agent, retries) like the watcher's PDF path; the raw `fetchBytes` is gone. `eval-charts` reads stored page copies and fetches nothing, so it is unchanged.
- Curated zone maps: a `targets.json` entry may also carry `zone_maps`, `{ "<map name>": { <slug>: curated zone } }`, with the same strict zone checks; map names and zone keys must be slugs, and `loadTargets` throws naming the program, map and zone. A map name matches the run's zone map of that slugified name. The converter applies a curated map to that map's zone set while building it, after the carve-outs, airport tidy and catch-all drops and before its tables copy it, so every table naming the map gets the curated lists (a map that matched the chart's zones then becomes the tables' own zones). As with chart zones, curated lists replace the extracted lists for the slugs the map has (a catch-all included), a slug the map lacks is ignored with a line ("Curated zone <slug> is not in zone map <map>; ignored"), each applied zone gets "Zone <slug> in zone map <map> uses curated members from <source>", and unknown curated airports are listed. A curated map name no zone map of the run has applies nothing and gets "Curated zone map <map> not found in this run" under Check these; the names only apply if a rerun produces them. The union's "run 2 added" line is suppressed for a curated zone of a same-named map too. Curated chart `zones` are unchanged and still apply to the chart's zones only.
