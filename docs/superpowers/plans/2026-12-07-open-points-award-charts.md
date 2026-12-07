# Award Charts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add published award charts for every airline and hotel program as dated, sourced records, an airports table to apply them, reference pricing functions (`awardPrice`, `awardOptions`, `hotelPrice`), and a `charts` pipeline that fills them from official and blog pages.

**Architecture:** `award-chart` and `hotel-chart` are new timeline kinds (folders `award-charts`, `hotel-charts`), one file per program, validated by their own schemas and checks. `airports` is a generated non-timeline kind (folder `geo`) built from OurAirports. `src/geo.ts` resolves airports to zones and distances; `src/awards.ts` prices requests from charts as of a date. `pipelines/charts/` reads source pages (HTML, rendered HTML or PDF), extracts a chart with Opus, checks every price and zone country against the page text, and opens one PR per program. The watcher watches official chart pages and opens an issue when one changes.

**Tech Stack:** TypeScript ESM, `tsx`, `node:test`, ajv 2020 JSON Schemas, zod 4, the existing `src/` library and `pipelines/` helpers, `pdfjs-dist` (new) for PDF text.

**Spec:** `docs/superpowers/specs/2026-12-07-open-points-award-charts-design.md` (parent: `docs/superpowers/specs/2026-11-29-open-points-v1-design.md`; sibling: `docs/superpowers/specs/2026-12-06-open-points-application-rules-design.md`)

## Global Constraints

- Data files are written with `formatJson` from `src/canonical.ts`; ids are their paths. Charts: `global/award-charts/<program-slug>`, `global/hotel-charts/<program-slug>`. Airports: `global/geo/airports`.
- `null` means unknown; `"none"` means known to be absent (a cabin that can't be booked).
- Charts are timelines (`initial` plus dated `events`); verification is `isVerifiedAsOf(timeline, date, "new")`.
- Cabins are exactly `economy`, `premium`, `business`, `first`.
- Distances are great-circle statute miles, Earth radius 3,958.8 mi, rounded to the nearest mile. A band includes `min` and excludes `max`.
- One new dependency only: `pdfjs-dist`, pinned to `4.10.38`, as a devDependency like every other package here.
- Tests use `node:test` and the helpers in `src/test-fixtures.ts`; pricing tests use fixture data, never live data.
- `npm test`, `npm run typecheck` and `npm run validate` pass after every task.
- Never call the model, the session, or live pages while implementing Tasks 1–11, except `npm run airports` in Task 1. Tasks 12–13 are the live runs.
- Pages that refuse automated reads are not worked around (no spoofed user agents). Use another source.

**Spec refinements adopted here (Task 2 updates the spec to match):**
- A distance band's `max` may be `null`: "and over".
- `rows[].symmetric` is required in the data (the pipeline writes `true` unless the chart says otherwise).
- A round-trip table with `one_way: "half-round-trip"` quotes half, rounded up, with `halved: true`; with `"allowed"`, `"not-allowed"` or `null` it quotes the round-trip price with `trip: "round-trip"` (the chart doesn't state a one-way price). (Corrected during Task 5 review to match spec §6.1 step 7.)
- When tables name specific carriers (`{ "carriers": [...] }`), they take precedence over the general `own`/`partners`/`all` tables for those carriers.
- `verified_as_of` is the latest `accessed` date among the primary sources in force.
- Only countries are name-checked against the source text; ISO 3166-2 regions and airport codes are not.
- §7.3: a changed official chart page opens a watcher **issue** with the diff (like program pages today); the event PR comes from running `npm run charts` for that program. The watcher does not re-extract in Actions.
- `canBook` (can a program book a carrier) moves from a closure inside `routes()` to an exported function in `src/routes.ts`, shared by routes and pricing.
- Program and carrier ids are checked: an unknown program, carrier or airport code is an error naming it.

## Review Focus

1. **Airport codes typed in lower case or with spaces** (`" sfo"`): they resolve as `SFO`; an unknown code throws `Unknown airport "XXX"`. Test in Task 5.
2. **An airport in no zone of the chart** (London on a chart with no Europe zone): `unknown` with reason `no-zone` naming the airport, never a crash. Test in Task 5.
3. **Both airports in the same zone** (Seoul to Tokyo on a chart with an `asia` → `asia` row): the intra-zone row prices it. Test in Task 5.
4. **A travel date outside every season when the carrier's tables are all seasonal**: `unknown` with reason `no-row` and a detail naming the date, never an empty-array crash. Test in Task 6.
5. **Model output with free-text slugs** ("Asia 1" as a zone, "Peak" as a season, a table season that isn't in the seasons list): slugs are normalized the same way everywhere; a table naming an unknown season is dropped and reported, so the written chart still validates. Test in Task 8.

---

### Task 1: The airports table

**Files:**
- Create: `schema/v0/airports.schema.json`, `pipelines/airports/ourairports.ts`, `pipelines/airports/ourairports.test.ts`, `scripts/airports.ts`, `data/global/geo/airports.json` (generated)
- Modify: `src/kinds.ts`, `src/schema.ts`, `src/checks.ts`, `src/validate.ts`, `src/test-fixtures.ts`, `package.json`, `README.md`
- Test: `src/schema.test.ts`, `src/validate.test.ts`, `pipelines/airports/ourairports.test.ts`

**Interfaces:**
- Produces: kind `"airports"` (folder `geo`, not a timeline); `AIRPORTS_ID = "global/geo/airports"` exported from `src/kinds.ts`; fixtures `airport(iata, country, region, lat, lon)`, `TEST_AIRPORTS`, `airportsFile(airports?)`; `checkAirports(dataset): Issue[]` in `src/checks.ts`; `parseCsv(text): string[][]`, `toAirports(rows): AirportRow[]`, `OURAIRPORTS_URL` in `pipelines/airports/ourairports.ts`.

- [ ] **Step 1: Write the failing tests**

`src/test-fixtures.ts`, add:

```ts
export function airport(iata: string, country: string, region: string, lat: number, lon: number) {
  return { iata, name: `${iata} Airport`, country, region, lat, lon };
}

export const TEST_AIRPORTS = [
  airport("HND", "JP", "JP-13", 35.5523, 139.78),
  airport("HNL", "US", "US-HI", 21.3187, -157.9225),
  airport("ICN", "KR", "KR-28", 37.4691, 126.451),
  airport("JFK", "US", "US-NY", 40.6398, -73.7789),
  airport("LHR", "GB", "GB-ENG", 51.4706, -0.4619),
  airport("LPA", "ES", "ES-CN", 27.9319, -15.3866),
  airport("MAD", "ES", "ES-M", 40.4719, -3.5626),
  airport("NRT", "JP", "JP-12", 35.7647, 140.3864),
  airport("SFO", "US", "US-CA", 37.6189, -122.375),
];

export function airportsFile(airports: unknown[] = TEST_AIRPORTS) {
  return {
    $schema: `${SCHEMA_BASE}airports.schema.json`,
    id: "global/geo/airports",
    source: { url: "https://example.com/airports.csv", fetched: "2026-12-07" },
    airports,
  };
}
```

`src/schema.test.ts`:

```ts
test("the airports table validates, and a malformed airport does not", () => {
  const schemas = createSchemaValidator();
  assert.deepEqual(schemas.validateFile("airports", airportsFile()), []);
  assert.notDeepEqual(schemas.validateFile("airports", airportsFile([{ ...TEST_AIRPORTS[0], country: "jpn" }])), []);
  assert.notDeepEqual(schemas.validateFile("airports", airportsFile([{ ...TEST_AIRPORTS[0], lat: 91 }])), []);
  assert.notDeepEqual(schemas.validateFile("airports", airportsFile([{ ...TEST_AIRPORTS[0], iata: "hnd" }])), []);
});
```

`src/validate.test.ts`:

```ts
test("the airports table must be sorted by code with each code once", () => {
  const world = smallWorld();
  world["global/geo/airports"] = airportsFile();
  assert.deepEqual(validate(writeData(world)), []);
  world["global/geo/airports"] = airportsFile([TEST_AIRPORTS[1], TEST_AIRPORTS[0]]);
  assert.match(validate(writeData(world)).map((i) => i.message).join("\n"), /sorted/);
  world["global/geo/airports"] = airportsFile([TEST_AIRPORTS[0], TEST_AIRPORTS[0]]);
  assert.match(validate(writeData(world)).map((i) => i.message).join("\n"), /more than once/);
});
```

`pipelines/airports/ourairports.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, toAirports } from "./ourairports.js";

const HEADER = "id,ident,type,name,latitude_deg,longitude_deg,elevation_ft,continent,iso_country,iso_region,municipality,scheduled_service,gps_code,iata_code,local_code,home_link,wikipedia_link,keywords";

test("parseCsv reads quoted commas and doubled quotes", () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e"""\r\n1,2,3\n'), [["a", "b, c", 'd "e"'], ["1", "2", "3"]]);
});

test("toAirports keeps scheduled large and medium airports with IATA codes, sorted by code", () => {
  const csv = [
    HEADER,
    '2,KSFO,large_airport,"San Francisco International Airport",37.61899948120117,-122.375,13,NA,US,US-CA,"San Francisco, CA",yes,KSFO,SFO,SFO,,,',
    '1,RJTT,large_airport,"Tokyo Haneda International Airport",35.552299,139.779999,35,AS,JP,JP-13,Tokyo,yes,RJTT,HND,,,,',
    "3,XXXX,small_airport,Tiny Strip,1,1,0,NA,US,US-CA,Nowhere,yes,,TNY,,,,",
    "4,YYYY,medium_airport,No Service,1,1,0,NA,US,US-CA,Nowhere,no,,NSV,,,,",
    "5,ZZZZ,medium_airport,No Code,1,1,0,NA,US,US-CA,Nowhere,yes,,,,,,",
  ].join("\n");
  assert.deepEqual(toAirports(parseCsv(csv)), [
    { iata: "HND", name: "Tokyo Haneda International Airport", country: "JP", region: "JP-13", lat: 35.5523, lon: 139.78 },
    { iata: "SFO", name: "San Francisco International Airport", country: "US", region: "US-CA", lat: 37.619, lon: -122.375 },
  ]);
});

test("when two airports share a code, the large one wins", () => {
  const csv = [
    HEADER,
    "1,AAAA,medium_airport,Old Field,1,1,0,NA,US,US-CA,X,yes,,ABC,,,,",
    "2,BBBB,large_airport,New Field,2,2,0,NA,US,US-CA,X,yes,,ABC,,,,",
  ].join("\n");
  assert.deepEqual(toAirports(parseCsv(csv)).map((a) => a.name), ["New Field"]);
});

test("a CSV without the expected columns fails with the column's name", () => {
  assert.throws(() => toAirports(parseCsv("id,name\n1,x\n")), /iata_code/);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/schema.test.ts src/validate.test.ts pipelines/airports/ourairports.test.ts`
Expected: FAIL (`Schema airports.schema.json not found` / unknown kind / module not found).

- [ ] **Step 3: Write the schema**

`schema/v0/airports.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/airports.schema.json",
  "type": "object",
  "required": ["$schema", "id", "source", "airports"],
  "properties": {
    "$schema": { "const": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/airports.schema.json" },
    "id": { "const": "global/geo/airports" },
    "source": {
      "type": "object",
      "required": ["url", "fetched"],
      "properties": { "url": { "type": "string", "format": "uri" }, "fetched": { "$ref": "common.schema.json#/$defs/fullDate" } },
      "additionalProperties": false
    },
    "airports": {
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "required": ["iata", "name", "country", "region", "lat", "lon"],
        "properties": {
          "iata": { "type": "string", "pattern": "^[A-Z0-9]{3}$" },
          "name": { "type": "string", "minLength": 1 },
          "country": { "type": "string", "pattern": "^[A-Z]{2}$" },
          "region": { "type": "string", "pattern": "^[A-Z]{2}-[A-Z0-9-]{1,6}$" },
          "lat": { "type": "number", "minimum": -90, "maximum": 90 },
          "lon": { "type": "number", "minimum": -180, "maximum": 180 }
        },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}
```

- [ ] **Step 4: Register the kind and the check**

`src/kinds.ts`: add `"airports"` to the `Kind` union, `geo: "airports"` to `KIND_BY_FOLDER`, and `export const AIRPORTS_ID = "global/geo/airports";`. Do not add it to `TIMELINE_KINDS`.

`src/schema.ts`: add `airports: "airports.schema.json"` to `FILE_SCHEMA` (no state schema).

`src/checks.ts`: add `case "airports": break;` to `refsOf`, and:

```ts
export function checkAirports(dataset: Dataset): Issue[] {
  const entity = dataset.entities.get(AIRPORTS_ID);
  if (!entity) return [];
  const codes = (entity.json as { airports: { iata: string }[] }).airports.map((a) => a.iata);
  const issues: Issue[] = [];
  const seen = new Set<string>();
  codes.forEach((code, i) => {
    if (seen.has(code)) issues.push({ file: entity.file, message: `airport ${code} is listed more than once` });
    seen.add(code);
    if (i > 0 && codes[i - 1] > code) issues.push({ file: entity.file, message: `airports must be sorted by code; ${code} comes after ${codes[i - 1]}` });
  });
  return issues;
}
```

(import `AIRPORTS_ID` from `./kinds.js`). `src/validate.ts`: add `...checkAirports(checked)` to the issues pushed after `checkRuleCards`.

- [ ] **Step 5: Write the OurAirports reader**

`pipelines/airports/ourairports.ts`:

```ts
export const OURAIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv";

export interface AirportRow {
  iata: string;
  name: string;
  country: string;
  region: string;
  lat: number;
  lon: number;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const RANK: Record<string, number> = { large_airport: 2, medium_airport: 1 };
const round4 = (n: number): number => Math.round(n * 10000) / 10000;

export function toAirports(rows: string[][]): AirportRow[] {
  const [header, ...body] = rows;
  const col = (name: string): number => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`airports.csv has no "${name}" column`);
    return index;
  };
  const c = {
    iata: col("iata_code"),
    type: col("type"),
    name: col("name"),
    lat: col("latitude_deg"),
    lon: col("longitude_deg"),
    country: col("iso_country"),
    region: col("iso_region"),
    scheduled: col("scheduled_service"),
  };
  const best = new Map<string, { row: AirportRow; rank: number }>();
  for (const r of body) {
    if (r.length < header.length) continue;
    const iata = r[c.iata].trim().toUpperCase();
    const rank = RANK[r[c.type]] ?? 0;
    if (rank === 0 || r[c.scheduled] !== "yes" || !/^[A-Z0-9]{3}$/.test(iata) || !/^[A-Z]{2}$/.test(r[c.country])) continue;
    const row = { iata, name: r[c.name].trim(), country: r[c.country], region: r[c.region], lat: round4(Number(r[c.lat])), lon: round4(Number(r[c.lon])) };
    const held = best.get(iata);
    if (!held || rank > held.rank) best.set(iata, { row, rank });
  }
  return [...best.values()].map((b) => b.row).sort((a, b) => a.iata.localeCompare(b.iata));
}
```

`scripts/airports.ts`:

```ts
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { formatJson } from "../src/canonical.js";
import { AIRPORTS_ID } from "../src/kinds.js";
import { SCHEMA_BASE } from "../src/schema.js";
import { OURAIRPORTS_URL, parseCsv, toAirports } from "../pipelines/airports/ourairports.js";
import { USER_AGENT } from "../pipelines/fetch/http.js";

const response = await fetch(OURAIRPORTS_URL, { headers: { "user-agent": USER_AGENT } });
if (response.status !== 200) throw new Error(`${OURAIRPORTS_URL} returned HTTP ${response.status}`);
const airports = toAirports(parseCsv(await response.text()));
if (airports.length < 3000) throw new Error(`Only ${airports.length} airports parsed; the CSV format may have changed`);
const path = join(import.meta.dirname, "..", "data", `${AIRPORTS_ID}.json`);
mkdirSync(dirname(path), { recursive: true });
const fetched = new Date().toISOString().slice(0, 10);
writeFileSync(path, formatJson({ $schema: `${SCHEMA_BASE}airports.schema.json`, id: AIRPORTS_ID, source: { url: OURAIRPORTS_URL, fetched }, airports }));
console.log(`Wrote ${airports.length} airports to data/${AIRPORTS_ID}.json`);
```

`package.json` scripts: `"airports": "tsx scripts/airports.ts"`. `README.md`: in the data credits (or a new "Credits" line if none exists), add "Airports: [OurAirports](https://ourairports.com/data/) (public domain)."

- [ ] **Step 6: Run the tests**

Run: `npx tsx --test src/schema.test.ts src/validate.test.ts pipelines/airports/ourairports.test.ts`
Expected: PASS.

- [ ] **Step 7: Generate the real table**

Run: `npm run airports && npm run validate`
Expected: "Wrote N airports" with N between 3,000 and 6,000; "All data is valid." Spot-check: `node -e 'const a=require("./data/global/geo/airports.json").airports; console.log(a.find(x=>x.iata==="HND"), a.find(x=>x.iata==="HNL"))'` shows JP-13 and US-HI.

- [ ] **Step 8: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`
Expected: all pass.

```bash
git add schema/v0/airports.schema.json src pipelines/airports scripts/airports.ts package.json README.md data/global/geo/airports.json
git commit -m "feat(geo): add the airports table from OurAirports

Award charts price by zone and distance, so open-points needs airport
countries, regions and coordinates. The table is generated from
OurAirports (public domain) and refreshed by hand with npm run airports."
```

---

### Task 2: The `award-chart` and `hotel-chart` kinds and schemas

**Files:**
- Create: `schema/v0/award-chart.schema.json`, `schema/v0/award-chart.state.schema.json`, `schema/v0/hotel-chart.schema.json`, `schema/v0/hotel-chart.state.schema.json`
- Modify: `src/kinds.ts`, `src/schema.ts`, `src/checks.ts`, `src/test-fixtures.ts`
- Modify: `docs/superpowers/specs/2026-12-07-open-points-award-charts-design.md` (the refinements in Global Constraints), `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§3 folder list, §4.4 entries)
- Test: `src/schema.test.ts`, `src/validate.test.ts`

**Interfaces:**
- Consumes: `airportsFile()` (Task 1).
- Produces: kinds `"award-chart"` (folder `award-charts`) and `"hotel-chart"` (folder `hotel-charts`), both in `TIMELINE_KINDS`; fixtures `awardChartState(overrides)` (chart for `global/programs/xa-miles` with zones `home` [US minus US-HI], `hawaii` [US-HI], `asia` [JP, KR]; a `partners` table with home↔asia bands 0–6000 and 6000+, home↔hawaii, asia↔asia; an `own` table with home↔asia), `hotelChartState(overrides)` (for `global/programs/hotel-points`), and `chartWorld()` = `smallWorld()` + airports + both charts.

- [ ] **Step 1: Write the failing tests**

`src/test-fixtures.ts`, add:

```ts
export function awardChartState(overrides: Record<string, unknown> = {}) {
  const zone = (countries: string[], regions: string[] = [], regionsExclude: string[] = []) => ({ countries, regions, regions_exclude: regionsExclude, airports_include: [], airports_exclude: [] });
  return {
    program: "global/programs/xa-miles",
    pricing: "chart",
    one_way: "allowed",
    zones: { home: zone(["US"], [], ["US-HI"]), hawaii: zone([], ["US-HI"]), asia: zone(["JP", "KR"]) },
    tables: [
      {
        carriers: "partners",
        trip: "one-way",
        season: null,
        rows: [
          { from: "home", to: "asia", symmetric: true, distance: { min: 0, max: 6000 }, prices: { economy: 35000, premium: null, business: 75000, first: "none" } },
          { from: "home", to: "asia", symmetric: true, distance: { min: 6000, max: null }, prices: { economy: 45000, premium: null, business: 87500, first: "none" } },
          { from: "home", to: "hawaii", symmetric: true, distance: null, prices: { economy: 15000, premium: null, business: 30000, first: "none" } },
          { from: "asia", to: "asia", symmetric: true, distance: null, prices: { economy: 10000, premium: null, business: 25000, first: "none" } },
        ],
      },
      {
        carriers: "own",
        trip: "one-way",
        season: null,
        rows: [{ from: "home", to: "asia", symmetric: true, distance: null, prices: { economy: 30000, premium: 50000, business: 70000, first: 110000 } }],
      },
    ],
    distance_basis: "trip",
    seasons: null,
    surcharges: { default: "low", by_carrier: { "global/carriers/xb": { level: "high", typical_usd: 450 } } },
    dynamic: null,
    notes: { stopovers: "One stopover for 5,000 points", open_jaw: null, mixed_cabin: null },
    ...overrides,
  };
}

export function hotelChartState(overrides: Record<string, unknown> = {}) {
  return {
    program: "global/programs/hotel-points",
    pricing: "chart",
    categories: { "1": { "off-peak": 3500, standard: 5000, peak: 6500 }, "2": { "off-peak": 6500, standard: 8000, peak: null } },
    dynamic: null,
    notes: { free_night: null, other: null },
    ...overrides,
  };
}

export function chartWorld(): Record<string, unknown> {
  const world = smallWorld();
  world["global/geo/airports"] = airportsFile();
  world["global/award-charts/xa-miles"] = timeline("award-chart", "global/award-charts/xa-miles", awardChartState());
  world["global/hotel-charts/hotel-points"] = timeline("hotel-chart", "global/hotel-charts/hotel-points", hotelChartState());
  return world;
}
```

`src/schema.test.ts`:

```ts
const NO_TABLES = { zones: null, tables: null, seasons: null, distance_basis: null };

test("award charts validate in each pricing mode", () => {
  const schemas = createSchemaValidator();
  const cases = [
    awardChartState(),
    awardChartState({ ...NO_TABLES, pricing: "dynamic", dynamic: { floor: { economy: 5000, premium: null, business: 20000, first: null }, cap: null } }),
    awardChartState({ ...NO_TABLES, pricing: "unknown", one_way: null }),
    awardChartState({ seasons: { peak: [{ start: "2027-03-14", end: "2027-04-06" }] } }),
    awardChartState({ zones: null, tables: [{ carriers: { carriers: ["global/carriers/xb"] }, trip: "round-trip", season: null, rows: [{ from: null, to: null, symmetric: true, distance: { min: 0, max: 650 }, prices: { economy: 7500, premium: null, business: 15000, first: null } }] }], distance_basis: "segment" }),
  ];
  for (const state of cases) assert.deepEqual(schemas.validateState("award-chart", state), [], JSON.stringify(state));
});

test("award charts reject tables outside chart pricing, bad prices and bad codes", () => {
  const schemas = createSchemaValidator();
  const invalid = (state: unknown) => assert.notDeepEqual(schemas.validateState("award-chart", state), [], JSON.stringify(state));
  invalid(awardChartState({ pricing: "dynamic" }));
  invalid(awardChartState({ ...NO_TABLES, pricing: "unknown", dynamic: { floor: null, cap: null } }));
  invalid(awardChartState({ distance_basis: null }));
  const negative = awardChartState();
  (negative.tables as any)[0].rows[0].prices.business = -5;
  invalid(negative);
  invalid(awardChartState({ zones: { home: { countries: ["usa"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] } } }));
  invalid(awardChartState({ surcharges: { default: "medium", by_carrier: {} } }));
});

test("hotel charts validate, with categories only when priced by chart", () => {
  const schemas = createSchemaValidator();
  assert.deepEqual(schemas.validateState("hotel-chart", hotelChartState()), []);
  assert.deepEqual(schemas.validateState("hotel-chart", hotelChartState({ pricing: "dynamic", categories: null, dynamic: { floor: 5000, cap: 120000 } })), []);
  assert.notDeepEqual(schemas.validateState("hotel-chart", hotelChartState({ pricing: "dynamic" })), []);
  assert.notDeepEqual(schemas.validateState("hotel-chart", hotelChartState({ categories: { "1": { standard: 0 } } })), []);
});
```

`src/validate.test.ts`:

```ts
test("chart files in data/global/award-charts and hotel-charts load and validate", () => {
  assert.deepEqual(validate(writeData(chartWorld())), []);
  const world = chartWorld();
  world["global/award-charts/xa-miles"] = timeline("award-chart", "global/award-charts/xa-miles", awardChartState({ pricing: "maybe" }));
  assert.match(validate(writeData(world)).map((i) => i.message).join("\n"), /pricing/);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/schema.test.ts src/validate.test.ts`
Expected: FAIL (unknown kind `award-chart` / schema not found).

- [ ] **Step 3: Write the schemas**

`schema/v0/award-chart.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/award-chart.schema.json",
  "$ref": "timeline.schema.json",
  "properties": {
    "$schema": { "const": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/award-chart.schema.json" },
    "initial": { "properties": { "state": { "$ref": "award-chart.state.schema.json" } } }
  }
}
```

`schema/v0/hotel-chart.schema.json`: the same with `hotel-chart` in place of `award-chart`.

`schema/v0/award-chart.state.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/award-chart.state.schema.json",
  "type": "object",
  "required": ["program", "pricing", "one_way", "zones", "tables", "distance_basis", "seasons", "surcharges", "dynamic", "notes"],
  "properties": {
    "program": { "$ref": "common.schema.json#/$defs/id" },
    "pricing": { "enum": ["chart", "dynamic", "unknown"] },
    "one_way": { "enum": ["allowed", "half-round-trip", "not-allowed", null] },
    "zones": {
      "anyOf": [
        { "type": "object", "minProperties": 1, "propertyNames": { "$ref": "common.schema.json#/$defs/slug" }, "additionalProperties": { "$ref": "#/$defs/zone" } },
        { "type": "null" }
      ]
    },
    "tables": { "anyOf": [{ "type": "array", "minItems": 1, "items": { "$ref": "#/$defs/table" } }, { "type": "null" }] },
    "distance_basis": { "enum": ["trip", "segment", null] },
    "seasons": {
      "anyOf": [
        { "type": "object", "minProperties": 1, "propertyNames": { "$ref": "common.schema.json#/$defs/slug" }, "additionalProperties": { "type": "array", "minItems": 1, "items": { "$ref": "#/$defs/dateRange" } } },
        { "type": "null" }
      ]
    },
    "surcharges": {
      "type": "object",
      "required": ["default", "by_carrier"],
      "properties": {
        "default": { "$ref": "#/$defs/level" },
        "by_carrier": {
          "type": "object",
          "propertyNames": { "$ref": "common.schema.json#/$defs/id" },
          "additionalProperties": {
            "type": "object",
            "required": ["level", "typical_usd"],
            "properties": { "level": { "$ref": "#/$defs/level" }, "typical_usd": { "anyOf": [{ "type": "integer", "minimum": 0 }, { "type": "null" }] } },
            "additionalProperties": false
          }
        }
      },
      "additionalProperties": false
    },
    "dynamic": {
      "anyOf": [
        { "type": "object", "required": ["floor", "cap"], "properties": { "floor": { "$ref": "#/$defs/pricesOrNull" }, "cap": { "$ref": "#/$defs/pricesOrNull" } }, "additionalProperties": false },
        { "type": "null" }
      ]
    },
    "notes": {
      "type": "object",
      "required": ["stopovers", "open_jaw", "mixed_cabin"],
      "properties": { "stopovers": { "type": ["string", "null"] }, "open_jaw": { "type": ["string", "null"] }, "mixed_cabin": { "type": ["string", "null"] } },
      "additionalProperties": false
    }
  },
  "additionalProperties": false,
  "allOf": [
    {
      "if": { "properties": { "pricing": { "const": "chart" } }, "required": ["pricing"] },
      "then": { "properties": { "tables": { "type": "array" }, "distance_basis": { "enum": ["trip", "segment"] }, "dynamic": { "type": "null" } } },
      "else": { "properties": { "zones": { "type": "null" }, "tables": { "type": "null" }, "seasons": { "type": "null" }, "distance_basis": { "type": "null" } } }
    },
    { "if": { "properties": { "pricing": { "const": "unknown" } }, "required": ["pricing"] }, "then": { "properties": { "dynamic": { "type": "null" } } } }
  ],
  "$defs": {
    "level": { "enum": ["none", "low", "high", null] },
    "dateRange": {
      "type": "object",
      "required": ["start", "end"],
      "properties": { "start": { "$ref": "common.schema.json#/$defs/fullDate" }, "end": { "$ref": "common.schema.json#/$defs/fullDate" } },
      "additionalProperties": false
    },
    "countries": { "type": "array", "items": { "type": "string", "pattern": "^[A-Z]{2}$" } },
    "regions": { "type": "array", "items": { "type": "string", "pattern": "^[A-Z]{2}-[A-Z0-9-]{1,6}$" } },
    "airports": { "type": "array", "items": { "type": "string", "pattern": "^[A-Z0-9]{3}$" } },
    "zone": {
      "type": "object",
      "required": ["countries", "regions", "regions_exclude", "airports_include", "airports_exclude"],
      "properties": {
        "countries": { "$ref": "#/$defs/countries" },
        "regions": { "$ref": "#/$defs/regions" },
        "regions_exclude": { "$ref": "#/$defs/regions" },
        "airports_include": { "$ref": "#/$defs/airports" },
        "airports_exclude": { "$ref": "#/$defs/airports" }
      },
      "additionalProperties": false
    },
    "price": { "anyOf": [{ "type": "integer", "minimum": 1 }, { "type": "null" }, { "const": "none" }] },
    "prices": {
      "type": "object",
      "required": ["economy", "premium", "business", "first"],
      "properties": { "economy": { "$ref": "#/$defs/price" }, "premium": { "$ref": "#/$defs/price" }, "business": { "$ref": "#/$defs/price" }, "first": { "$ref": "#/$defs/price" } },
      "additionalProperties": false
    },
    "pricesOrNull": { "anyOf": [{ "$ref": "#/$defs/prices" }, { "type": "null" }] },
    "carrierSet": {
      "anyOf": [
        { "enum": ["own", "partners", "all"] },
        { "type": "object", "required": ["carriers"], "properties": { "carriers": { "type": "array", "minItems": 1, "items": { "$ref": "common.schema.json#/$defs/id" } } }, "additionalProperties": false }
      ]
    },
    "band": {
      "type": "object",
      "required": ["min", "max"],
      "properties": { "min": { "type": "integer", "minimum": 0 }, "max": { "anyOf": [{ "type": "integer", "minimum": 1 }, { "type": "null" }] } },
      "additionalProperties": false
    },
    "row": {
      "type": "object",
      "required": ["from", "to", "symmetric", "distance", "prices"],
      "properties": {
        "from": { "anyOf": [{ "$ref": "common.schema.json#/$defs/slug" }, { "type": "null" }] },
        "to": { "anyOf": [{ "$ref": "common.schema.json#/$defs/slug" }, { "type": "null" }] },
        "symmetric": { "type": "boolean" },
        "distance": { "anyOf": [{ "$ref": "#/$defs/band" }, { "type": "null" }] },
        "prices": { "$ref": "#/$defs/prices" }
      },
      "additionalProperties": false
    },
    "table": {
      "type": "object",
      "required": ["carriers", "trip", "season", "rows"],
      "properties": {
        "carriers": { "$ref": "#/$defs/carrierSet" },
        "trip": { "enum": ["one-way", "round-trip"] },
        "season": { "anyOf": [{ "$ref": "common.schema.json#/$defs/slug" }, { "type": "null" }] },
        "rows": { "type": "array", "minItems": 1, "items": { "$ref": "#/$defs/row" } }
      },
      "additionalProperties": false
    }
  }
}
```

`schema/v0/hotel-chart.state.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/hotel-chart.state.schema.json",
  "type": "object",
  "required": ["program", "pricing", "categories", "dynamic", "notes"],
  "properties": {
    "program": { "$ref": "common.schema.json#/$defs/id" },
    "pricing": { "enum": ["chart", "dynamic", "unknown"] },
    "categories": {
      "anyOf": [
        {
          "type": "object",
          "minProperties": 1,
          "propertyNames": { "type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9 .-]*$" },
          "additionalProperties": {
            "type": "object",
            "minProperties": 1,
            "propertyNames": { "$ref": "common.schema.json#/$defs/slug" },
            "additionalProperties": { "anyOf": [{ "type": "integer", "minimum": 1 }, { "type": "null" }] }
          }
        },
        { "type": "null" }
      ]
    },
    "dynamic": {
      "anyOf": [
        {
          "type": "object",
          "required": ["floor", "cap"],
          "properties": { "floor": { "anyOf": [{ "type": "integer", "minimum": 1 }, { "type": "null" }] }, "cap": { "anyOf": [{ "type": "integer", "minimum": 1 }, { "type": "null" }] } },
          "additionalProperties": false
        },
        { "type": "null" }
      ]
    },
    "notes": {
      "type": "object",
      "required": ["free_night", "other"],
      "properties": { "free_night": { "type": ["string", "null"] }, "other": { "type": ["string", "null"] } },
      "additionalProperties": false
    }
  },
  "additionalProperties": false,
  "allOf": [
    {
      "if": { "properties": { "pricing": { "const": "chart" } }, "required": ["pricing"] },
      "then": { "properties": { "categories": { "type": "object" }, "dynamic": { "type": "null" } } },
      "else": { "properties": { "categories": { "type": "null" } } }
    },
    { "if": { "properties": { "pricing": { "const": "unknown" } }, "required": ["pricing"] }, "then": { "properties": { "dynamic": { "type": "null" } } } }
  ]
}
```

- [ ] **Step 4: Register the kinds**

`src/kinds.ts`: add `"award-chart" | "hotel-chart"` to `Kind`; `"award-charts": "award-chart"` and `"hotel-charts": "hotel-chart"` to `KIND_BY_FOLDER`; both to `TIMELINE_KINDS`.
`src/schema.ts`: add both to `FILE_SCHEMA` (`award-chart.schema.json`, `hotel-chart.schema.json`) and `STATE_SCHEMA` (`award-chart.state.schema.json`, `hotel-chart.state.schema.json`).
`src/checks.ts` `refsOf`: add `case "award-chart": break;` and `case "hotel-chart": break;` for now (Task 4 fills them).

- [ ] **Step 5: Update the specs**

In the award-charts spec: add the "Spec refinements adopted here" list from this plan's Global Constraints as a new §11 "Refinements during planning", change §3.1's `distance` row to "`null`, or a band `{ min, max }` … `max` may be `null` for 'and over'", and rewrite §7.3 so a changed official page opens a watcher issue and the event PR comes from `npm run charts`. In the v1 spec: add `award-charts/`, `hotel-charts/` and `geo/airports.json` to the §3 folder list, and §4.4 bullets: "**award-chart** / **hotel-chart**: a program's published award prices; see `2026-12-07-open-points-award-charts-design.md`" and "**geo/airports.json**: the airports table (OurAirports), not a timeline".

- [ ] **Step 6: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`
Expected: all pass.

```bash
git add schema/v0 src docs
git commit -m "feat(schema): add award-chart and hotel-chart kinds

A chart is a timeline per program: zones, priced rows per carrier set,
trip unit and season, surcharge levels and notes for airlines; category
and season prices for hotels. Dynamic and unknown programs carry no
tables."
```

---

### Task 3: Geography helpers

**Files:**
- Create: `src/geo.ts`, `src/geo.test.ts`

**Interfaces:**
- Consumes: `AIRPORTS_ID` (Task 1), `TEST_AIRPORTS`, `chartWorld()` (Task 2).
- Produces:
  - `interface Airport { iata: string; name: string; country: string; region: string; lat: number; lon: number }`
  - `interface Zone { countries: string[]; regions: string[]; regions_exclude: string[]; airports_include: string[]; airports_exclude: string[] }`
  - `airportIndex(dataset: Dataset): Map<string, Airport>` (empty when there is no airports table)
  - `inZone(airport: Airport, zone: Zone): boolean`
  - `zonesOf(airport: Airport, zones: Record<string, Zone>): string[]` (sorted slugs)
  - `distanceMiles(a: Airport, b: Airport): number` (integer)

- [ ] **Step 1: Write the failing tests**

`src/geo.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDataset } from "./dataset.js";
import { airportIndex, distanceMiles, inZone, zonesOf, type Airport, type Zone } from "./geo.js";
import { chartWorld, smallWorld, TEST_AIRPORTS, writeData } from "./test-fixtures.js";

const at = (code: string): Airport => {
  const found = TEST_AIRPORTS.find((a) => a.iata === code);
  if (!found) throw new Error(code);
  return found;
};
const zone = (over: Partial<Zone>): Zone => ({ countries: [], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [], ...over });

test("JFK to London Heathrow is about 3,451 miles, the same both ways", () => {
  const d = distanceMiles(at("JFK"), at("LHR"));
  assert.ok(d >= 3440 && d <= 3460, String(d));
  assert.equal(distanceMiles(at("LHR"), at("JFK")), d);
  assert.equal(distanceMiles(at("SFO"), at("SFO")), 0);
  assert.ok(Number.isInteger(d));
});

test("a region beats its country", () => {
  const mainland = zone({ countries: ["US"], regions_exclude: ["US-HI"] });
  assert.equal(inZone(at("SFO"), mainland), true);
  assert.equal(inZone(at("HNL"), mainland), false);
  assert.equal(inZone(at("HNL"), zone({ regions: ["US-HI"] })), true);
  assert.equal(inZone(at("LPA"), zone({ countries: ["ES"], regions_exclude: ["ES-CN"] })), false);
  assert.equal(inZone(at("MAD"), zone({ countries: ["ES"], regions_exclude: ["ES-CN"] })), true);
});

test("an airport rule beats its region and country", () => {
  assert.equal(inZone(at("HNL"), zone({ countries: ["US"], regions_exclude: ["US-HI"], airports_include: ["HNL"] })), true);
  assert.equal(inZone(at("NRT"), zone({ countries: ["JP"], airports_exclude: ["NRT"] })), false);
  assert.equal(inZone(at("HNL"), zone({ regions: ["US-HI"], airports_exclude: ["HNL"] })), false);
});

test("zonesOf lists every zone an airport is in, sorted", () => {
  const zones = { b: zone({ countries: ["JP"] }), a: zone({ regions: ["JP-13"] }), c: zone({ countries: ["KR"] }) };
  assert.deepEqual(zonesOf(at("HND"), zones), ["a", "b"]);
  assert.deepEqual(zonesOf(at("LHR"), zones), []);
});

test("airportIndex reads the airports table, and is empty without one", () => {
  const index = airportIndex(loadDataset(writeData(chartWorld())).dataset);
  assert.equal(index.get("HND")?.region, "JP-13");
  assert.equal(airportIndex(loadDataset(writeData(smallWorld())).dataset).size, 0);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/geo.test.ts`
Expected: FAIL (cannot find module `./geo.js`).

- [ ] **Step 3: Implement**

`src/geo.ts`:

```ts
import type { Dataset } from "./dataset.js";
import { AIRPORTS_ID } from "./kinds.js";

export interface Airport {
  iata: string;
  name: string;
  country: string;
  region: string;
  lat: number;
  lon: number;
}

export interface Zone {
  countries: string[];
  regions: string[];
  regions_exclude: string[];
  airports_include: string[];
  airports_exclude: string[];
}

const EARTH_RADIUS_MILES = 3958.8;

export function airportIndex(dataset: Dataset): Map<string, Airport> {
  const file = dataset.entities.get(AIRPORTS_ID)?.json as { airports?: Airport[] } | undefined;
  return new Map((file?.airports ?? []).map((a) => [a.iata, a]));
}

export function inZone(airport: Airport, zone: Zone): boolean {
  if (zone.airports_include.includes(airport.iata)) return true;
  if (zone.airports_exclude.includes(airport.iata)) return false;
  if (zone.regions.includes(airport.region)) return true;
  if (zone.regions_exclude.includes(airport.region)) return false;
  return zone.countries.includes(airport.country);
}

export function zonesOf(airport: Airport, zones: Record<string, Zone>): string[] {
  return Object.keys(zones)
    .filter((slug) => inZone(airport, zones[slug]))
    .sort();
}

export function distanceMiles(a: Airport, b: Airport): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(h)));
}
```

- [ ] **Step 4: Run the tests**

Run: `npx tsx --test src/geo.test.ts`
Expected: PASS.

- [ ] **Step 5: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add src/geo.ts src/geo.test.ts
git commit -m "feat(geo): zone membership and great-circle distance

An airport rule beats a region rule, which beats a country rule, so
charts can carve Hawaii out of the US or the Canaries out of Spain."
```

---

### Task 4: Reference checks for charts

**Files:**
- Create: `src/chart-checks.ts`
- Modify: `src/checks.ts` (export `statesOf`; fill `refsOf` for both chart kinds), `src/validate.ts`
- Test: `src/validate.test.ts`

**Interfaces:**
- Consumes: `zonesOf`, `airportIndex`, `Zone` (Task 3); `chartWorld()`, `awardChartState`, `hotelChartState` (Task 2).
- Produces: `checkCharts(dataset: Dataset): Issue[]` in `src/chart-checks.ts`; `statesOf(entity)` exported from `src/checks.ts`.

- [ ] **Step 1: Write the failing tests**

`src/validate.test.ts` (import `awardChartState`, `hotelChartState`, `chartWorld`, `timeline` from the fixtures):

```ts
const AWARD = "global/award-charts/xa-miles";
const messagesFor = (world: Record<string, unknown>) => validate(writeData(world)).map((i) => i.message).join("\n");
const withChart = (state: Record<string, unknown>) => {
  const world = chartWorld();
  world[AWARD] = timeline("award-chart", AWARD, state);
  return world;
};
const chartRows = () => structuredClone(awardChartState().tables) as any[];

test("a chart's program must match its id and have the right type", () => {
  assert.match(messagesFor(withChart(awardChartState({ program: "global/programs/xc-miles" }))), /does not match/);
  const world = chartWorld();
  world["global/hotel-charts/xa-miles"] = timeline("hotel-chart", "global/hotel-charts/xa-miles", hotelChartState({ program: "global/programs/xa-miles" }));
  assert.match(messagesFor(world), /needs a hotel program/);
});

test("carrier ids in tables and surcharges must exist", () => {
  const tables = chartRows();
  tables[1].carriers = { carriers: ["global/carriers/zz"] };
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[1\]\.carriers\[0\] → "global\/carriers\/zz": no such carrier/);
  assert.match(messagesFor(withChart(awardChartState({ surcharges: { default: null, by_carrier: { "global/carriers/zz": { level: "high", typical_usd: null } } } }))), /no such carrier/);
});

test("rows must name zones the chart defines, and seasons it lists", () => {
  const tables = chartRows();
  tables[0].rows[2].to = "europe";
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /names zone "europe", which is not in zones/);
  const seasonal = chartRows();
  seasonal[0].season = "peak";
  assert.match(messagesFor(withChart(awardChartState({ tables: seasonal }))), /season "peak", which is not in seasons/);
});

test("overlapping distance bands for the same pair fail; reverse one-way rows don't", () => {
  const tables = chartRows();
  tables[0].rows[1].distance = { min: 5000, max: null };
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /same distances/);
  const reversed = chartRows();
  reversed[0].rows.push({ ...reversed[0].rows[2], from: "hawaii", to: "home", symmetric: false });
  assert.match(messagesFor(withChart(awardChartState({ tables: reversed }))), /same distances/);
  const oneWays = chartRows();
  oneWays[1].rows = [
    { ...oneWays[1].rows[0], symmetric: false },
    { ...oneWays[1].rows[0], from: "asia", to: "home", symmetric: false },
  ];
  assert.deepEqual(validate(writeData(withChart(awardChartState({ tables: oneWays })))), []);
});

test("an airport in two zones of one chart fails, naming the zones and the airport", () => {
  const state = awardChartState();
  (state.zones as any).home.regions_exclude = [];
  assert.match(messagesFor(withChart(state)), /zones "hawaii" and "home" both contain HNL/);
});

test("a season that ends before it starts fails", () => {
  const tables = chartRows();
  tables[0].season = "peak";
  assert.match(messagesFor(withChart(awardChartState({ tables, seasons: { peak: [{ start: "2027-04-06", end: "2027-03-14" }] } }))), /ends before it starts/);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/validate.test.ts`
Expected: FAIL (no such messages; the invalid worlds validate clean).

- [ ] **Step 3: Fill in the references**

`src/checks.ts`: export `statesOf` (change `function statesOf` to `export function statesOf`), and replace the two empty chart cases in `refsOf` with:

```ts
    case "award-chart": {
      add("program", state.program, "program");
      ((state.tables ?? []) as { carriers: unknown }[]).forEach((table, t) => {
        const listed = (table.carriers as { carriers?: unknown } | null)?.carriers;
        if (Array.isArray(listed)) listed.forEach((id, i) => add(`tables[${t}].carriers[${i}]`, id, "carrier"));
      });
      for (const id of keysOf((state.surcharges as { by_carrier?: unknown } | null)?.by_carrier)) add(`surcharges.by_carrier.${id}`, id, "carrier");
      break;
    }
    case "hotel-chart":
      add("program", state.program, "program");
      break;
```

- [ ] **Step 4: Write the chart checks**

`src/chart-checks.ts`:

```ts
import { statesOf } from "./checks.js";
import { stateOf, type Dataset, type Issue } from "./dataset.js";
import { airportIndex, zonesOf, type Airport, type Zone } from "./geo.js";

interface Band {
  min: number;
  max: number | null;
}
interface ChartRow {
  from: string | null;
  to: string | null;
  symmetric: boolean;
  distance: Band | null;
}
interface ChartTable {
  season: string | null;
  rows: ChartRow[];
}
interface ChartState {
  program: string;
  zones?: Record<string, Zone> | null;
  tables?: ChartTable[] | null;
  seasons?: Record<string, { start: string; end: string }[]> | null;
}

const slugOf = (id: string): string => id.slice(id.lastIndexOf("/") + 1);

const overlaps = (a: Band | null, b: Band | null): boolean =>
  Math.max(a?.min ?? 0, b?.min ?? 0) < Math.min(a?.max ?? Infinity, b?.max ?? Infinity);

const samePair = (a: ChartRow, b: ChartRow): boolean =>
  (a.from === b.from && a.to === b.to) || ((a.symmetric || b.symmetric) && a.from === b.to && a.to === b.from);

function checkTables(state: ChartState, report: (message: string) => void): void {
  const zones = state.zones ?? null;
  const zoneKeys = new Set(Object.keys(zones ?? {}));
  const seasonKeys = new Set(Object.keys(state.seasons ?? {}));
  for (const [key, ranges] of Object.entries(state.seasons ?? {})) {
    for (const range of ranges) if (range.start > range.end) report(`season "${key}" range ${range.start} → ${range.end} ends before it starts`);
  }
  (state.tables ?? []).forEach((table, t) => {
    if (table.season !== null && !seasonKeys.has(table.season)) report(`tables[${t}] uses season "${table.season}", which is not in seasons`);
    table.rows.forEach((row, r) => {
      for (const end of [row.from, row.to]) {
        if (zones === null && end !== null) report(`tables[${t}].rows[${r}] names zone "${end}" but the chart has no zones`);
        if (zones !== null && (end === null || !zoneKeys.has(end))) report(`tables[${t}].rows[${r}] names zone "${end}", which is not in zones`);
      }
      if (zones === null && row.distance === null) report(`tables[${t}].rows[${r}] has neither zones nor a distance band`);
      if (row.distance && row.distance.max !== null && row.distance.max <= row.distance.min) report(`tables[${t}].rows[${r}] distance band ${row.distance.min}–${row.distance.max} is empty`);
      for (let o = 0; o < r; o++) {
        if (samePair(row, table.rows[o]) && overlaps(row.distance, table.rows[o].distance)) {
          report(`tables[${t}].rows[${o}] and rows[${r}] both price ${row.from ?? "any"} → ${row.to ?? "any"} over the same distances`);
        }
      }
    });
  });
}

function checkZoneOverlap(zones: Record<string, Zone>, airports: Airport[], report: (message: string) => void): void {
  const clashes = new Map<string, string[]>();
  for (const airport of airports) {
    const found = zonesOf(airport, zones);
    if (found.length < 2) continue;
    const key = found.map((z) => `"${z}"`).join(" and ");
    clashes.set(key, [...(clashes.get(key) ?? []), airport.iata]);
  }
  for (const [pair, codes] of clashes) {
    const more = codes.length > 5 ? ` and ${codes.length - 5} more` : "";
    report(`zones ${pair} both contain ${codes.slice(0, 5).join(", ")}${more}`);
  }
}

export function checkCharts(dataset: Dataset): Issue[] {
  const issues: Issue[] = [];
  const airports = [...airportIndex(dataset).values()];
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "award-chart" && entity.kind !== "hotel-chart") continue;
    const seen = new Set<string>();
    const report = (message: string) => {
      if (seen.has(message)) return;
      seen.add(message);
      issues.push({ file: entity.file, message });
    };
    const expectedType = entity.kind === "award-chart" ? "airline" : "hotel";
    for (const state of statesOf(entity) as unknown as ChartState[]) {
      if (slugOf(state.program) !== slugOf(entity.id)) report(`program ${state.program} does not match the chart's id; expected global/programs/${slugOf(entity.id)}`);
      const program = dataset.entities.get(state.program);
      const type = program?.kind === "program" ? (stateOf(program) as { type?: string } | null)?.type : undefined;
      if (type !== undefined && type !== expectedType) report(`program ${state.program} is a ${type} program; a ${entity.kind} needs a ${expectedType} program`);
      if (entity.kind === "hotel-chart") continue;
      checkTables(state, report);
      if (state.zones) checkZoneOverlap(state.zones, airports, report);
    }
  }
  return issues;
}
```

`src/validate.ts`: import `checkCharts` from `./chart-checks.js` and add `...checkCharts(checked)` next to `checkAirports`.

- [ ] **Step 5: Run the tests**

Run: `npx tsx --test src/validate.test.ts src/checks.test.ts`
Expected: PASS.

- [ ] **Step 6: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add src
git commit -m "feat(validate): reference checks for award and hotel charts

A chart's program must match its id and type; rows must use the chart's
zones and seasons; bands for one pair may not overlap; and no airport may
fall in two zones of the same chart."
```

---

### Task 5: `awardPrice`: zones, distance, carriers and trip units

**Files:**
- Create: `src/awards.ts`, `src/awards.test.ts`, `src/award-fixtures.ts` (test helpers shared with Task 6; a helper module, not a test file, so importing it doesn't rerun tests)
- Modify: `src/routes.ts` (export `canBook`; `routes()` uses it)
- Test: `src/awards.test.ts`, `src/routes.test.ts` (unchanged, must still pass)

**Interfaces:**
- Consumes: `airportIndex`, `distanceMiles`, `zonesOf`, `Airport`, `Zone` (Task 3); `chartWorld()` (Task 2).
- Produces:
  - `canBook(dataset: Dataset, programId: string, carrierId: string, opts?: { asOf?: string }): boolean` in `src/routes.ts`
  - In `src/awards.ts`: `type Cabin = "economy" | "premium" | "business" | "first"`, `CABINS: readonly Cabin[]`, `type Price = number | null | "none"`, `type Prices = Record<Cabin, Price>`, `interface AwardChartState` (the §3.1 state), `interface Notes`, `interface AwardRequest { program: string; from: string; to: string; via?: string[]; cabin: Cabin; carrier: string; date?: string }`, `type AwardQuote` (the four statuses of spec §6.1), `awardPrice(dataset, request, opts?: { asOf?: string }): AwardQuote`, `provenance(entity, asOf): { verified: boolean; verified_as_of: string | null; sources: Source[] }`.
  - In this task `awardPrice` ignores `via`, `date` and `distance_basis: "segment"`, and uses only tables with `season: null`; Task 6 adds them.

- [ ] **Step 1: Write the failing tests**

`src/award-fixtures.ts`:

```ts
import { loadDataset, type Dataset } from "./dataset.js";
import { chartWorld, TEST_AIRPORTS, timeline, writeData } from "./test-fixtures.js";

export const XA = "global/programs/xa-miles";
export const AWARD = "global/award-charts/xa-miles";
export const carrier = (slug: string) => `global/carriers/${slug}`;
export const at = (code: string) => TEST_AIRPORTS.find((a) => a.iata === code)!;

export function datasetWith(mutate: (world: Record<string, any>) => void = () => {}): Dataset {
  const world = chartWorld();
  mutate(world);
  return loadDataset(writeData(world)).dataset;
}

export const setChart = (world: Record<string, any>, state: Record<string, unknown>) => {
  world[AWARD] = timeline("award-chart", AWARD, state);
};
```

`src/awards.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { at, carrier, datasetWith, setChart, XA } from "./award-fixtures.js";
import { awardPrice, type AwardRequest } from "./awards.js";
import type { Dataset } from "./dataset.js";
import { distanceMiles } from "./geo.js";
import { awardChartState } from "./test-fixtures.js";

const ask = (dataset: Dataset, over: Partial<AwardRequest> = {}) =>
  awardPrice(dataset, { program: XA, from: "SFO", to: "HND", cabin: "business", carrier: carrier("xb"), ...over }, { asOf: "2026-12-07" });

test("a partner business seat inside the first band prices from the partner table", () => {
  const quote = ask(datasetWith());
  assert.equal(quote.status, "priced");
  if (quote.status !== "priced") return;
  assert.equal(quote.points, 75000);
  assert.deepEqual(quote.zones, { from: "home", to: "asia" });
  assert.equal(quote.trip, "one-way");
  assert.equal(quote.halved, false);
  assert.equal(quote.distance, distanceMiles(at("SFO"), at("HND")));
  assert.equal(quote.near_band_edge, false);
  assert.deepEqual(quote.surcharges, { level: "high", typical_usd: 450 });
  assert.equal(quote.verified, true);
  assert.equal(quote.verified_as_of, "2026-11-30");
  assert.equal(quote.notes.stopovers, "One stopover for 5,000 points");
});

test("a symmetric row prices the reverse direction; an asymmetric one doesn't", () => {
  assert.equal((ask(datasetWith(), { from: "HND", to: "SFO" }) as { points: number }).points, 75000);
  const oneWay = awardChartState();
  (oneWay.tables as any)[0].rows[0].symmetric = false;
  const quote = ask(datasetWith((w) => setChart(w, oneWay)), { from: "HND", to: "SFO" });
  assert.equal(quote.status, "unknown");
  assert.equal(quote.status === "unknown" && quote.reason, "no-row");
});

test("a longer trip falls in the next distance band", () => {
  assert.equal((ask(datasetWith(), { from: "JFK" }) as { points: number }).points, 87500);
});

test("a distance within 1% of a band edge is flagged", () => {
  const d = distanceMiles(at("SFO"), at("HND"));
  const state = awardChartState();
  const rows = (state.tables as any)[0].rows;
  rows[0].distance = { min: 0, max: d + 10 };
  rows[1].distance = { min: d + 10, max: null };
  const quote = ask(datasetWith((w) => setChart(w, state)));
  assert.equal(quote.status === "priced" && quote.near_band_edge, true);
});

test("the program's own flights use the own table and the default surcharge", () => {
  const quote = ask(datasetWith(), { carrier: carrier("xa") });
  assert.equal(quote.status === "priced" && quote.points, 70000);
  assert.deepEqual(quote.status === "priced" && quote.surcharges, { level: "low", typical_usd: null });
});

test("a carrier the program can't book is not-bookable", () => {
  assert.deepEqual(ask(datasetWith(), { carrier: carrier("xc") }), { status: "not-bookable", program: XA, reason: "carrier" });
});

test('a "none" cabin is not-bookable and a null cabin is unknown', () => {
  assert.deepEqual(ask(datasetWith(), { cabin: "first" }), { status: "not-bookable", program: XA, reason: "cabin" });
  const quote = ask(datasetWith(), { cabin: "premium" });
  assert.equal(quote.status === "unknown" && quote.reason, "no-price");
});

test("an airport in no zone is unknown, naming the airport", () => {
  const quote = ask(datasetWith(), { to: "LHR" });
  assert.equal(quote.status, "unknown");
  assert.equal(quote.status === "unknown" && quote.reason, "no-zone");
  assert.match(quote.status === "unknown" ? quote.detail : "", /LHR/);
});

test("both airports in one zone use the intra-zone row", () => {
  assert.equal((ask(datasetWith(), { from: "ICN" }) as { points: number }).points, 25000);
});

test("airport codes are trimmed and upper-cased; an unknown code throws", () => {
  assert.equal((ask(datasetWith(), { from: " sfo" }) as { points: number }).points, 75000);
  assert.throws(() => ask(datasetWith(), { from: "XXX" }), /Unknown airport "XXX"/);
  assert.throws(() => ask(datasetWith(), { program: "global/programs/nope" }), /Unknown program/);
  assert.throws(() => ask(datasetWith(), { carrier: carrier("zz") }), /Unknown carrier/);
});

test("a program without a chart, or before its chart starts, is unknown", () => {
  const dataset = datasetWith();
  assert.equal(awardPrice(dataset, { program: "global/programs/xc-miles", from: "SFO", to: "HND", cabin: "business", carrier: carrier("xc") }).status, "unknown");
  const early = awardPrice(dataset, { program: XA, from: "SFO", to: "HND", cabin: "business", carrier: carrier("xb") }, { asOf: "2019-06-01" });
  assert.equal(early.status === "unknown" && early.reason, "no-chart");
});

test("a dynamic program returns its floor and cap for the cabin", () => {
  const state = awardChartState({ pricing: "dynamic", zones: null, tables: null, seasons: null, distance_basis: null, dynamic: { floor: { economy: 5000, premium: null, business: 20000, first: "none" }, cap: null } });
  const quote = ask(datasetWith((w) => setChart(w, state)));
  assert.equal(quote.status, "dynamic");
  assert.equal(quote.status === "dynamic" && quote.floor, 20000);
  assert.equal(quote.status === "dynamic" && quote.cap, null);
});

test("round-trip tables are halved when one-ways are allowed, else quoted round-trip", () => {
  const half = awardChartState({ one_way: "half-round-trip" });
  (half.tables as any)[0].trip = "round-trip";
  const halved = ask(datasetWith((w) => setChart(w, half)));
  assert.equal(halved.status === "priced" && halved.points, 37500);
  assert.equal(halved.status === "priced" && halved.halved, true);
  const roundOnly = awardChartState({ one_way: "not-allowed" });
  (roundOnly.tables as any)[0].trip = "round-trip";
  const round = ask(datasetWith((w) => setChart(w, roundOnly)));
  assert.equal(round.status === "priced" && round.points, 75000);
  assert.equal(round.status === "priced" && round.trip, "round-trip");
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/awards.test.ts`
Expected: FAIL (cannot find module `./awards.js`).

- [ ] **Step 3: Export `canBook` from routes**

`src/routes.ts`: add, above `routes()`:

```ts
export function canBook(dataset: Dataset, programId: string, carrierId: string, opts: { asOf?: string } = {}): boolean {
  const at = { asOf: opts.asOf, audience: "new" as const };
  const entity = dataset.entities.get(programId);
  const program = entity ? (stateOf(entity, at) as ProgramState | null) : null;
  if (!program || program.type !== "airline" || program.bookable === "none") return false;
  const targetSlug = slugOf(carrierId);
  const { include, exclude } = program.bookable;
  if (include && Object.hasOwn(include, targetSlug)) return true;
  if (exclude && Object.hasOwn(exclude, targetSlug)) return false;
  if (program.operator === carrierId) return true;
  if (program.bookable.default !== "alliance") return false;
  const operatorSlug = slugOf(program.operator);
  return [...dataset.entities.values()]
    .filter((e) => e.kind === "alliance")
    .map((e) => stateOf(e, at) as AllianceState | null)
    .some((a) => a !== null && Object.hasOwn(a.members, operatorSlug) && Object.hasOwn(a.members, targetSlug));
}
```

Inside `routes()`, delete the `canBook` closure and the now-unused `alliances` constant, and call `canBook(dataset, programId, toCarrier, { asOf: opts.asOf })` where the closure was called. Run `npx tsx --test src/routes.test.ts` — Expected: PASS (behavior unchanged).

- [ ] **Step 4: Implement `awardPrice`**

`src/awards.ts`:

```ts
import { stateOf, type Dataset, type Entity } from "./dataset.js";
import { toWindow } from "./dates.js";
import { airportIndex, distanceMiles, zonesOf, type Airport, type Zone } from "./geo.js";
import { isVerifiedAsOf, type Source, type Timeline } from "./replay.js";
import { canBook } from "./routes.js";

export type Cabin = "economy" | "premium" | "business" | "first";
export const CABINS: readonly Cabin[] = ["economy", "premium", "business", "first"];
export type Price = number | null | "none";
export type Prices = Record<Cabin, Price>;
export type Level = "none" | "low" | "high" | null;
export interface Band {
  min: number;
  max: number | null;
}
export interface Row {
  from: string | null;
  to: string | null;
  symmetric: boolean;
  distance: Band | null;
  prices: Prices;
}
export type CarrierSet = "own" | "partners" | "all" | { carriers: string[] };
export interface Table {
  carriers: CarrierSet;
  trip: "one-way" | "round-trip";
  season: string | null;
  rows: Row[];
}
export interface Notes {
  stopovers: string | null;
  open_jaw: string | null;
  mixed_cabin: string | null;
}
export interface AwardChartState {
  program: string;
  pricing: "chart" | "dynamic" | "unknown";
  one_way: "allowed" | "half-round-trip" | "not-allowed" | null;
  zones: Record<string, Zone> | null;
  tables: Table[] | null;
  distance_basis: "trip" | "segment" | null;
  seasons: Record<string, { start: string; end: string }[]> | null;
  surcharges: { default: Level; by_carrier: Record<string, { level: Level; typical_usd: number | null }> };
  dynamic: { floor: Prices | null; cap: Prices | null } | null;
  notes: Notes;
}

export interface AwardRequest {
  program: string;
  from: string;
  to: string;
  via?: string[];
  cabin: Cabin;
  carrier: string;
  date?: string;
}

export type AwardQuote =
  | {
      status: "priced";
      program: string;
      points: number | { min: number; max: number };
      trip: "one-way" | "round-trip";
      halved: boolean;
      zones: { from: string | null; to: string | null } | null;
      distance: number;
      near_band_edge: boolean;
      season: string | null;
      surcharges: { level: Level; typical_usd: number | null };
      verified: boolean;
      verified_as_of: string | null;
      sources: Source[];
      notes: Notes;
    }
  | { status: "dynamic"; program: string; floor: number | null; cap: number | null; verified: boolean; sources: Source[] }
  | { status: "not-bookable"; program: string; reason: "carrier" | "cabin" }
  | { status: "unknown"; program: string; reason: "no-chart" | "no-zone" | "no-row" | "no-price"; detail: string };

type TableResult =
  | { kind: "priced"; points: number; zones: { from: string | null; to: string | null } | null; nearEdge: boolean }
  | { kind: "none" }
  | { kind: "unknown"; reason: "no-zone" | "no-row" | "no-price"; detail: string };

const today = (): string => new Date().toISOString().slice(0, 10);
const slugOf = (id: string): string => id.slice(id.lastIndexOf("/") + 1);

export function provenance(entity: Entity, asOf: string): { verified: boolean; verified_as_of: string | null; sources: Source[] } {
  const timeline = entity.json as Timeline;
  const inForce = timeline.events.filter((e) => e.audience !== "existing" && toWindow(e.effective).end <= asOf);
  const sources = [...timeline.initial.sources, ...inForce.flatMap((e) => e.sources)];
  const primary = sources.filter((s) => s.type === "primary").map((s) => s.accessed).sort();
  return { verified: isVerifiedAsOf(timeline, asOf, "new"), verified_as_of: primary.at(-1) ?? null, sources };
}

function requireKind(dataset: Dataset, id: string, kind: string, label: string): void {
  if (dataset.entities.get(id)?.kind !== kind) throw new Error(`Unknown ${label} "${id}"`);
}

function airportsFor(dataset: Dataset, codes: string[]): Airport[] {
  const index = airportIndex(dataset);
  return codes.map((code) => {
    const airport = index.get(code.trim().toUpperCase());
    if (!airport) throw new Error(`Unknown airport "${code}"`);
    return airport;
  });
}

const matchesPair = (row: Row, from: string | null, to: string | null): boolean =>
  (row.from === from && row.to === to) || (row.symmetric && row.from === to && row.to === from);

const inBand = (band: Band | null, d: number): boolean => band === null || (d >= band.min && (band.max === null || d < band.max));

const nearBandEdge = (band: Band | null, d: number): boolean =>
  band !== null && ((band.min > 0 && Math.abs(d - band.min) <= d * 0.01) || (band.max !== null && Math.abs(band.max - d) <= d * 0.01));

function priceTable(state: AwardChartState, table: Table, legs: (readonly [Airport, Airport])[], tripDistance: number | null, cabin: Cabin): TableResult {
  let total = 0;
  let nearEdge = false;
  let zones: { from: string | null; to: string | null } | null = null;
  for (const [from, to] of legs) {
    const distance = tripDistance ?? distanceMiles(from, to);
    let zoneFrom: string | null = null;
    let zoneTo: string | null = null;
    if (state.zones) {
      zoneFrom = zonesOf(from, state.zones)[0] ?? null;
      zoneTo = zonesOf(to, state.zones)[0] ?? null;
      const missing = zoneFrom === null ? from : zoneTo === null ? to : null;
      if (missing) return { kind: "unknown", reason: "no-zone", detail: `${missing.iata} is in no zone of this chart` };
    }
    const label = `${zoneFrom ?? from.iata} → ${zoneTo ?? to.iata}`;
    const row = table.rows.find((r) => matchesPair(r, zoneFrom, zoneTo) && inBand(r.distance, distance));
    if (!row) return { kind: "unknown", reason: "no-row", detail: `no row for ${label} at ${distance} miles` };
    const price = row.prices[cabin];
    if (price === "none") return { kind: "none" };
    if (price === null) return { kind: "unknown", reason: "no-price", detail: `the ${cabin} price for ${label} is unknown` };
    total += price;
    nearEdge ||= nearBandEdge(row.distance, distance);
    zones = legs.length === 1 ? { from: zoneFrom, to: zoneTo } : null;
  }
  return { kind: "priced", points: total, zones, nearEdge };
}

function matchingTables(state: AwardChartState, carrier: string, own: boolean): Table[] {
  const all = state.tables ?? [];
  const listed = all.filter((t) => typeof t.carriers === "object" && t.carriers.carriers.includes(carrier));
  if (listed.length > 0) return listed;
  return all.filter((t) => t.carriers === "all" || t.carriers === (own ? "own" : "partners"));
}

function pickTables(state: AwardChartState, carrier: string, own: boolean): Table[] {
  return matchingTables(state, carrier, own).filter((t) => t.season === null);
}

function tripUnit(trip: Table["trip"], oneWay: AwardChartState["one_way"], points: number) {
  if (trip === "one-way") return { points, trip: "one-way" as const, halved: false };
  if (oneWay === "half-round-trip" || oneWay === "allowed") return { points: Math.ceil(points / 2), trip: "one-way" as const, halved: true };
  return { points, trip: "round-trip" as const, halved: false };
}

export function awardPrice(dataset: Dataset, request: AwardRequest, opts: { asOf?: string } = {}): AwardQuote {
  const asOf = opts.asOf ?? today();
  const { program, cabin, carrier } = request;
  requireKind(dataset, program, "program", "program");
  requireKind(dataset, carrier, "carrier", "carrier");
  const stops = airportsFor(dataset, [request.from, request.to]);

  const entity = dataset.entities.get(`global/award-charts/${slugOf(program)}`);
  const state = entity?.kind === "award-chart" ? (stateOf(entity, { asOf }) as AwardChartState | null) : null;
  if (!entity || !state || state.pricing === "unknown") {
    return { status: "unknown", program, reason: "no-chart", detail: state ? `${entity?.id} says pricing is unknown` : `no award chart for ${program} as of ${asOf}` };
  }
  if (!canBook(dataset, program, carrier, { asOf })) return { status: "not-bookable", program, reason: "carrier" };
  const prov = provenance(entity, asOf);
  if (state.pricing === "dynamic") {
    const pick = (prices: Prices | null | undefined) => {
      const value = prices?.[cabin];
      return typeof value === "number" ? value : null;
    };
    return { status: "dynamic", program, floor: pick(state.dynamic?.floor), cap: pick(state.dynamic?.cap), verified: prov.verified, sources: prov.sources };
  }

  const programState = stateOf(dataset.entities.get(program) as Entity, { asOf }) as { operator?: string } | null;
  const own = programState?.operator === carrier;
  const tables = pickTables(state, carrier, own);
  if (tables.length === 0) return { status: "unknown", program, reason: "no-row", detail: `no ${own ? "own-flight" : "partner"} table in ${entity.id}` };
  const distance = distanceMiles(stops[0], stops[1]);
  const table = tables[0];
  const result = priceTable(state, table, [[stops[0], stops[1]]], distance, cabin);
  if (result.kind === "none") return { status: "not-bookable", program, reason: "cabin" };
  if (result.kind === "unknown") return { status: "unknown", program, reason: result.reason, detail: result.detail };
  const unit = tripUnit(table.trip, state.one_way, result.points);
  return {
    status: "priced",
    program,
    ...unit,
    zones: result.zones,
    distance,
    near_band_edge: result.nearEdge,
    season: table.season,
    surcharges: state.surcharges.by_carrier[carrier] ?? { level: state.surcharges.default, typical_usd: null },
    verified: prov.verified,
    verified_as_of: prov.verified_as_of,
    sources: prov.sources,
    notes: state.notes,
  };
}
```

- [ ] **Step 5: Run the tests**

Run: `npx tsx --test src/awards.test.ts src/routes.test.ts`
Expected: PASS.

- [ ] **Step 6: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add src
git commit -m "feat(awards): price an award seat from a program's chart

awardPrice resolves both airports to the chart's zones, finds the row
for the pair and distance, and returns points with surcharges, notes and
verification, or says why it can't (dynamic, not bookable, unknown)."
```

---

### Task 6: Seasons, connections, chart history, `awardOptions` and `hotelPrice`

**Files:**
- Modify: `src/awards.ts`
- Test: `src/awards.test.ts`, create `src/awards-more.test.ts`

**Interfaces:**
- Consumes: everything from Task 5 (import `datasetWith`, `setChart`, `XA`, `AWARD`, `carrier`, `at` from `./award-fixtures.js`).
- Produces: `awardPrice` honoring `via`, `date`, seasons and `distance_basis: "segment"`; `awardOptions(dataset, request: Omit<AwardRequest, "program">, opts?): AwardQuote[]`; `interface HotelChartState`; `type HotelQuote`; `hotelPrice(dataset, request: { program: string; category: string; season?: string }, opts?): HotelQuote`.

- [ ] **Step 1: Write the failing tests**

`src/awards-more.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { awardOptions, awardPrice, hotelPrice } from "./awards.js";
import { at, AWARD, carrier, datasetWith, setChart, XA } from "./award-fixtures.js";
import { distanceMiles } from "./geo.js";
import { airlineProgramState, awardChartState, carrierState, event, hotelChartState, source, timeline } from "./test-fixtures.js";

const base = { program: XA, from: "SFO", to: "HND", cabin: "business" as const, carrier: carrier("xb") };
const points = (q: unknown) => (q as { points: unknown }).points;

function seasonal() {
  const state = awardChartState({ seasons: { peak: [{ start: "2027-03-14", end: "2027-04-06" }] } });
  const peak = structuredClone((state.tables as any)[0]);
  peak.season = "peak";
  peak.rows[0].prices.business = 95000;
  (state.tables as any).push(peak);
  return state;
}

test("a date in a season uses that season's table; a date outside uses the regular one", () => {
  const dataset = datasetWith((w) => setChart(w, seasonal()));
  const peak = awardPrice(dataset, { ...base, date: "2027-03-20" }, { asOf: "2026-12-07" });
  assert.equal(points(peak), 95000);
  assert.equal(peak.status === "priced" && peak.season, "peak");
  assert.equal(points(awardPrice(dataset, { ...base, date: "2027-05-01" }, { asOf: "2026-12-07" })), 75000);
});

test("without a date, a seasonal chart quotes a range", () => {
  const quote = awardPrice(datasetWith((w) => setChart(w, seasonal())), base, { asOf: "2026-12-07" });
  assert.deepEqual(points(quote), { min: 75000, max: 95000 });
  assert.equal(quote.status === "priced" && quote.season, null);
});

test("a date outside every season, when every table is seasonal, is unknown naming the date", () => {
  const state = seasonal();
  (state.tables as any).splice(0, 1);
  const quote = awardPrice(datasetWith((w) => setChart(w, state)), { ...base, date: "2027-05-01" }, { asOf: "2026-12-07" });
  assert.equal(quote.status === "unknown" && quote.reason, "no-row");
  assert.match(quote.status === "unknown" ? quote.detail : "", /2027-05-01/);
});

test("a table naming the carrier wins over the general partner table", () => {
  const state = awardChartState();
  const listed = structuredClone((state.tables as any)[0]);
  listed.carriers = { carriers: [carrier("xb")] };
  listed.rows[0].prices.business = 60000;
  (state.tables as any).push(listed);
  assert.equal(points(awardPrice(datasetWith((w) => setChart(w, state)), base, { asOf: "2026-12-07" })), 60000);
});

test("a connection adds its legs to the trip distance", () => {
  const quote = awardPrice(datasetWith(), { ...base, via: ["ICN"] }, { asOf: "2026-12-07" });
  const flown = distanceMiles(at("SFO"), at("ICN")) + distanceMiles(at("ICN"), at("HND"));
  assert.equal(quote.status === "priced" && quote.distance, flown);
  assert.equal(points(quote), flown >= 6000 ? 87500 : 75000);
});

test("a per-segment chart prices each leg and adds them", () => {
  const state = awardChartState({
    zones: null,
    distance_basis: "segment",
    tables: [
      {
        carriers: "partners",
        trip: "one-way",
        season: null,
        rows: [
          { from: null, to: null, symmetric: true, distance: { min: 0, max: 1000 }, prices: { economy: 7500, premium: null, business: 20000, first: null } },
          { from: null, to: null, symmetric: true, distance: { min: 1000, max: 6000 }, prices: { economy: 25000, premium: null, business: 50000, first: null } },
          { from: null, to: null, symmetric: true, distance: { min: 6000, max: null }, prices: { economy: 35000, premium: null, business: 70000, first: null } },
        ],
      },
    ],
  });
  const quote = awardPrice(datasetWith((w) => setChart(w, state)), { ...base, via: ["ICN"] }, { asOf: "2026-12-07" });
  assert.equal(points(quote), 50000 + 20000);
  assert.equal(quote.status === "priced" && quote.zones, null);
});

test("a chart event changes prices from its date, and its sources join the quote", () => {
  const dataset = datasetWith((w) => {
    w[AWARD] = timeline("award-chart", AWARD, awardChartState(), [
      event("devaluation", "2027-01-01", [{ op: "set", path: "/tables/0/rows/0/prices/business", from: 75000, to: 90000 }], { sources: [source({ url: "https://example.com/new-chart", accessed: "2026-12-20" })] }),
    ]);
  });
  assert.equal(points(awardPrice(dataset, base, { asOf: "2026-12-31" })), 75000);
  const after = awardPrice(dataset, base, { asOf: "2027-01-02" });
  assert.equal(points(after), 90000);
  assert.deepEqual(after.status === "priced" && after.sources.map((s) => s.url), ["https://example.com/card", "https://example.com/new-chart"]);
  assert.equal(after.status === "priced" && after.verified_as_of, "2026-12-20");
});

test("awardOptions lists bookable programs: priced by points, then dynamic, then unknown", () => {
  const dataset = datasetWith((w) => {
    w["global/programs/xb-plus"] = timeline("program", "global/programs/xb-plus", airlineProgramState("global/carriers/xa"));
    const cheaper = awardChartState({ program: "global/programs/xb-plus" });
    (cheaper.tables as any)[0].rows[0].prices.business = 60000;
    w["global/award-charts/xb-plus"] = timeline("award-chart", "global/award-charts/xb-plus", cheaper);
    w["global/programs/xb-club"] = timeline("program", "global/programs/xb-club", airlineProgramState("global/carriers/xb"));
    w["global/award-charts/xb-club"] = timeline("award-chart", "global/award-charts/xb-club", awardChartState({ program: "global/programs/xb-club", pricing: "dynamic", zones: null, tables: null, seasons: null, distance_basis: null, dynamic: { floor: null, cap: null } }));
    w["global/programs/xb-lite"] = timeline("program", "global/programs/xb-lite", airlineProgramState("global/carriers/xb"));
  });
  const { program: _drop, ...request } = base;
  const quotes = awardOptions(dataset, request, { asOf: "2026-12-07" });
  assert.deepEqual(quotes.map((q) => [q.program, q.status]), [
    ["global/programs/xb-plus", "priced"],
    [XA, "priced"],
    ["global/programs/xb-club", "dynamic"],
    ["global/programs/xb-lite", "unknown"],
  ]);
});

test("awardOptions is empty for a carrier no program can book", () => {
  const dataset = datasetWith((w) => {
    w["global/carriers/xd"] = timeline("carrier", "global/carriers/xd", carrierState("XD"));
  });
  const { program: _drop, ...request } = base;
  assert.deepEqual(awardOptions(dataset, { ...request, carrier: carrier("xd") }, { asOf: "2026-12-07" }), []);
});

test("hotelPrice quotes a season, or a range over the category's known seasons", () => {
  const dataset = datasetWith();
  const program = "global/programs/hotel-points";
  assert.equal(points(hotelPrice(dataset, { program, category: "1", season: "standard" }, { asOf: "2026-12-07" })), 5000);
  assert.deepEqual(points(hotelPrice(dataset, { program, category: "1" }, { asOf: "2026-12-07" })), { min: 3500, max: 6500 });
  assert.deepEqual(points(hotelPrice(dataset, { program, category: "2" }, { asOf: "2026-12-07" })), { min: 6500, max: 8000 });
  const unknownCategory = hotelPrice(dataset, { program, category: "9" }, { asOf: "2026-12-07" });
  assert.equal(unknownCategory.status === "unknown" && unknownCategory.reason, "no-category");
  const unknownPrice = hotelPrice(dataset, { program, category: "2", season: "peak" }, { asOf: "2026-12-07" });
  assert.equal(unknownPrice.status === "unknown" && unknownPrice.reason, "no-price");
});

test("hotelPrice reports dynamic programs and programs without a chart", () => {
  const program = "global/programs/hotel-points";
  const dynamic = datasetWith((w) => {
    w["global/hotel-charts/hotel-points"] = timeline("hotel-chart", "global/hotel-charts/hotel-points", hotelChartState({ pricing: "dynamic", categories: null, dynamic: { floor: 5000, cap: 120000 } }));
  });
  const quote = hotelPrice(dynamic, { program, category: "1" }, { asOf: "2026-12-07" });
  assert.equal(quote.status === "dynamic" && quote.floor, 5000);
  const none = datasetWith((w) => {
    delete w["global/hotel-charts/hotel-points"];
  });
  const missing = hotelPrice(none, { program, category: "1" }, { asOf: "2026-12-07" });
  assert.equal(missing.status === "unknown" && missing.reason, "no-chart");
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/awards-more.test.ts`
Expected: FAIL (`awardOptions` and `hotelPrice` not exported; seasonal and via cases return the regular price).

- [ ] **Step 3: Extend `awardPrice`**

In `src/awards.ts`, replace `pickTables` with:

```ts
function pickTables(state: AwardChartState, carrier: string, own: boolean, date: string | undefined): Table[] {
  const matching = matchingTables(state, carrier, own);
  if (date === undefined) return matching;
  const inSeason = matching.filter((t) => t.season !== null && (state.seasons?.[t.season] ?? []).some((r) => r.start <= date && date <= r.end));
  if (inSeason.length > 0) return inSeason;
  return matching.filter((t) => t.season === null);
}
```

and replace everything in `awardPrice` from `const stops = …` handling and from `const tables = …` to the end with:

```ts
  const stops = airportsFor(dataset, [request.from, ...(request.via ?? []), request.to]);
```

(at the top, in place of the two-airport line) and:

```ts
  const tables = pickTables(state, carrier, own, request.date);
  if (tables.length === 0) {
    const when = request.date ? ` for ${request.date}` : "";
    return { status: "unknown", program, reason: "no-row", detail: `no ${own ? "own-flight" : "partner"} table${when} in ${entity.id}` };
  }
  const legs = stops.slice(1).map((to, i) => [stops[i], to] as const);
  const distance = legs.reduce((sum, [from, to]) => sum + distanceMiles(from, to), 0);
  const perSegment = state.distance_basis === "segment";
  const priced: { table: Table; result: Extract<TableResult, { kind: "priced" }> }[] = [];
  let firstMiss: TableResult | null = null;
  for (const table of tables) {
    const result = priceTable(state, table, perSegment ? legs : [[stops[0], stops[stops.length - 1]]], perSegment ? null : distance, cabin);
    if (result.kind === "priced") priced.push({ table, result });
    else firstMiss ??= result;
  }
  if (priced.length === 0) {
    if (firstMiss?.kind === "none") return { status: "not-bookable", program, reason: "cabin" };
    const miss = firstMiss as Extract<TableResult, { kind: "unknown" }>;
    return { status: "unknown", program, reason: miss.reason, detail: miss.detail };
  }
  const units = priced.map(({ table, result }) => tripUnit(table.trip, state.one_way, result.points));
  const values = units.map((u) => u.points);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const single = priced.length === 1;
  return {
    status: "priced",
    program,
    points: min === max ? min : { min, max },
    trip: units[0].trip,
    halved: units[0].halved,
    zones: priced[0].result.zones,
    distance,
    near_band_edge: priced.some((p) => p.result.nearEdge),
    season: single ? priced[0].table.season : null,
    surcharges: state.surcharges.by_carrier[carrier] ?? { level: state.surcharges.default, typical_usd: null },
    verified: prov.verified,
    verified_as_of: prov.verified_as_of,
    sources: prov.sources,
    notes: state.notes,
  };
}
```

- [ ] **Step 4: Add `awardOptions` and `hotelPrice`**

Append to `src/awards.ts`:

```ts
export function awardOptions(dataset: Dataset, request: Omit<AwardRequest, "program">, opts: { asOf?: string } = {}): AwardQuote[] {
  const asOf = opts.asOf ?? today();
  const programs = [...dataset.entities.values()]
    .filter((e) => e.kind === "program" && (stateOf(e, { asOf }) as { type?: string } | null)?.type === "airline")
    .map((e) => e.id)
    .filter((id) => canBook(dataset, id, request.carrier, { asOf }))
    .sort();
  const rank = (q: AwardQuote) => (q.status === "priced" ? 0 : q.status === "dynamic" ? 1 : 2);
  const lowest = (q: AwardQuote) => (q.status !== "priced" ? 0 : typeof q.points === "number" ? q.points : q.points.min);
  return programs
    .map((program) => awardPrice(dataset, { ...request, program }, { asOf }))
    .filter((q) => q.status !== "not-bookable")
    .sort((a, b) => rank(a) - rank(b) || lowest(a) - lowest(b) || a.program.localeCompare(b.program));
}

export interface HotelChartState {
  program: string;
  pricing: "chart" | "dynamic" | "unknown";
  categories: Record<string, Record<string, number | null>> | null;
  dynamic: { floor: number | null; cap: number | null } | null;
  notes: { free_night: string | null; other: string | null };
}

export type HotelQuote =
  | { status: "priced"; program: string; points: number | { min: number; max: number }; season: string | null; verified: boolean; verified_as_of: string | null; sources: Source[]; notes: HotelChartState["notes"] }
  | { status: "dynamic"; program: string; floor: number | null; cap: number | null; verified: boolean; sources: Source[] }
  | { status: "unknown"; program: string; reason: "no-chart" | "no-category" | "no-price"; detail: string };

export function hotelPrice(dataset: Dataset, request: { program: string; category: string; season?: string }, opts: { asOf?: string } = {}): HotelQuote {
  const asOf = opts.asOf ?? today();
  const { program, category, season } = request;
  requireKind(dataset, program, "program", "program");
  const entity = dataset.entities.get(`global/hotel-charts/${slugOf(program)}`);
  const state = entity?.kind === "hotel-chart" ? (stateOf(entity, { asOf }) as HotelChartState | null) : null;
  if (!entity || !state || state.pricing === "unknown") return { status: "unknown", program, reason: "no-chart", detail: `no hotel chart for ${program} as of ${asOf}` };
  const prov = provenance(entity, asOf);
  if (state.pricing === "dynamic") return { status: "dynamic", program, floor: state.dynamic?.floor ?? null, cap: state.dynamic?.cap ?? null, verified: prov.verified, sources: prov.sources };
  const seasons = state.categories?.[category];
  if (!seasons) return { status: "unknown", program, reason: "no-category", detail: `category "${category}" is not in ${entity.id}` };
  const values = season === undefined ? Object.values(seasons).filter((v): v is number => typeof v === "number") : typeof seasons[season] === "number" ? [seasons[season] as number] : [];
  if (values.length === 0) return { status: "unknown", program, reason: "no-price", detail: `no ${season ?? "known"} price for category "${category}"` };
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { status: "priced", program, points: min === max ? min : { min, max }, season: season ?? null, verified: prov.verified, verified_as_of: prov.verified_as_of, sources: prov.sources, notes: state.notes };
}
```

- [ ] **Step 5: Run the tests**

Run: `npx tsx --test src/awards.test.ts src/awards-more.test.ts`
Expected: PASS (Task 5's tests still pass).

- [ ] **Step 6: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add src
git commit -m "feat(awards): seasons, connections, chart history, options and hotels

awardPrice now honors travel dates, connection airports and per-segment
charts, and reads charts as of a date. awardOptions quotes every program
that can book a carrier; hotelPrice prices a category and season."
```

---

### Task 7: Structured asks and PDF text

**Files:**
- Create: `pipelines/charts/ask.ts`, `pipelines/charts/ask.test.ts`, `pipelines/charts/pdf.ts`, `pipelines/charts/pdf.test.ts`
- Modify: `package.json`, `package-lock.json` (add `pdfjs-dist`)

**Interfaces:**
- Produces:
  - `interface AskRequest<T> { system: string; user: string; schema: z.ZodType<T>; where: string; tools?: string }`
  - `interface StructuredAsk { ask<T>(req: AskRequest<T>): Promise<T>; report(): CostReport & { apiEquivalentUsd: number } }`
  - `class SessionAsk implements StructuredAsk` (constructor `(run: RunCli = runClaudeCli)`), `class ApiAsk implements StructuredAsk` (constructor `(client: ParseClient, budget: Budget)`)
  - `pdfText(bytes: Uint8Array): Promise<string>`, `isPdfUrl(url: string): boolean`, `type BytesFetch`, `fetchBytes: BytesFetch`

- [ ] **Step 1: Add the dependency**

Run: `npm install --save-dev --save-exact pdfjs-dist@4.10.38`
Expected: `package.json` devDependencies gains `"pdfjs-dist": "4.10.38"`.

- [ ] **Step 2: Write the failing tests**

`pipelines/charts/ask.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { SessionLimitError } from "../extract/claude-code.js";
import { ApiAsk, SessionAsk } from "./ask.js";

const schema = z.object({ answer: z.number() });
const ok = (output: unknown) => JSON.stringify({ subtype: "success", structured_output: output, total_cost_usd: 0.12, usage: { input_tokens: 10, output_tokens: 5 } });

test("SessionAsk sends the schema, the system prompt and the tools, and parses the output", async () => {
  let seen: string[] = [];
  let stdin = "";
  const ask = new SessionAsk(async (args, input) => {
    seen = args;
    stdin = input;
    return ok({ answer: 42 });
  });
  assert.deepEqual(await ask.ask({ system: "SYS", user: "hello", schema, where: "test", tools: "WebSearch,WebFetch" }), { answer: 42 });
  assert.equal(stdin, "hello");
  assert.equal(seen[seen.indexOf("--system-prompt") + 1], "SYS");
  assert.equal(seen[seen.indexOf("--tools") + 1], "WebSearch,WebFetch");
  assert.equal(seen[seen.indexOf("--allowedTools") + 1], "WebSearch,WebFetch");
  assert.ok(!JSON.parse(seen[seen.indexOf("--json-schema") + 1]).$schema);
  assert.equal(ask.report().calls, 1);
  assert.equal(ask.report().apiEquivalentUsd, 0.12);
});

test("SessionAsk without tools passes an empty tool list", async () => {
  let seen: string[] = [];
  await new SessionAsk(async (args) => ((seen = args), ok({ answer: 1 }))).ask({ system: "S", user: "u", schema, where: "t" });
  assert.equal(seen[seen.indexOf("--tools") + 1], "");
  assert.equal(seen.includes("--allowedTools"), false);
});

test("SessionAsk turns a usage limit into SessionLimitError and bad output into an error naming the call", async () => {
  const limited = new SessionAsk(async () => JSON.stringify({ is_error: true, subtype: "error", result: "usage limit reached" }));
  await assert.rejects(limited.ask({ system: "S", user: "u", schema, where: "aeroplan" }), SessionLimitError);
  const wrong = new SessionAsk(async () => ok({ answer: "x" }));
  await assert.rejects(wrong.ask({ system: "S", user: "u", schema, where: "aeroplan" }), /aeroplan/);
});

test("ApiAsk refuses requests that need web tools", async () => {
  const ask = new ApiAsk({} as never, {} as never);
  await assert.rejects(ask.ask({ system: "S", user: "u", schema, where: "sources", tools: "WebSearch" }), /--via session/);
});
```

`pipelines/charts/pdf.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isPdfUrl, pdfText } from "./pdf.js";

function minimalPdf(text: string): Uint8Array {
  const stream = `BT /F1 12 Tf 10 50 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

test("pdfText reads the text of a PDF", async () => {
  assert.match(await pdfText(minimalPdf("Business 75,000")), /Business 75,000/);
});

test("isPdfUrl spots .pdf links, with or without a query", () => {
  assert.equal(isPdfUrl("https://example.com/chart.pdf"), true);
  assert.equal(isPdfUrl("https://example.com/chart.PDF?v=2"), true);
  assert.equal(isPdfUrl("https://example.com/chart"), false);
});
```

- [ ] **Step 3: Run and watch them fail**

Run: `npx tsx --test pipelines/charts/ask.test.ts pipelines/charts/pdf.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 4: Implement**

`pipelines/charts/ask.ts`:

```ts
import { z } from "zod";
import type { Budget, CostReport } from "../extract/budget.js";
import { runClaudeCli, SessionLimitError, type RunCli } from "../extract/claude-code.js";
import { EXTRACTION_MODEL, type ParseClient } from "../extract/claude.js";
import { askStructured } from "../watch/model.js";

export interface AskRequest<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  where: string;
  tools?: string;
}

export interface StructuredAsk {
  ask<T>(req: AskRequest<T>): Promise<T>;
  report(): CostReport & { apiEquivalentUsd: number };
}

interface CliResult {
  is_error?: boolean;
  subtype?: string;
  api_error_status?: number | null;
  result?: string;
  structured_output?: unknown;
  total_cost_usd?: number;
  usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
}

const LIMIT_MESSAGE = /usage limit|rate limit|limit reached/i;

export class SessionAsk implements StructuredAsk {
  private calls = 0;
  private inputTokens = 0;
  private outputTokens = 0;
  private apiEquivalentUsd = 0;

  constructor(private readonly run: RunCli = runClaudeCli) {}

  report() {
    return { calls: this.calls, inputTokens: this.inputTokens, outputTokens: this.outputTokens, usd: 0, apiEquivalentUsd: this.apiEquivalentUsd };
  }

  async ask<T>(req: AskRequest<T>): Promise<T> {
    const { $schema: _draft, ...schema } = z.toJSONSchema(req.schema);
    const tools = req.tools ?? "";
    const args = [
      "-p", "--output-format", "json", "--json-schema", JSON.stringify(schema), "--system-prompt", req.system,
      "--model", EXTRACTION_MODEL, "--effort", "medium", "--tools", tools,
      ...(tools ? ["--allowedTools", tools] : []),
      "--setting-sources", "", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
    ];
    const raw = await this.run(args, req.user);
    let result: CliResult;
    try {
      result = JSON.parse(raw) as CliResult;
    } catch {
      throw new Error(`Claude Code returned no JSON for ${req.where}: ${raw.trim().slice(0, 200)}`);
    }
    const usage = result.usage ?? {};
    this.calls += 1;
    this.inputTokens += (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    this.outputTokens += usage.output_tokens ?? 0;
    this.apiEquivalentUsd += result.total_cost_usd ?? 0;
    if (result.is_error || result.subtype !== "success") {
      const message = result.result || result.subtype || "unknown error";
      if (result.api_error_status === 429 || LIMIT_MESSAGE.test(message)) throw new SessionLimitError(`Claude Code usage limit reached: ${message}`);
      throw new Error(`${req.where} failed: ${message}`);
    }
    const parsed = req.schema.safeParse(result.structured_output);
    if (!parsed.success) throw new Error(`No parseable output for ${req.where}: ${parsed.error.message}`);
    return parsed.data;
  }
}

export class ApiAsk implements StructuredAsk {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  report() {
    const spent = this.budget.report();
    return { ...spent, apiEquivalentUsd: spent.usd };
  }

  async ask<T>(req: AskRequest<T>): Promise<T> {
    if (req.tools) throw new Error(`${req.where} needs web tools, which only run through the session; use --via session`);
    return askStructured(this.client, this.budget, { model: EXTRACTION_MODEL, system: req.system, user: req.user, schema: req.schema, maxTokens: 32000, where: req.where });
  }
}
```

(Keep the `args` array one item per line if the formatter prefers; the content is what matters.)

`pipelines/charts/pdf.ts`:

```ts
import { USER_AGENT } from "../fetch/http.js";

export type BytesFetch = (url: string) => Promise<{ status: number; bytes: Uint8Array }>;

export const fetchBytes: BytesFetch = async (url) => {
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
};

export const isPdfUrl = (url: string): boolean => /\.pdf($|[?#])/i.test(url);

export async function pdfText(bytes: Uint8Array): Promise<string> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: bytes, useSystemFonts: true, isEvalSupported: false }).promise;
  try {
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      pages.push(content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join(""));
    }
    return pages.join("\n").replace(/[ \t]+/g, " ");
  } finally {
    await doc.destroy();
  }
}
```

- [ ] **Step 5: Run the tests**

Run: `npx tsx --test pipelines/charts/ask.test.ts pipelines/charts/pdf.test.ts`
Expected: PASS. (pdf.js may print a "fake worker" warning in Node; that is fine.)

- [ ] **Step 6: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add package.json package-lock.json pipelines/charts
git commit -m "feat(charts): structured asks over the session or the API, and PDF text

Many award charts are PDFs, so the charts pipeline reads them with
pdfjs-dist. SessionAsk runs claude -p with an optional web tool list for
finding sources; ApiAsk wraps askStructured for runs in CI."
```

---

### Task 8: Extraction schemas and conversion to chart state

**Files:**
- Create: `pipelines/charts/extract.ts`, `pipelines/charts/extract.test.ts`, `pipelines/charts/fixtures.ts` (the `extraction()` helper, shared with Tasks 9–10)

**Interfaces:**
- Consumes: `AwardChartState`, `HotelChartState`, `CABINS` (Tasks 5–6); `StructuredAsk` (Task 7).
- Produces:
  - `awardExtractionSchema`, `type AwardExtraction`, `hotelExtractionSchema`, `type HotelExtraction`, `AWARD_SYSTEM_PROMPT`, `HOTEL_SYSTEM_PROMPT`
  - `interface ChartPage { url: string; kind: "official-page" | "blog" | "forum"; render: boolean }` and `interface ReadPage extends ChartPage { text: string }`
  - `chartMessage(programName: string, pages: ReadPage[]): string`
  - `slugify(text: string): string`
  - `toAwardState(x: AwardExtraction, program: string, knownCarriers: Set<string>): { state: AwardChartState; dropped: string[] }`
  - `toHotelState(x: HotelExtraction, program: string): { state: HotelChartState; dropped: string[] }`
  - `extractAward(ask, programName, pages): Promise<AwardExtraction>`, `extractHotel(ask, programName, pages): Promise<HotelExtraction>`

- [ ] **Step 1: Write the failing tests**

`pipelines/charts/fixtures.ts`:

```ts
import type { AwardExtraction } from "./extract.js";

export const prices = (economy: number | null, business: number | null) => ({ economy, premium: null, business, first: "none" as const });

export function extraction(over: Partial<AwardExtraction> = {}): AwardExtraction {
  return {
    pricing: "chart",
    one_way: "allowed",
    distance_basis: "trip",
    zones: [
      { slug: "North America", name: "North America", countries: ["us", "CA"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] },
      { slug: "Asia 1", name: "Asia 1", countries: ["JP"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] },
    ],
    tables: [
      {
        carriers: "partners",
        carrier_codes: [],
        trip: "one-way",
        season: null,
        rows: [{ from: "North America", to: "Asia 1", symmetric: true, distance_min: null, distance_max: null, prices: prices(35000, 75000), page: 0 }],
      },
    ],
    seasons: [],
    surcharges_default: "low",
    surcharges_by_carrier: [{ carrier_code: "LH", level: "high", typical_usd: 450 }, { carrier_code: "ZZ", level: "high", typical_usd: null }],
    dynamic_floor: null,
    dynamic_cap: null,
    notes: { stopovers: "5,000 points", open_jaw: null, mixed_cabin: null },
    effective: null,
    quotes: [{ page: 0, quote: "Business 75,000" }],
    disagreements: [],
    ...over,
  };
}
```

`pipelines/charts/extract.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSchemaValidator } from "../../src/schema.js";
import { chartMessage, slugify, toAwardState, toHotelState, type HotelExtraction } from "./extract.js";
import { extraction, prices } from "./fixtures.js";

const KNOWN = new Set(["global/carriers/lh", "global/carriers/nh"]);

test("slugify lowercases and hyphenates", () => {
  assert.equal(slugify("Asia 1"), "asia-1");
  assert.equal(slugify("  North America & Hawaii "), "north-america-hawaii");
});

test("an extraction becomes a valid chart state with normalized slugs and codes", () => {
  const { state, dropped } = toAwardState(extraction(), "global/programs/aeroplan", KNOWN);
  assert.deepEqual(Object.keys(state.zones ?? {}), ["asia-1", "north-america"]);
  assert.deepEqual(state.zones?.["north-america"].countries, ["CA", "US"]);
  assert.deepEqual(state.tables?.[0].rows[0], { from: "north-america", to: "asia-1", symmetric: true, distance: null, prices: prices(35000, 75000) });
  assert.deepEqual(state.surcharges, { default: "low", by_carrier: { "global/carriers/lh": { level: "high", typical_usd: 450 } } });
  assert.deepEqual(dropped, ["surcharge for unknown carrier ZZ"]);
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
});

test("distance bands become {min, max}, with max null for 'and over'", () => {
  const x = extraction();
  x.tables[0].rows = [
    { ...x.tables[0].rows[0], distance_min: null, distance_max: 5000 },
    { ...x.tables[0].rows[0], distance_min: 5000, distance_max: null },
  ];
  const { state } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.tables?.[0].rows.map((r) => r.distance), [{ min: 0, max: 5000 }, { min: 5000, max: null }]);
});

test("listed-carrier tables map IATA codes to carrier ids and drop unknown ones", () => {
  const x = extraction();
  x.tables.push({ ...x.tables[0], carriers: "listed", carrier_codes: ["NH", "QQ"] });
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.tables?.[1].carriers, { carriers: ["global/carriers/nh"] });
  assert.ok(dropped.includes("table carrier QQ is not in the dataset"));
});

test("seasons group by slug; a table naming an unknown season is dropped and reported", () => {
  const x = extraction({ seasons: [{ slug: "Peak", start: "2027-03-14", end: "2027-04-06" }, { slug: "peak", start: "2027-12-15", end: "2028-01-05" }] });
  x.tables.push({ ...x.tables[0], season: "Peak" }, { ...x.tables[0], season: "Shoulder" });
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.seasons, { peak: [{ start: "2027-03-14", end: "2027-04-06" }, { start: "2027-12-15", end: "2028-01-05" }] });
  assert.deepEqual(state.tables?.map((t) => t.season), [null, "peak"]);
  assert.ok(dropped.some((d) => /shoulder/.test(d)));
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
});

test("dynamic and unknown extractions carry no tables", () => {
  const dynamic = toAwardState(extraction({ pricing: "dynamic", dynamic_floor: prices(5000, 20000) }), "global/programs/delta-skymiles", KNOWN).state;
  assert.equal(dynamic.tables, null);
  assert.equal(dynamic.distance_basis, null);
  assert.deepEqual(dynamic.dynamic, { floor: prices(5000, 20000), cap: null });
  assert.deepEqual(createSchemaValidator().validateState("award-chart", dynamic), []);
  const unknown = toAwardState(extraction({ pricing: "unknown" }), "global/programs/delta-skymiles", KNOWN).state;
  assert.equal(unknown.dynamic, null);
  assert.deepEqual(createSchemaValidator().validateState("award-chart", unknown), []);
});

test("a hotel extraction becomes a valid hotel chart", () => {
  const x: HotelExtraction = {
    pricing: "chart",
    categories: [{ category: "1", prices: [{ season: "Off-Peak", points: 3500 }, { season: "Standard", points: 5000 }], page: 0 }],
    dynamic_floor: null,
    dynamic_cap: null,
    notes: { free_night: null, other: null },
    effective: null,
    quotes: [],
  };
  const { state } = toHotelState(x, "global/programs/world-of-hyatt");
  assert.deepEqual(state.categories, { "1": { "off-peak": 3500, standard: 5000 } });
  assert.deepEqual(createSchemaValidator().validateState("hotel-chart", state), []);
});

test("chartMessage numbers the pages and labels their kind", () => {
  const message = chartMessage("Aeroplan", [{ url: "https://a.example/chart", kind: "official-page", render: false, text: "Business 75,000" }]);
  assert.match(message, /^Program: Aeroplan/);
  assert.match(message, /<page number="0" kind="official-page" url="https:\/\/a.example\/chart">\nBusiness 75,000\n<\/page>/);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test pipelines/charts/extract.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement**

`pipelines/charts/extract.ts`:

```ts
import { z } from "zod";
import { CABINS, type AwardChartState, type CarrierSet, type HotelChartState, type Prices } from "../../src/awards.js";
import type { StructuredAsk } from "./ask.js";

export interface ChartPage {
  url: string;
  kind: "official-page" | "blog" | "forum";
  render: boolean;
}
export interface ReadPage extends ChartPage {
  text: string;
}

const price = z.union([z.number().int().positive(), z.literal("none")]).nullable().describe('Points; "none" if this cabin cannot be booked here; null if not stated');
const prices = z.object({ economy: price, premium: price, business: price, first: price });
const level = z.enum(["none", "low", "high"]);

export const awardExtractionSchema = z.object({
  pricing: z.enum(["chart", "dynamic", "unknown"]),
  one_way: z.enum(["allowed", "half-round-trip", "not-allowed"]).nullable(),
  distance_basis: z.enum(["trip", "segment"]).nullable(),
  zones: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      countries: z.array(z.string()).describe("ISO 3166-1 alpha-2 codes of countries a page names in this zone"),
      regions: z.array(z.string()).describe("ISO 3166-2 codes of parts of countries put in this zone, such as US-HI"),
      regions_exclude: z.array(z.string()),
      airports_include: z.array(z.string()),
      airports_exclude: z.array(z.string()),
    }),
  ),
  tables: z.array(
    z.object({
      carriers: z.enum(["own", "partners", "all", "listed"]),
      carrier_codes: z.array(z.string()).describe("Two-character IATA codes when carriers is listed"),
      trip: z.enum(["one-way", "round-trip"]),
      season: z.string().nullable(),
      rows: z.array(
        z.object({
          from: z.string().nullable(),
          to: z.string().nullable(),
          symmetric: z.boolean(),
          distance_min: z.number().int().nonnegative().nullable(),
          distance_max: z.number().int().positive().nullable(),
          prices,
          page: z.number().int().nonnegative().describe("Number of the page these prices are copied from"),
        }),
      ),
    }),
  ),
  seasons: z.array(z.object({ slug: z.string(), start: z.string(), end: z.string() })),
  surcharges_default: level.nullable(),
  surcharges_by_carrier: z.array(z.object({ carrier_code: z.string(), level, typical_usd: z.number().int().nonnegative().nullable() })),
  dynamic_floor: prices.nullable(),
  dynamic_cap: prices.nullable(),
  notes: z.object({ stopovers: z.string().nullable(), open_jaw: z.string().nullable(), mixed_cabin: z.string().nullable() }),
  effective: z.string().nullable().describe("YYYY-MM-DD the chart took effect, only if a page states it"),
  quotes: z.array(z.object({ page: z.number().int().nonnegative(), quote: z.string() })),
  disagreements: z.array(
    z.object({
      from: z.string().nullable(),
      to: z.string().nullable(),
      cabin: z.enum(CABINS as [string, ...string[]]),
      official: z.number().int().positive(),
      official_page: z.number().int().nonnegative(),
      other: z.number().int().positive(),
      other_page: z.number().int().nonnegative(),
    }),
  ),
});
export type AwardExtraction = z.infer<typeof awardExtractionSchema>;

export const hotelExtractionSchema = z.object({
  pricing: z.enum(["chart", "dynamic", "unknown"]),
  categories: z.array(
    z.object({
      category: z.string(),
      prices: z.array(z.object({ season: z.string(), points: z.number().int().positive().nullable() })),
      page: z.number().int().nonnegative(),
    }),
  ),
  dynamic_floor: z.number().int().positive().nullable(),
  dynamic_cap: z.number().int().positive().nullable(),
  notes: z.object({ free_night: z.string().nullable(), other: z.string().nullable() }),
  effective: z.string().nullable(),
  quotes: z.array(z.object({ page: z.number().int().nonnegative(), quote: z.string() })),
});
export type HotelExtraction = z.infer<typeof hotelExtractionSchema>;

export const AWARD_SYSTEM_PROMPT = `You read one airline loyalty program's award prices from the numbered pages given and return them as structured data.

pricing: "chart" if the pages give fixed points prices for award seats; "dynamic" if they say prices vary with demand (give any stated minimum per cabin as dynamic_floor and maximum as dynamic_cap); "unknown" if they say neither.
zones: one per zone the chart names. slug is the zone's own name. countries are the ISO 3166-1 alpha-2 codes of the countries a page names in that zone; list only countries a page names. Use regions (ISO 3166-2: Hawaii is US-HI, Alaska US-AK, the Canary Islands ES-CN) and the exclude lists only when a page splits a country. If the chart prices by distance alone, return no zones and leave every row's from and to null.
tables: one per combination of carriers, trip unit and season the chart distinguishes. carriers is "own" for the program's own airline, "partners" for partner airlines, "all" when one table covers both, and "listed" with carrier_codes when a table covers named airlines only. trip is the unit the prices are quoted in. season is null unless prices are seasonal; season names must match the seasons list.
rows: from and to are zone slugs. symmetric is true unless the chart prices the reverse direction differently. distance_min and distance_max are the row's band in miles (distance_max null for "and over"); both null when the row has no band. prices per cabin (economy, premium for premium economy, business, first): the points, "none" if the chart says that cabin can't be booked, null if the chart doesn't give it. page is the number of the page the row's prices are copied from; prefer official pages.
distance_basis: "segment" if each flight is priced separately and added up (as with Avios), "trip" if the whole journey is priced once; null unless pricing is "chart".
one_way: "allowed" if one-way awards are sold, "half-round-trip" if a one-way costs half a round-trip, "not-allowed" if only round-trips are sold; null if the pages don't say.
surcharges_default is the usual level of carrier-imposed surcharges on these awards ("none", "low", "high"), null if not stated; surcharges_by_carrier lists airlines the pages single out, by two-character IATA code, with a typical amount in US dollars if stated.
notes: one short sentence each on stopover, open-jaw and mixed-cabin rules if the pages state them.
effective: the date this chart took effect, if a page states it, as YYYY-MM-DD.
quotes: for each page you used, one short line copied exactly from it, such as a table row.
disagreements: when an official page and another page give different prices for the same row and cabin, list both with their page numbers.
Only report what the pages state.`;

export const HOTEL_SYSTEM_PROMPT = `You read one hotel loyalty program's award night prices from the numbered pages given and return them as structured data.

pricing: "chart" if the pages give fixed points prices per hotel category; "dynamic" if prices vary with demand (give any stated minimum and maximum per night as dynamic_floor and dynamic_cap); "unknown" if they say neither.
categories: one per hotel category, named as the chart names it ("1", "A", "Tier 2"). prices lists each season the chart prices (for example off-peak, standard, peak) with its points per night, null if the chart doesn't give it. page is the number of the page the prices are copied from; prefer official pages.
notes: free_night is one short sentence on any free-night benefit on award stays (such as every fifth night free); other is one short sentence on anything else a planner must know.
effective: the date this chart took effect, if a page states it, as YYYY-MM-DD.
quotes: for each page you used, one short line copied exactly from it.
Only report what the pages state.`;

export function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

const upperSorted = (codes: string[]): string[] => [...new Set(codes.map((c) => c.trim().toUpperCase()))].sort();
const carrierId = (code: string): string => `global/carriers/${code.trim().toLowerCase()}`;

export function chartMessage(programName: string, pages: ReadPage[]): string {
  return [`Program: ${programName}`, "", ...pages.flatMap((p, i) => [`<page number="${i}" kind="${p.kind}" url="${p.url}">`, p.text, "</page>", ""])].join("\n");
}

export function toAwardState(x: AwardExtraction, program: string, knownCarriers: Set<string>): { state: AwardChartState; dropped: string[] } {
  const dropped: string[] = [];
  const isChart = x.pricing === "chart";
  const zones = isChart && x.zones.length > 0
    ? Object.fromEntries(
        [...x.zones]
          .map((z) => [slugify(z.slug), { countries: upperSorted(z.countries), regions: upperSorted(z.regions), regions_exclude: upperSorted(z.regions_exclude), airports_include: upperSorted(z.airports_include), airports_exclude: upperSorted(z.airports_exclude) }] as const)
          .sort(([a], [b]) => a.localeCompare(b)),
      )
    : null;
  const seasonMap = new Map<string, { start: string; end: string }[]>();
  for (const s of isChart ? x.seasons : []) {
    const key = slugify(s.slug);
    seasonMap.set(key, [...(seasonMap.get(key) ?? []), { start: s.start, end: s.end }]);
  }
  const seasons = seasonMap.size > 0 ? Object.fromEntries([...seasonMap].sort(([a], [b]) => a.localeCompare(b))) : null;

  const tables: AwardChartState["tables"] = [];
  for (const t of isChart ? x.tables : []) {
    const season = t.season === null ? null : slugify(t.season);
    if (season !== null && !seasonMap.has(season)) {
      dropped.push(`table for season "${season}" dropped: the pages give no dates for that season`);
      continue;
    }
    let carriers: CarrierSet = t.carriers === "listed" ? { carriers: [] } : t.carriers;
    if (t.carriers === "listed") {
      const ids = upperSorted(t.carrier_codes).map((code) => {
        if (!knownCarriers.has(carrierId(code))) dropped.push(`table carrier ${code} is not in the dataset`);
        return carrierId(code);
      }).filter((id) => knownCarriers.has(id));
      if (ids.length === 0) {
        dropped.push("a table for listed carriers dropped: none of its carriers are in the dataset");
        continue;
      }
      carriers = { carriers: ids };
    }
    tables.push({
      carriers,
      trip: t.trip,
      season,
      rows: t.rows.map((r) => ({
        from: r.from === null ? null : slugify(r.from),
        to: r.to === null ? null : slugify(r.to),
        symmetric: r.symmetric,
        distance: r.distance_min === null && r.distance_max === null ? null : { min: r.distance_min ?? 0, max: r.distance_max },
        prices: r.prices as Prices,
      })),
    });
  }

  const byCarrier: AwardChartState["surcharges"]["by_carrier"] = {};
  for (const s of x.surcharges_by_carrier) {
    const id = carrierId(s.carrier_code);
    if (knownCarriers.has(id)) byCarrier[id] = { level: s.level, typical_usd: s.typical_usd };
    else dropped.push(`surcharge for unknown carrier ${s.carrier_code.trim().toUpperCase()}`);
  }

  const state: AwardChartState = {
    program,
    pricing: x.pricing,
    one_way: x.one_way,
    zones,
    tables: isChart ? tables : null,
    distance_basis: isChart ? (x.distance_basis ?? "trip") : null,
    seasons: isChart ? seasons : null,
    surcharges: { default: x.surcharges_default, by_carrier: byCarrier },
    dynamic: x.pricing === "dynamic" ? { floor: (x.dynamic_floor as Prices | null) ?? null, cap: (x.dynamic_cap as Prices | null) ?? null } : null,
    notes: x.notes,
  };
  return { state, dropped };
}

export function toHotelState(x: HotelExtraction, program: string): { state: HotelChartState; dropped: string[] } {
  const isChart = x.pricing === "chart";
  const categories = isChart
    ? Object.fromEntries(x.categories.map((c) => [c.category.trim(), Object.fromEntries(c.prices.map((p) => [slugify(p.season), p.points]))]))
    : null;
  return {
    state: {
      program,
      pricing: x.pricing,
      categories: categories && Object.keys(categories).length > 0 ? categories : null,
      dynamic: x.pricing === "dynamic" ? { floor: x.dynamic_floor, cap: x.dynamic_cap } : null,
      notes: x.notes,
    },
    dropped: [],
  };
}

export function extractAward(ask: StructuredAsk, programName: string, pages: ReadPage[]): Promise<AwardExtraction> {
  return ask.ask({ system: AWARD_SYSTEM_PROMPT, user: chartMessage(programName, pages), schema: awardExtractionSchema, where: `award chart for ${programName}` });
}

export function extractHotel(ask: StructuredAsk, programName: string, pages: ReadPage[]): Promise<HotelExtraction> {
  return ask.ask({ system: HOTEL_SYSTEM_PROMPT, user: chartMessage(programName, pages), schema: hotelExtractionSchema, where: `hotel chart for ${programName}` });
}
```

Note: a hotel chart with `pricing: "chart"` and no categories would fail the schema; `toHotelState` returns `categories: null` in that case, and the CLI (Task 10) reports it as "no prices found" instead of writing it.

- [ ] **Step 4: Run the tests**

Run: `npx tsx --test pipelines/charts/extract.test.ts`
Expected: PASS.

- [ ] **Step 5: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add pipelines/charts
git commit -m "feat(charts): extraction schemas and conversion to chart state

The model returns zones, tables and seasons as lists with free-text
names; conversion slugifies them consistently, maps IATA codes to
carrier ids, and drops anything that would not validate, saying why."
```

---

### Task 9: Source checks, chart records and the PR report

**Files:**
- Create: `pipelines/charts/check.ts`, `pipelines/charts/check.test.ts`, `pipelines/charts/records.ts`, `pipelines/charts/records.test.ts`, `pipelines/charts/report.ts`, `pipelines/charts/report.test.ts`

**Interfaces:**
- Consumes: `AwardExtraction`, `HotelExtraction`, `ReadPage` (Task 8); `AwardChartState`, `HotelChartState`, `CABINS` (Tasks 5–6).
- Produces:
  - `statesPrice(text: string, n: number): boolean`
  - `interface UnfoundPrice { where: string; cabin: string; price: number; page: number }`
  - `checkAwardPrices(x, texts: string[]): { extraction: AwardExtraction; unfound: UnfoundPrice[] }`, `checkHotelPrices(x, texts): { extraction: HotelExtraction; unfound: UnfoundPrice[] }`
  - `countryNames(code: string): string[]`, `checkZones(x, texts): { extraction: AwardExtraction; removed: { zone: string; country: string }[] }`
  - `checkDisagreements(x, texts): AwardExtraction["disagreements"]` (only those whose both prices appear on their pages)
  - `chartSources(pagesUsed: number[], quotes: { page: number; quote: string }[], pages: ReadPage[], today: string): Source[]`
  - `chartTimeline(input: { kind: "award-chart" | "hotel-chart"; id: string; existing: Timeline | null; state: Record<string, unknown>; sources: Source[]; effective: string | null; today: string }): Timeline | null`
  - `interface ChartFindings { unfound: UnfoundPrice[]; removed: { zone: string; country: string }[]; dropped: string[]; disagreements: AwardExtraction["disagreements"] }`
  - `awardMarkdown(programName, pages, state, findings): string`, `hotelMarkdown(programName, pages, state, findings): string`

- [ ] **Step 1: Write the failing tests**

`pipelines/charts/check.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAwardPrices, checkDisagreements, checkHotelPrices, checkZones, chartSources, countryNames, statesPrice } from "./check.js";
import { extraction } from "./fixtures.js";

test("a price is found in its common written forms, not inside a bigger number", () => {
  assert.equal(statesPrice("Business: 75,000 miles", 75000), true);
  assert.equal(statesPrice("Business 75000", 75000), true);
  assert.equal(statesPrice("from 75k points", 75000), true);
  assert.equal(statesPrice("only 7.5K each way", 7500), true);
  assert.equal(statesPrice("costs 175,000 miles", 75000), false);
  assert.equal(statesPrice("costs 75,0001", 75000), false);
});

test("prices not stated on their page become null and are listed", () => {
  const { extraction: checked, unfound } = checkAwardPrices(extraction(), ["Economy 35,000 only"]);
  assert.equal(checked.tables[0].rows[0].prices.business, null);
  assert.equal(checked.tables[0].rows[0].prices.economy, 35000);
  assert.deepEqual(unfound, [{ where: "tables[0] North America → Asia 1", cabin: "business", price: 75000, page: 0 }]);
});

test("hotel prices are checked the same way", () => {
  const x = { pricing: "chart" as const, categories: [{ category: "1", prices: [{ season: "standard", points: 5000 }, { season: "peak", points: 6500 }], page: 0 }], dynamic_floor: null, dynamic_cap: null, notes: { free_night: null, other: null }, effective: null, quotes: [] };
  const { extraction: checked, unfound } = checkHotelPrices(x, ["Category 1: 5,000 points"]);
  assert.deepEqual(checked.categories[0].prices, [{ season: "standard", points: 5000 }, { season: "peak", points: null }]);
  assert.equal(unfound.length, 1);
});

test("a country is kept only if a page names it, by English name or common alias", () => {
  assert.ok(countryNames("US").includes("United States"));
  assert.ok(countryNames("GB").includes("UK"));
  const { extraction: checked, removed } = checkZones(extraction(), ["Flights from the USA to Japan"]);
  assert.deepEqual(checked.zones[0].countries, ["us"]);
  assert.deepEqual(removed, [{ zone: "North America", country: "CA" }]);
});

test("disagreements are kept only when both prices appear on their pages", () => {
  const x = extraction({
    disagreements: [
      { from: "North America", to: "Asia 1", cabin: "business", official: 75000, official_page: 0, other: 70000, other_page: 1 },
      { from: "North America", to: "Asia 1", cabin: "economy", official: 35000, official_page: 0, other: 30000, other_page: 1 },
    ],
  });
  assert.deepEqual(checkDisagreements(x, ["75,000 and 35,000", "70,000"]).map((d) => d.cabin), ["business"]);
});

test("official pages with a verified quote are primary; blogs are secondary without quotes", () => {
  const pages = [
    { url: "https://air.example/chart", kind: "official-page" as const, render: false, text: "Business class 75,000 miles" },
    { url: "https://blog.example/aeroplan", kind: "blog" as const, render: false, text: "Aeroplan business is 75,000" },
    { url: "https://air.example/other", kind: "official-page" as const, render: false, text: "Something else" },
  ];
  const sources = chartSources([0, 1, 2], [{ page: 0, quote: "Business class 75,000 miles" }, { page: 2, quote: "not on the page" }], pages, "2026-12-08");
  assert.deepEqual(sources.map((s) => [s.url, s.type, s.kind, s.quote]), [
    ["https://air.example/chart", "primary", "official-page", "Business class 75,000 miles"],
    ["https://blog.example/aeroplan", "secondary", "blog", null],
    ["https://air.example/other", "secondary", "official-page", null],
  ]);
});
```

`pipelines/charts/records.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { replay } from "../../src/replay.js";
import { awardChartState, source, timeline } from "../../src/test-fixtures.js";
import { chartTimeline } from "./records.js";

const ID = "global/award-charts/xa-miles";
const base = { kind: "award-chart" as const, id: ID, sources: [source()], today: "2026-12-08" };

test("a new chart starts on the stated effective date, or today", () => {
  const stated = chartTimeline({ ...base, existing: null, state: awardChartState(), effective: "2024-03-01" });
  assert.equal(stated?.initial.effective, "2024-03-01");
  assert.match(stated?.$schema ?? "", /award-chart\.schema\.json$/);
  assert.equal(chartTimeline({ ...base, existing: null, state: awardChartState(), effective: null })?.initial.effective, "2026-12-08");
  assert.equal(chartTimeline({ ...base, existing: null, state: awardChartState(), effective: "2027-01-01" })?.initial.effective, "2026-12-08");
  assert.equal(chartTimeline({ ...base, existing: null, state: awardChartState(), effective: "2024-02-30" })?.initial.effective, "2026-12-08");
});

test("an unchanged chart writes nothing; a changed one adds an event of top-level replacements", () => {
  const existing = timeline("award-chart", ID, awardChartState()) as never;
  assert.equal(chartTimeline({ ...base, existing, state: awardChartState(), effective: null }), null);
  const next = awardChartState({ one_way: "not-allowed" });
  const updated = chartTimeline({ ...base, existing, state: next, effective: null });
  assert.equal(updated?.events.length, 1);
  assert.deepEqual(updated?.events[0], { key: "chart-2026-12-08", announced: null, effective: "2026-12-08", audience: "all", changes: [{ op: "set", path: "/one_way", from: "allowed", to: "not-allowed" }], sources: [source()], note: null });
  assert.deepEqual(replay(updated as never, "new").state, next);
});
```

`pipelines/charts/report.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { awardChartState, hotelChartState } from "../../src/test-fixtures.js";
import { awardMarkdown, hotelMarkdown } from "./report.js";

const pages = [{ url: "https://air.example/chart", kind: "official-page" as const, render: false }];
const none = { unfound: [], removed: [], dropped: [], disagreements: [] };

test("the award report shows each table as a markdown table with zones and bands", () => {
  const md = awardMarkdown("XA Miles", pages, awardChartState() as never, none);
  assert.match(md, /## XA Miles award chart/);
  assert.match(md, /### Partners, one-way/);
  assert.match(md, /\| home \| asia \| 0–6,000 \| 35,000 \| — \| 75,000 \| none \|/);
  assert.match(md, /\| home \| asia \| 6,000\+ \|/);
  assert.match(md, /- \*\*home\*\*: US; not US-HI/);
  assert.match(md, /https:\/\/air\.example\/chart/);
});

test("the report lists every finding a reviewer must check", () => {
  const md = awardMarkdown("XA Miles", pages, awardChartState() as never, {
    unfound: [{ where: "tables[0] home → asia", cabin: "business", price: 75000, page: 0 }],
    removed: [{ zone: "asia", country: "CN" }],
    dropped: ["surcharge for unknown carrier ZZ"],
    disagreements: [{ from: "home", to: "asia", cabin: "business", official: 75000, official_page: 0, other: 70000, other_page: 1 }],
  });
  assert.match(md, /75,000 \(business, tables\[0\] home → asia\) is not on page 0; left unknown/);
  assert.match(md, /CN removed from zone asia/);
  assert.match(md, /surcharge for unknown carrier ZZ/);
  assert.match(md, /page 0 says 75,000; page 1 says 70,000/);
});

test("the hotel report shows a category by season table", () => {
  const md = hotelMarkdown("Hotel Points", pages, hotelChartState() as never, none);
  assert.match(md, /\| Category \| off-peak \| peak \| standard \|/);
  assert.match(md, /\| 1 \| 3,500 \| 6,500 \| 5,000 \|/);
  assert.match(md, /\| 2 \| 6,500 \| — \| 8,000 \|/);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test pipelines/charts/check.test.ts pipelines/charts/records.test.ts pipelines/charts/report.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement the checks**

`pipelines/charts/check.ts`:

```ts
import { CABINS } from "../../src/awards.js";
import type { Source } from "../../src/replay.js";
import { compactForMatch } from "../text/text.js";
import type { AwardExtraction, HotelExtraction, ReadPage } from "./extract.js";

export interface UnfoundPrice {
  where: string;
  cabin: string;
  price: number;
  page: number;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function priceForms(n: number): string[] {
  const forms = [n.toLocaleString("en-US"), String(n)];
  if (n >= 1000 && n % 500 === 0) forms.push(`${n / 1000}k`, `${n / 1000}K`);
  return forms;
}

export function statesPrice(text: string, n: number): boolean {
  return priceForms(n).some((form) => new RegExp(`(?<![0-9.,])${escape(form)}(?![0-9]|[.,][0-9])`).test(text));
}

export function checkAwardPrices(x: AwardExtraction, texts: string[]): { extraction: AwardExtraction; unfound: UnfoundPrice[] } {
  const copy = structuredClone(x);
  const unfound: UnfoundPrice[] = [];
  copy.tables.forEach((table, t) =>
    table.rows.forEach((row) => {
      for (const cabin of CABINS) {
        const price = row.prices[cabin];
        if (typeof price !== "number" || statesPrice(texts[row.page] ?? "", price)) continue;
        unfound.push({ where: `tables[${t}] ${row.from ?? "any"} → ${row.to ?? "any"}`, cabin, price, page: row.page });
        row.prices[cabin] = null;
      }
    }),
  );
  for (const key of ["dynamic_floor", "dynamic_cap"] as const) {
    const prices = copy[key];
    if (!prices) continue;
    for (const cabin of CABINS) {
      const price = prices[cabin];
      if (typeof price !== "number" || texts.some((text) => statesPrice(text, price))) continue;
      unfound.push({ where: key, cabin, price, page: -1 });
      prices[cabin] = null;
    }
  }
  return { extraction: copy, unfound };
}

export function checkHotelPrices(x: HotelExtraction, texts: string[]): { extraction: HotelExtraction; unfound: UnfoundPrice[] } {
  const copy = structuredClone(x);
  const unfound: UnfoundPrice[] = [];
  for (const category of copy.categories) {
    for (const entry of category.prices) {
      if (entry.points === null || statesPrice(texts[category.page] ?? "", entry.points)) continue;
      unfound.push({ where: `category ${category.category}`, cabin: entry.season, price: entry.points, page: category.page });
      entry.points = null;
    }
  }
  for (const key of ["dynamic_floor", "dynamic_cap"] as const) {
    const value = copy[key];
    if (value !== null && !texts.some((text) => statesPrice(text, value))) {
      unfound.push({ where: key, cabin: "night", price: value, page: -1 });
      copy[key] = null;
    }
  }
  return { extraction: copy, unfound };
}

const ALIASES: Record<string, string[]> = {
  US: ["USA", "U.S.", "United States of America", "continental US", "contiguous US"],
  GB: ["UK", "U.K.", "Great Britain", "Britain", "England"],
  KR: ["Korea", "Republic of Korea"],
  AE: ["UAE", "United Arab Emirates"],
  CZ: ["Czech Republic"],
  TR: ["Turkey", "Türkiye"],
  HK: ["Hong Kong"],
  MO: ["Macau", "Macao"],
  TW: ["Taiwan"],
  VN: ["Vietnam"],
  RU: ["Russia"],
  CN: ["China", "Mainland China"],
};
const displayNames = new Intl.DisplayNames(["en"], { type: "region" });

export function countryNames(code: string): string[] {
  const upper = code.trim().toUpperCase();
  const name = displayNames.of(upper);
  return [...(name && name !== upper ? [name] : []), ...(ALIASES[upper] ?? [])];
}

function namesCountry(text: string, code: string): boolean {
  const lower = text.toLowerCase();
  return countryNames(code).some((name) => new RegExp(`(?<![a-z])${escape(name.toLowerCase())}(?![a-z])`).test(lower));
}

export function checkZones(x: AwardExtraction, texts: string[]): { extraction: AwardExtraction; removed: { zone: string; country: string }[] } {
  const all = texts.join("\n");
  const copy = structuredClone(x);
  const removed: { zone: string; country: string }[] = [];
  for (const zone of copy.zones) {
    zone.countries = zone.countries.filter((code) => {
      if (namesCountry(all, code)) return true;
      removed.push({ zone: zone.slug, country: code.trim().toUpperCase() });
      return false;
    });
  }
  return { extraction: copy, removed };
}

export function checkDisagreements(x: AwardExtraction, texts: string[]): AwardExtraction["disagreements"] {
  return x.disagreements.filter((d) => statesPrice(texts[d.official_page] ?? "", d.official) && statesPrice(texts[d.other_page] ?? "", d.other));
}

export function chartSources(pagesUsed: number[], quotes: { page: number; quote: string }[], pages: ReadPage[], today: string): Source[] {
  return [...new Set(pagesUsed)]
    .filter((i) => pages[i] !== undefined)
    .sort((a, b) => a - b)
    .map((i) => {
      const page = pages[i];
      const official = page.kind === "official-page";
      const quote = official ? (quotes.find((q) => q.page === i && compactForMatch(page.text).includes(compactForMatch(q.quote)))?.quote ?? null) : null;
      return { url: page.url, archive_url: null, type: quote !== null ? "primary" : "secondary", kind: page.kind, accessed: today, quote };
    });
}
```

- [ ] **Step 4: Implement records and the report**

`pipelines/charts/records.ts`:

```ts
import { isDeepStrictEqual } from "node:util";
import { isValidFullDate } from "../../src/dates.js";
import { replay, type Source, type Timeline } from "../../src/replay.js";
import { SCHEMA_BASE } from "../../src/schema.js";

export function chartTimeline(input: {
  kind: "award-chart" | "hotel-chart";
  id: string;
  existing: Timeline | null;
  state: Record<string, unknown>;
  sources: Source[];
  effective: string | null;
  today: string;
}): Timeline | null {
  const effective = input.effective !== null && isValidFullDate(input.effective) && input.effective <= input.today ? input.effective : input.today;
  if (!input.existing) {
    return { $schema: `${SCHEMA_BASE}${input.kind}.schema.json`, id: input.id, initial: { effective, state: input.state, sources: input.sources }, events: [] };
  }
  const current = replay(input.existing, "new").state as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(current), ...Object.keys(input.state)])].sort();
  const changes = keys
    .filter((key) => !isDeepStrictEqual(current[key], input.state[key]))
    .map((key) => ({ op: "set" as const, path: `/${key}`, from: current[key], to: input.state[key] }));
  if (changes.length === 0) return null;
  const key = `chart-${effective}`;
  if (input.existing.events.some((e) => e.key === key)) throw new Error(`${input.id} already has an event "${key}"; merge or close the earlier PR first`);
  return { ...input.existing, events: [...input.existing.events, { key, announced: null, effective, audience: "all", changes, sources: input.sources, note: null }] };
}
```

`pipelines/charts/report.ts`:

```ts
import { CABINS, type AwardChartState, type HotelChartState, type Table } from "../../src/awards.js";
import type { UnfoundPrice } from "./check.js";
import type { AwardExtraction, ChartPage } from "./extract.js";

export interface ChartFindings {
  unfound: UnfoundPrice[];
  removed: { zone: string; country: string }[];
  dropped: string[];
  disagreements: AwardExtraction["disagreements"];
}

const n = (value: number): string => value.toLocaleString("en-US");
const cell = (value: number | string | null | undefined): string => (typeof value === "number" ? n(value) : value === "none" ? "none" : "—");

function tableTitle(table: Table): string {
  const carriers = typeof table.carriers === "object" ? table.carriers.carriers.join(", ") : table.carriers === "own" ? "Own flights" : table.carriers === "partners" ? "Partners" : "All airlines";
  return `${carriers}, ${table.trip}${table.season ? `, ${table.season}` : ""}`;
}

function findingsMarkdown(f: ChartFindings): string[] {
  const lines = [
    ...f.unfound.map((u) => `- ${n(u.price)} (${u.cabin}, ${u.where}) is not on page ${u.page}; left unknown`),
    ...f.removed.map((r) => `- ${r.country} removed from zone ${r.zone}: no page names it`),
    ...f.dropped.map((d) => `- ${d}`),
    ...f.disagreements.map((d) => `- ${d.from ?? "any"} → ${d.to ?? "any"} ${d.cabin}: page ${d.official_page} says ${n(d.official)}; page ${d.other_page} says ${n(d.other)} (official kept)`),
  ];
  return lines.length > 0 ? ["### Check these", "", ...lines, ""] : [];
}

const pagesMarkdown = (pages: ChartPage[]): string[] => ["### Sources", "", ...pages.map((p, i) => `- page ${i}: ${p.url} (${p.kind})`), ""];

export function awardMarkdown(programName: string, pages: ChartPage[], state: AwardChartState, findings: ChartFindings): string {
  const lines = [`## ${programName} award chart`, "", `Pricing: **${state.pricing}**. One-ways: ${state.one_way ?? "not stated"}. Distance basis: ${state.distance_basis ?? "—"}. Surcharges: ${state.surcharges.default ?? "not stated"}.`, ""];
  if (state.zones) {
    lines.push("### Zones", "");
    for (const [slug, z] of Object.entries(state.zones)) {
      const parts = [[...z.countries, ...z.regions, ...z.airports_include].join(", ")];
      const not = [...z.regions_exclude, ...z.airports_exclude];
      if (not.length > 0) parts.push(`not ${not.join(", ")}`);
      lines.push(`- **${slug}**: ${parts.join("; ")}`);
    }
    lines.push("");
  }
  for (const table of state.tables ?? []) {
    lines.push(`### ${tableTitle(table)}`, "", "| From | To | Miles | Economy | Premium | Business | First |", "|---|---|---|---|---|---|---|");
    for (const row of table.rows) {
      const band = row.distance ? (row.distance.max === null ? `${n(row.distance.min)}+` : `${n(row.distance.min)}–${n(row.distance.max)}`) : "any";
      lines.push(`| ${row.from ?? "any"} | ${row.to ?? "any"}${row.symmetric ? "" : " (one way)"} | ${band} | ${CABINS.map((c) => cell(row.prices[c])).join(" | ")} |`);
    }
    lines.push("");
  }
  if (state.dynamic) lines.push(`Dynamic floor: ${CABINS.map((c) => `${c} ${cell(state.dynamic?.floor?.[c])}`).join(", ")}. Cap: ${CABINS.map((c) => `${c} ${cell(state.dynamic?.cap?.[c])}`).join(", ")}.`, "");
  return [...lines, ...findingsMarkdown(findings), ...pagesMarkdown(pages)].join("\n");
}

export function hotelMarkdown(programName: string, pages: ChartPage[], state: HotelChartState, findings: ChartFindings): string {
  const lines = [`## ${programName} award chart`, "", `Pricing: **${state.pricing}**.`, ""];
  if (state.categories) {
    const seasons = [...new Set(Object.values(state.categories).flatMap((c) => Object.keys(c)))].sort();
    lines.push(`| Category | ${seasons.join(" | ")} |`, `|---|${seasons.map(() => "---").join("|")}|`);
    for (const [category, prices] of Object.entries(state.categories)) lines.push(`| ${category} | ${seasons.map((s) => cell(prices[s])).join(" | ")} |`);
    lines.push("");
  }
  if (state.dynamic) lines.push(`Dynamic: ${cell(state.dynamic.floor)} to ${cell(state.dynamic.cap)} points a night.`, "");
  return [...lines, ...findingsMarkdown(findings), ...pagesMarkdown(pages)].join("\n");
}
```

(`Table` is exported from `src/awards.ts` in Task 5.)

- [ ] **Step 5: Run the tests**

Run: `npx tsx --test pipelines/charts/check.test.ts pipelines/charts/records.test.ts pipelines/charts/report.test.ts`
Expected: PASS.

- [ ] **Step 6: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add pipelines/charts
git commit -m "feat(charts): check prices and zones against the source text

Every extracted price must appear on its page, every zone country must
be named, and official-versus-blog disagreements must be real. Anything
that fails is left unknown and listed in the PR, which renders each
table for side-by-side review."
```

---

### Task 10: The `charts` CLI, targets and the source finder

**Files:**
- Create: `pipelines/charts/sources.ts`, `pipelines/charts/sources.test.ts`, `pipelines/charts/targets.json`, `pipelines/charts/run.ts`, `pipelines/charts/run.test.ts`, `scripts/charts.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: Tasks 7–9; `pageText`, `validateWrites`, `validationSummary`, `restoreTree` (`pipelines/partners/steps.ts`); `ensureCleanBase`, `openPullRequest`, `type Run` (`pipelines/backfill/pr.ts`); `recordRun`, `formatCost` (`pipelines/cost/cost.ts`).
- Produces:
  - `type Targets = Record<string, { name: string; pages: ChartPage[] }>`; `loadTargets(file): Targets`; `saveTargets(file, targets)` (sorted keys, 2-space JSON, trailing newline)
  - `SOURCE_SYSTEM_PROMPT`, `findChartSources(ask, programName, kind: "airline" | "hotel"): Promise<ChartPage[]>`
  - `readSource(page, deps: { fetcher: Fetcher; renderer: { renderUrl(url: string): Promise<string> }; fetchBytes: BytesFetch }): Promise<string>`
  - `buildChart(input: { program: string; programName: string; kind: "award-chart" | "hotel-chart"; pages: ReadPage[]; ask: StructuredAsk; knownCarriers: Set<string>; existing: Timeline | null; today: string }): Promise<{ timeline: Timeline | null; markdown: string }>` in `pipelines/charts/run.ts`
  - `npm run charts -- <program-id> [--dry-run] [--via session|api]`

- [ ] **Step 1: Write the failing tests**

`pipelines/charts/sources.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AskRequest, StructuredAsk } from "./ask.js";
import { findChartSources, loadTargets, readSource, saveTargets } from "./sources.js";

const scripted = (output: unknown): StructuredAsk & { seen: AskRequest<unknown>[] } => {
  const seen: AskRequest<unknown>[] = [];
  return {
    seen,
    ask: async <T>(req: AskRequest<T>) => {
      seen.push(req as AskRequest<unknown>);
      return req.schema.parse(output);
    },
    report: () => ({ calls: 0, inputTokens: 0, outputTokens: 0, usd: 0, apiEquivalentUsd: 0 }),
  };
};

test("the finder searches the web and keeps up to four https pages", async () => {
  const ask = scripted({ pages: [
    { url: "https://www.aircanada.com/aeroplan/chart", kind: "official-page", render: true },
    { url: "http://insecure.example/chart", kind: "blog", render: false },
    { url: "https://a.example/1", kind: "blog", render: false },
    { url: "https://a.example/2", kind: "blog", render: false },
    { url: "https://a.example/3", kind: "forum", render: false },
    { url: "https://a.example/4", kind: "blog", render: false },
  ] });
  const pages = await findChartSources(ask, "Aeroplan", "airline");
  assert.equal(ask.seen[0].tools, "WebSearch,WebFetch");
  assert.deepEqual(pages.map((p) => p.url), ["https://www.aircanada.com/aeroplan/chart", "https://a.example/1", "https://a.example/2", "https://a.example/3"]);
});

test("targets round-trip through disk with sorted keys", () => {
  const file = join(mkdtempSync(join(tmpdir(), "targets-")), "targets.json");
  saveTargets(file, { "global/programs/b": { name: "B", pages: [] }, "global/programs/a": { name: "A", pages: [] } });
  assert.match(readFileSync(file, "utf-8"), /^\{\n  "global\/programs\/a"/);
  assert.deepEqual(Object.keys(loadTargets(file)), ["global/programs/a", "global/programs/b"]);
});

test("PDF links are read as PDFs; other pages through the fetcher", async () => {
  const calls: string[] = [];
  const deps = {
    fetcher: { get: async (url: string) => (calls.push(`get ${url}`), { status: 200, body: "<p>Business 75,000</p>", url, fetchedAt: "x" }) },
    renderer: { renderUrl: async (url: string) => (calls.push(`render ${url}`), "<p>rendered</p>") },
    fetchBytes: async (url: string) => (calls.push(`pdf ${url}`), { status: 404, bytes: new Uint8Array() }),
  };
  assert.match(await readSource({ url: "https://a.example/chart", kind: "blog", render: false }, deps as never), /Business 75,000/);
  await assert.rejects(readSource({ url: "https://a.example/chart.pdf", kind: "official-page", render: false }, deps as never), /HTTP 404/);
  assert.deepEqual(calls, ["get https://a.example/chart", "pdf https://a.example/chart.pdf"]);
});
```

`pipelines/charts/run.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AskRequest, StructuredAsk } from "./ask.js";
import { extraction } from "./fixtures.js";
import { buildChart } from "./run.js";

const askReturning = (output: unknown): StructuredAsk => ({
  ask: async <T>(req: AskRequest<T>) => req.schema.parse(output),
  report: () => ({ calls: 1, inputTokens: 0, outputTokens: 0, usd: 0, apiEquivalentUsd: 0 }),
});

const pages = [{ url: "https://air.example/chart", kind: "official-page" as const, render: false, text: "North America to Japan. Economy 35,000. Business 75,000. Business 75,000 Canada" }];

test("buildChart checks, converts and writes a new chart with an official source", async () => {
  const { timeline, markdown } = await buildChart({
    program: "global/programs/aeroplan",
    programName: "Aeroplan",
    kind: "award-chart",
    pages,
    ask: askReturning(extraction()),
    knownCarriers: new Set(["global/carriers/lh"]),
    existing: null,
    today: "2026-12-08",
  });
  assert.equal(timeline?.id, "global/award-charts/aeroplan");
  assert.equal((timeline?.initial.state as any).tables[0].rows[0].prices.business, 75000);
  assert.deepEqual(timeline?.initial.sources.map((s) => s.type), ["primary"]);
  assert.match(markdown, /## Aeroplan award chart/);
});

test("buildChart refuses a chart no page supports", async () => {
  const empty = extraction({ quotes: [], tables: [] });
  await assert.rejects(
    buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(empty), knownCarriers: new Set(), existing: null, today: "2026-12-08" }),
    /no page/,
  );
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test pipelines/charts/sources.test.ts pipelines/charts/run.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement sources and the run step**

`pipelines/charts/targets.json`: `{}` followed by a newline.

`pipelines/charts/sources.ts`:

```ts
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { Fetcher } from "../fetch/http.js";
import { pageText } from "../partners/steps.js";
import type { StructuredAsk } from "./ask.js";
import type { ChartPage } from "./extract.js";
import { isPdfUrl, pdfText, type BytesFetch } from "./pdf.js";

export type Targets = Record<string, { name: string; pages: ChartPage[] }>;

export function loadTargets(file: string): Targets {
  return JSON.parse(readFileSync(file, "utf-8")) as Targets;
}

export function saveTargets(file: string, targets: Targets): void {
  const sorted = Object.fromEntries(Object.entries(targets).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
}

export const SOURCE_SYSTEM_PROMPT = `You find pages that state one loyalty program's award prices. Use web search and web fetch.
Look first for the program's own award chart pages or PDFs, then established points-and-miles sites (for example One Mile at a Time, Frequent Miler, The Points Guy, Upgraded Points, View from the Wing).
Return up to 4 pages you fetched that state the prices themselves, not pages that only mention them. kind is "official-page" for the program's own site, "blog" for points sites, "forum" for forums such as FlyerTalk. render is true if the page shows its prices only after JavaScript runs.
If the program says it prices awards dynamically, return the page that says so.`;

const sourcesSchema = z.object({
  pages: z.array(z.object({ url: z.string(), kind: z.enum(["official-page", "blog", "forum"]), render: z.boolean() })),
});

export async function findChartSources(ask: StructuredAsk, programName: string, kind: "airline" | "hotel"): Promise<ChartPage[]> {
  const { pages } = await ask.ask({ system: SOURCE_SYSTEM_PROMPT, user: `Program: ${programName} (${kind})`, schema: sourcesSchema, where: `sources for ${programName}`, tools: "WebSearch,WebFetch" });
  return pages.filter((p) => p.url.startsWith("https://")).slice(0, 4);
}

export async function readSource(page: ChartPage, deps: { fetcher: Fetcher; renderer: { renderUrl(url: string): Promise<string> }; fetchBytes: BytesFetch }): Promise<string> {
  if (!isPdfUrl(page.url)) return pageText(page, deps.fetcher, deps.renderer);
  const response = await deps.fetchBytes(page.url);
  if (response.status !== 200) throw new Error(`${page.url} returned HTTP ${response.status}`);
  return pdfText(response.bytes);
}
```

`pipelines/charts/run.ts`:

```ts
import type { Timeline } from "../../src/replay.js";
import type { StructuredAsk } from "./ask.js";
import { chartSources, checkAwardPrices, checkDisagreements, checkHotelPrices, checkZones } from "./check.js";
import { extractAward, extractHotel, toAwardState, toHotelState, type ReadPage } from "./extract.js";
import { chartTimeline } from "./records.js";
import { awardMarkdown, hotelMarkdown } from "./report.js";

export async function buildChart(input: {
  program: string;
  programName: string;
  kind: "award-chart" | "hotel-chart";
  pages: ReadPage[];
  ask: StructuredAsk;
  knownCarriers: Set<string>;
  existing: Timeline | null;
  today: string;
}): Promise<{ timeline: Timeline | null; markdown: string }> {
  const texts = input.pages.map((p) => p.text);
  const id = `global/${input.kind === "award-chart" ? "award-charts" : "hotel-charts"}/${input.program.slice(input.program.lastIndexOf("/") + 1)}`;
  if (input.kind === "award-chart") {
    const raw = await extractAward(input.ask, input.programName, input.pages);
    const priced = checkAwardPrices(raw, texts);
    const zoned = checkZones(priced.extraction, texts);
    const { state, dropped } = toAwardState(zoned.extraction, input.program, input.knownCarriers);
    const used = [...zoned.extraction.tables.flatMap((t) => t.rows.map((r) => r.page)), ...zoned.extraction.quotes.map((q) => q.page)];
    const sources = chartSources(used, zoned.extraction.quotes, input.pages, input.today);
    if (sources.length === 0) throw new Error(`${input.programName}: no page supports the chart; check the sources`);
    const findings = { unfound: priced.unfound, removed: zoned.removed, dropped, disagreements: checkDisagreements(raw, texts) };
    return { timeline: chartTimeline({ kind: input.kind, id, existing: input.existing, state: state as never, sources, effective: raw.effective, today: input.today }), markdown: awardMarkdown(input.programName, input.pages, state, findings) };
  }
  const raw = await extractHotel(input.ask, input.programName, input.pages);
  const priced = checkHotelPrices(raw, texts);
  const { state, dropped } = toHotelState(priced.extraction, input.program);
  if (state.pricing === "chart" && state.categories === null) throw new Error(`${input.programName}: no category prices found on the pages`);
  const used = [...priced.extraction.categories.map((c) => c.page), ...priced.extraction.quotes.map((q) => q.page)];
  const sources = chartSources(used, priced.extraction.quotes, input.pages, input.today);
  if (sources.length === 0) throw new Error(`${input.programName}: no page supports the chart; check the sources`);
  const findings = { unfound: priced.unfound, removed: [], dropped, disagreements: [] };
  return { timeline: chartTimeline({ kind: input.kind, id, existing: input.existing, state: state as never, sources, effective: raw.effective, today: input.today }), markdown: hotelMarkdown(input.programName, input.pages, state, findings) };
}
```

- [ ] **Step 4: Write the CLI**

`scripts/charts.ts`:

```ts
import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import { loadDataset, stateOf } from "../src/dataset.js";
import type { Timeline } from "../src/replay.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { ApiAsk, SessionAsk, type StructuredAsk } from "../pipelines/charts/ask.js";
import { fetchBytes } from "../pipelines/charts/pdf.js";
import { buildChart } from "../pipelines/charts/run.js";
import { findChartSources, loadTargets, readSource, saveTargets } from "../pipelines/charts/sources.js";
import { formatCost, recordRun } from "../pipelines/cost/cost.js";
import { Budget } from "../pipelines/extract/budget.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { restoreTree, validateWrites, validationSummary } from "../pipelines/partners/steps.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const viaIndex = args.indexOf("--via");
const via = viaIndex >= 0 ? args[viaIndex + 1] : "session";
const program = args.find((a, i) => !a.startsWith("--") && i !== viaIndex + 1);
const dryRun = args.includes("--dry-run");
if (!program || (via !== "session" && via !== "api")) throw new Error("Usage: npm run charts -- <program-id> [--dry-run] [--via session|api]");

const dataDir = join(root, "data");
const { dataset } = loadDataset(dataDir);
const programEntity = dataset.entities.get(program);
if (programEntity?.kind !== "program") throw new Error(`Unknown program "${program}"`);
const programState = stateOf(programEntity) as { name: { en: string }; type: string };
if (programState.type !== "airline" && programState.type !== "hotel") throw new Error(`${program} is a ${programState.type} program; charts cover airline and hotel programs`);
const kind = programState.type === "airline" ? "award-chart" : "hotel-chart";
const programName = programState.name.en;

const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun) await ensureCleanBase(run);

const today = new Date().toISOString().slice(0, 10);
const budget = new Budget(10);
const ask: StructuredAsk = via === "api" ? new ApiAsk(new Anthropic(), budget) : new SessionAsk();
const targetsFile = join(root, "pipelines/charts/targets.json");
const targets = loadTargets(targetsFile);
const fetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "charts-"))) });
const renderer = new PlaywrightRenderer();

try {
  let found = false;
  if (!targets[program]) {
    const pages = await findChartSources(ask, programName, programState.type as "airline" | "hotel");
    if (pages.length === 0) throw new Error(`No sources found for ${programName}; add pages to pipelines/charts/targets.json by hand`);
    targets[program] = { name: programName, pages };
    found = true;
    console.log(`Found sources:\n${pages.map((p) => `- ${p.url} (${p.kind})`).join("\n")}`);
  }
  const read = [];
  for (const page of targets[program].pages) {
    try {
      read.push({ ...page, text: await readSource(page, { fetcher, renderer, fetchBytes }) });
    } catch (error) {
      console.log(`Skipped ${page.url}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (read.length === 0) throw new Error(`None of ${programName}'s source pages could be read`);
  const id = `global/${kind === "award-chart" ? "award-charts" : "hotel-charts"}/${program.slice(program.lastIndexOf("/") + 1)}`;
  const path = join(dataDir, `${id}.json`);
  const existing = existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as Timeline) : null;
  const knownCarriers = new Set([...dataset.entities.values()].filter((e) => e.kind === "carrier").map((e) => e.id));
  const { timeline, markdown } = await buildChart({ program, programName, kind, pages: read, ask, knownCarriers, existing, today });
  console.log(markdown);
  if (!timeline) {
    console.log("Chart unchanged; no PR.");
  } else {
    const issues = validateWrites(dataDir, new Map([[id, timeline]]));
    if (dryRun) {
      console.log(validationSummary(issues));
    } else {
      if (issues.length > 0) throw new Error(validationSummary(issues));
      const files = [`data/${id}.json`];
      const created = existing ? [] : files.slice();
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, formatJson(timeline));
      if (found) {
        saveTargets(targetsFile, targets);
        files.push("pipelines/charts/targets.json");
      }
      const bodyFile = join(mkdtempSync(join(tmpdir(), "charts-body-")), "body.md");
      writeFileSync(bodyFile, markdown);
      try {
        console.log(`Opened ${await openPullRequest(run, { id: program, files, bodyFile, kind: "chart" })}`);
      } catch (error) {
        await restoreTree(run, files.filter((f) => !created.includes(f)), created, root).catch((e) => console.error(`Could not restore the working tree: ${e}`));
        throw error;
      }
    }
  }
} finally {
  await renderer.close();
  const report = ask.report();
  const cost = { ...report, storeHits: 0 };
  if (recordRun(join(root, ".cache/costs.jsonl"), { ...cost, date: today, command: "charts", subject: program, via })) console.log(formatCost(cost));
}
```

If `recordRun`'s entry type or `formatCost`'s argument differ from this shape, match `scripts/partners.ts` and `scripts/leads.ts` exactly (they are the reference for session-cost recording).

`package.json` scripts: `"charts": "tsx scripts/charts.ts"`.

- [ ] **Step 5: Run the tests**

Run: `npx tsx --test pipelines/charts/sources.test.ts pipelines/charts/run.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add pipelines/charts scripts/charts.ts package.json
git commit -m "feat(charts): npm run charts opens one PR per program

Sources come from pipelines/charts/targets.json or, when a program has
none, a session web search whose results are saved there. Pages are read
as HTML, rendered HTML or PDF, checked, converted and validated before
the PR opens."
```

---

### Task 11: Build index names and the watcher tie-in

**Files:**
- Modify: `src/build.ts`, `pipelines/watch/targets.ts`, `pipelines/watch/check.ts`
- Test: `src/build.test.ts`, `pipelines/watch/targets.test.ts`, `pipelines/watch/check.test.ts`

**Interfaces:**
- Consumes: `chartWorld()` (Task 2); `pipelines/charts/targets.json` format (Task 10).
- Produces: index entries for charts named after their program ("XA Miles award chart"); the airports entry named "Airports"; `WatchTarget.kind` gains `"chart"`; `chartTitle(id)` = `Award chart page changed: <id>`.

- [ ] **Step 1: Write the failing tests**

`src/build.test.ts`:

```ts
test("charts are indexed under their program's name, with verified, and airports are copied", () => {
  const { dataset } = loadDataset(writeData(chartWorld()));
  const files = buildOutputs(dataset, "2026-12-08");
  const index = JSON.parse(files.get("index.json") as string).entities as { id: string; name: string | null; verified?: boolean }[];
  const chart = index.find((e) => e.id === "global/award-charts/xa-miles");
  assert.equal(chart?.name, "Test Air Miles award chart");
  assert.equal(chart?.verified, true);
  assert.equal(index.find((e) => e.id === "global/hotel-charts/hotel-points")?.name, "Hotel Points award chart");
  assert.equal(index.find((e) => e.id === "global/geo/airports")?.name, "Airports");
  assert.ok(files.has("current/global/award-charts/xa-miles.json"));
  assert.ok(files.has("current/global/geo/airports.json"));
});
```

`pipelines/watch/targets.test.ts`:

```ts
test("official pages of existing charts are watched as chart targets", () => {
  const root = fixtureRoot();
  mkdirSync(join(root, "data/global/award-charts"), { recursive: true });
  mkdirSync(join(root, "pipelines/charts"), { recursive: true });
  writeFileSync(join(root, "data/global/award-charts/aeroplan.json"), JSON.stringify({ $schema: "x", id: "global/award-charts/aeroplan", initial: { effective: "2026-12-08", state: { program: "global/programs/aeroplan" }, sources: [] }, events: [] }));
  writeFileSync(join(root, "pipelines/charts/targets.json"), JSON.stringify({
    "global/programs/aeroplan": { name: "Aeroplan", pages: [{ url: "https://www.aircanada.com/chart", kind: "official-page", render: true }, { url: "https://blog.example/aeroplan", kind: "blog", render: false }] },
    "global/programs/no-chart-yet": { name: "Later", pages: [{ url: "https://later.example/chart", kind: "official-page", render: false }] },
  }));
  const charts = watchTargets(root, { render: [] }).filter((t) => t.kind === "chart");
  assert.deepEqual(charts, [{ kind: "chart", id: "global/award-charts/aeroplan", file: "data/global/award-charts/aeroplan.json", name: "Aeroplan award chart", url: "https://www.aircanada.com/chart", render: true, program: null }]);
});
```

`pipelines/watch/check.test.ts`:

```ts
test("a chart page change opens a chart issue, not a PR", async () => {
  const CHART: WatchTarget = { kind: "chart", id: "global/award-charts/aeroplan", file: "data/global/award-charts/aeroplan.json", name: "Aeroplan award chart", url: "https://www.aircanada.com/chart", render: false, program: null };
  const d = deps({ readMain: () => JSON.stringify({ $schema: "x", id: CHART.id, initial: { effective: "2026-12-08", state: {}, sources: [] }, events: [] }) } as never);
  await d.blobs.put(blobKey(CHART.url), "old chart");
  d.status.pages[CHART.url] = { hash: "old", checked: "2026-11-30", changed: null, saved: null, failing: false, okStreak: 0 };
  assert.equal(await checkPage(CHART, d), "program-change");
  assert.equal(d.forge.issues[0].title, "Award chart page changed: global/award-charts/aeroplan");
  assert.equal(d.forge.prs.size, 0);
});
```

(If `deps()` in `pipelines/watch/fixtures.ts` already provides `readMain`, pass the override through its `over` argument as shown; if `ScriptedTriage` must return "substantive", set `triage` in the override the same way the program test does — copy its setup line for line.)

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/build.test.ts pipelines/watch/targets.test.ts pipelines/watch/check.test.ts`
Expected: FAIL (names are null; no chart targets; `kind: "chart"` not assignable).

- [ ] **Step 3: Implement**

`src/build.ts`: replace `name: englishName(state)` in the index entry with `name: indexName(dataset, entity.kind, state)`, adding:

```ts
function indexName(dataset: Dataset, kind: string, state: State): string | null {
  if (kind === "airports") return "Airports";
  if (kind !== "award-chart" && kind !== "hotel-chart") return englishName(state);
  const program = dataset.entities.get(state.program as string);
  const name = program ? englishName((stateOf(program) ?? {}) as State) : null;
  return name ? `${name} award chart` : null;
}
```

`pipelines/watch/targets.ts`: widen `kind` to `"card" | "program" | "chart"`, and at the end of `watchTargets`, before the return, add chart targets:

```ts
  const charts: WatchTarget[] = [];
  const targetsFile = join(root, "pipelines/charts/targets.json");
  const chartTargets = existsSync(targetsFile) ? (JSON.parse(readFileSync(targetsFile, "utf-8")) as Record<string, { name: string; pages: { url: string; kind: string; render: boolean }[] }>) : {};
  for (const [program, entry] of Object.entries(chartTargets).sort(([a], [b]) => a.localeCompare(b))) {
    const slug = program.slice(program.lastIndexOf("/") + 1);
    const file = ["award-charts", "hotel-charts"].map((folder) => `data/global/${folder}/${slug}.json`).find((f) => existsSync(join(root, f)));
    if (!file) continue;
    for (const page of entry.pages.filter((p) => p.kind === "official-page")) {
      charts.push({ kind: "chart", id: file.slice("data/".length, -".json".length), file, name: `${entry.name} award chart`, url: page.url, render: page.render || hosts.render.includes(new URL(page.url).host), program: null });
    }
  }
  return [...cards, ...programs.filter((p) => earnedInto.has(p.id)), ...charts];
```

(import `existsSync` from `node:fs`).

`pipelines/watch/check.ts`: add `export const chartTitle = (id: string): string => \`Award chart page changed: ${id}\`;` next to `programTitle`, and change the `else if (target.kind === "program")` branch to `else if (target.kind !== "card")`, using `target.kind === "chart" ? chartTitle(target.id) : programTitle(target.id)` as the issue title. Leave the outcome as `"program-change"`. In `runPages`, the stale-card loop already filters `kind === "card"`; no change there.

- [ ] **Step 4: Run the tests**

Run: `npx tsx --test src/build.test.ts pipelines/watch/targets.test.ts pipelines/watch/check.test.ts`
Expected: PASS.

- [ ] **Step 5: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add src pipelines/watch
git commit -m "feat(watch): watch official award chart pages

A changed chart page opens an issue with the diff; running npm run
charts for that program turns it into a dated event. The build index
names charts after their programs."
```

---

### Task 12: The accuracy gate (operational; live pages and the session)

**Files:**
- Create: `pipelines/charts/golden/<slug>.json` and `pipelines/charts/golden/<slug>.page-<n>.txt` for `aeroplan`, `ana-mileage-club`, `world-of-hyatt`; `scripts/eval-charts.ts`
- Modify: `package.json` (`"eval:charts": "tsx scripts/eval-charts.ts"`), `pipelines/charts/targets.json`

This task needs the controller, not a subagent: it reads live pages and builds the expected charts by hand.

- [ ] **Step 1: Write the eval script**

`scripts/eval-charts.ts` loads every `pipelines/charts/golden/*.json` (`{ program, programName, kind, pages: [{ url, kind, render, text_file }], expected }`), reads each `text_file`, runs `buildChart` with `existing: null` and a `SessionAsk` (or `ApiAsk` with `--via api`), and compares `timeline.initial.state` with `expected`, ignoring `notes`. It prints each differing JSON path with expected and actual values, a per-program `match`/`MISMATCH (n cells)`, the session cost, and exits 1 on any mismatch.

```ts
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { loadDataset } from "../src/dataset.js";
import { SessionAsk } from "../pipelines/charts/ask.js";
import { buildChart } from "../pipelines/charts/run.js";

const root = join(import.meta.dirname, "..");
const dir = join(root, "pipelines/charts/golden");
const { dataset } = loadDataset(join(root, "data"));
const knownCarriers = new Set([...dataset.entities.values()].filter((e) => e.kind === "carrier").map((e) => e.id));
const ask = new SessionAsk();

function diff(path: string, expected: unknown, actual: unknown, out: string[]): void {
  if (isDeepStrictEqual(expected, actual)) return;
  if (expected && actual && typeof expected === "object" && typeof actual === "object") {
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) diff(`${path}/${key}`, (expected as any)[key], (actual as any)[key], out);
    return;
  }
  out.push(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

let failed = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const golden = JSON.parse(readFileSync(join(dir, file), "utf-8"));
  const pages = golden.pages.map((p: any) => ({ url: p.url, kind: p.kind, render: p.render, text: readFileSync(join(dir, p.text_file), "utf-8") }));
  const { timeline } = await buildChart({ program: golden.program, programName: golden.programName, kind: golden.kind, pages, ask, knownCarriers, existing: null, today: "2026-12-08" });
  const { notes: _a, ...actual } = (timeline?.initial.state ?? {}) as Record<string, unknown>;
  const { notes: _b, ...expected } = golden.expected;
  const out: string[] = [];
  diff("", expected, actual, out);
  console.log(`${golden.programName}: ${out.length === 0 ? "match" : `MISMATCH (${out.length} cells)`}`);
  for (const line of out) console.log(`  ${line}`);
  if (out.length > 0) failed += 1;
}
console.log(`Session calls: ${ask.report().calls}, API-equivalent $${ask.report().apiEquivalentUsd.toFixed(2)}`);
process.exit(failed > 0 ? 1 : 0);
```

Run `npm run typecheck`. Commit the script with `package.json`.

- [ ] **Step 2: Build the three goldens by hand**

For each of Aeroplan, ANA Mileage Club and World of Hyatt:
1. Find the official chart page or PDF. If it refuses automated reads (Hyatt did before), use the best-known blog guide instead and mark it `kind: "blog"`; never spoof a user agent.
2. Save the text the pipeline would read (`readSource`) to `<slug>.page-0.txt` (and more pages if needed).
3. Write `expected` by reading the chart yourself, cell by cell, in the §3.1/§4 state shape. Record the page and date you read it from in the golden's `pages`.
4. Add the same pages to `pipelines/charts/targets.json`.

- [ ] **Step 3: Run the gate**

Run: `npm run eval:charts`
Expected: three `match` lines. For each mismatch, decide whether the golden or the pipeline is wrong. Fix prompts or conversion (with a unit test for any code change), and rerun until all three match. Stop after three full rounds without convergence and report the remaining cells to your human partner.

- [ ] **Step 4: Commit and open a PR**

```bash
git add pipelines/charts/golden scripts/eval-charts.ts package.json pipelines/charts/targets.json
git commit -m "test(charts): three hand-checked charts gate the bulk run"
```

Push the branch and open the PR for the whole plan (Tasks 1–12). Merging needs your human partner's approval.

---

### Task 13: The bulk run (operational; one PR per program; merges need approval)

Runs on `main` after the Task 12 PR merges. Order: the Japan-relevant airline programs first (Aeroplan, ANA, JAL, Alaska/Atmos, American AAdvantage, Avianca LifeMiles, Virgin Atlantic, United, Cathay, Singapore, Turkish, British Airways, Iberia, Qantas, Etihad), then the remaining airline programs alphabetically, then the 9 hotel programs.

- [ ] **Step 1: For each program**

Run: `npm run charts -- global/programs/<slug>`
Read the PR body's "Check these" list and spot-check three cells against the source. Merge per the standing permission for data PRs (ask if the merge is blocked). If the run fails on sources, add pages to `targets.json` by hand and rerun; after three failures, record the program as `unknown` with the reason in the follow-up notes and move on.

- [ ] **Step 2: After the last program**

Run: `npm run validate`, then the live smoke check:

```bash
npx tsx -e 'import { loadDataset } from "./src/dataset.ts"; import { awardOptions } from "./src/awards.ts"; const { dataset } = loadDataset("data"); console.log(JSON.stringify(awardOptions(dataset, { from: "SFO", to: "HND", cabin: "business", carrier: "global/carriers/nh" }).map((q) => [q.program, q.status, (q as any).points ?? null]), null, 1));'
```

Expected: Aeroplan (and others) `priced` for ANA business SFO→HND. Report the list, the count of programs by `chart` / `dynamic` / `unknown`, and the session cost to your human partner.

---

## Self-review notes

- Spec coverage: §3 (Task 2 schemas, Task 5–6 types), §4 (Task 2, Task 6 `hotelPrice`), §5.1 (Task 1), §5.2 (Task 3, Task 4 overlap check), §5.3 (Task 3 distance, Task 5 edge flag, Task 6 `via`), §6.1–6.3 (Tasks 5–6), §7.1 (Tasks 7–10), §7.2 (Task 12), §7.3 (Task 11, refined to an issue), §8 (Tasks 1, 2, 4, 11; spec docs in Task 2), §9 (tests across Tasks 1–11; the gate in Task 12; the smoke check in Task 13).
- Types used across tasks: `AwardChartState`, `HotelChartState`, `Table`, `CarrierSet`, `Prices`, `CABINS` (exported by Tasks 5–6, consumed by 8–9); `ReadPage`/`ChartPage` (Task 8, consumed by 9–10); `StructuredAsk` (Task 7, consumed by 8, 10, 12); `buildChart` (Task 10, consumed by 12).
