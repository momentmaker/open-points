import { test } from "node:test";
import assert from "node:assert/strict";
import { createSchemaValidator } from "../../src/schema.js";
import { AWARD_SYSTEM_PROMPT, HOTEL_SYSTEM_PROMPT, awardExtractionSchema, canonicalAwardState, canonicalHotelState, chartMessage, resolveUnit, slugify, toAwardState, toHotelState, type HotelExtraction } from "./extract.js";
import { zonesOf, type Airport, type ListedZone, type Zone } from "../../src/geo.js";
import { airport, airportsFile, chartWorld, TEST_AIRPORTS, timeline, writeData } from "../../src/test-fixtures.js";
import { validateWrites } from "../partners/steps.js";
import { checkAwardPrices } from "./check.js";
import { extraction, prices } from "./fixtures.js";
import { compareAwardRuns } from "./compare.js";

const KNOWN = new Set(["global/carriers/lh", "global/carriers/nh"]);
const listed = (zones: Record<string, Zone> | null | undefined, slug: string): ListedZone => zones?.[slug] as ListedZone;

test("slugify lowercases and hyphenates", () => {
  assert.equal(slugify("Asia 1"), "asia-1");
  assert.equal(slugify("  North America & Hawaii "), "north-america-hawaii");
});

test("an extraction becomes a valid chart state with normalized slugs and codes", () => {
  const { state, dropped } = toAwardState(extraction(), "global/programs/aeroplan", KNOWN);
  assert.deepEqual(Object.keys(state.zones ?? {}), ["asia-1", "north-america"]);
  assert.deepEqual(listed(state.zones, "north-america").countries, ["CA", "US"]);
  assert.deepEqual(state.tables?.[0].rows[0], { from: "asia-1", to: "north-america", symmetric: true, distance: null, prices: prices(35000, 75000) });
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
  const x = extraction({ seasons: [{ slug: "Peak", start: "2027-03-14", end: "2027-04-06", recurring: false }, { slug: "peak", start: "2027-12-15", end: "2028-01-05", recurring: false }] });
  x.tables.push({ ...x.tables[0], season: "Peak" }, { ...x.tables[0], season: "Shoulder" });
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.seasons, { peak: [{ start: "2027-03-14", end: "2027-04-06" }, { start: "2027-12-15", end: "2028-01-05" }] });
  assert.deepEqual(state.tables?.map((t) => t.season), [null, "peak"]);
  assert.ok(dropped.some((d) => /shoulder/.test(d)));
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
});

test("a season given without a year is kept as a recurring range; an impossible one is dropped and reported", () => {
  const x = extraction({ seasons: [
    { slug: "Off-peak", start: "01-10", end: "03-14", recurring: true },
    { slug: "Off-peak", start: "02-30", end: "03-14", recurring: true },
    { slug: "Off-peak", start: "01-10", end: "03-14", recurring: false },
  ] });
  x.tables.push({ ...x.tables[0], season: "Off-peak" });
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.seasons, { "off-peak": [{ start: "01-10", end: "03-14", recurring: true }] });
  assert.equal(dropped.filter((d) => /not a valid date range/.test(d)).length, 2);
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
});

test("canonical seasons merge ranges only within the same form", () => {
  const { state } = toAwardState(extraction({ seasons: [
    { slug: "Peak", start: "2027-03-01", end: "2027-03-10", recurring: false },
    { slug: "Peak", start: "2027-03-11", end: "2027-03-20", recurring: false },
    { slug: "Peak", start: "03-01", end: "03-10", recurring: true },
    { slug: "Peak", start: "03-05", end: "03-20", recurring: true },
  ], tables: [{ ...extraction().tables[0], season: "Peak" }] }), "global/programs/aeroplan", KNOWN);
  assert.deepEqual(canonicalAwardState(state).seasons, { peak: [{ start: "2027-03-01", end: "2027-03-20" }, { start: "03-01", end: "03-20", recurring: true }] });
});

test("each extracted unit becomes a chart unit", () => {
  const unitOf = (over: Parameters<typeof extraction>[0]) => toAwardState(extraction(over), "global/programs/aeroplan", KNOWN).state.unit;
  assert.deepEqual(unitOf({}), { kind: "points" });
  assert.deepEqual(unitOf({ unit_kind: "currency", unit_currency: " nzd " }), { kind: "currency", currency: "NZD" });
  assert.deepEqual(unitOf({ unit_kind: "named", unit_name: " Airpoints Dollars " }), { kind: "named", name: "Airpoints Dollars" });
});

test("resolveUnit returns null for a unit the model left incomplete", () => {
  for (const over of [{ unit_kind: "currency" as const, unit_currency: null }, { unit_kind: "currency" as const, unit_currency: "dollars" }, { unit_kind: "named" as const, unit_name: "  " }]) {
    assert.equal(resolveUnit(extraction(over)), null, JSON.stringify(over));
  }
});

test("both prompts ask for American English and exact quotes", () => {
  const sentence = "Write every note in American English; copy quotes exactly as the page writes them.";
  assert.ok(AWARD_SYSTEM_PROMPT.includes(sentence));
  assert.ok(HOTEL_SYSTEM_PROMPT.includes(sentence));
});

test("the award prompt defines the three units", () => {
  assert.match(AWARD_SYSTEM_PROMPT, /unit_kind/);
  assert.match(AWARD_SYSTEM_PROMPT, /points or miles are "points"/);
  assert.match(AWARD_SYSTEM_PROMPT, /Airpoints Dollars\) is "named"/);
});

test("dynamic carrier codes map to carrier ids; unknown ones are dropped and reported", () => {
  const { state, dropped } = toAwardState(extraction({ dynamic_carrier_codes: ["nh", "QQ", "NH", " lh "] }), "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.dynamic_carriers, ["global/carriers/lh", "global/carriers/nh"]);
  assert.ok(dropped.includes("dynamic carrier QQ is not in the dataset"));
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
});

test("dynamic carriers are empty unless the chart is priced by table", () => {
  for (const pricing of ["dynamic", "unknown"] as const) {
    assert.deepEqual(toAwardState(extraction({ pricing, dynamic_carrier_codes: ["NH"] }), "global/programs/aeroplan", KNOWN).state.dynamic_carriers, []);
  }
});

test("the prompt tells the model to leave dynamically priced airlines out of the tables", () => {
  assert.match(AWARD_SYSTEM_PROMPT, /dynamic_carrier_codes/);
  assert.match(AWARD_SYSTEM_PROMPT, /must not be put in any table/);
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
    effective_future: null,
    quotes: [],
  };
  const { state } = toHotelState(x, "global/programs/world-of-hyatt");
  assert.deepEqual(state.categories, { "1": { "off-peak": 3500, standard: 5000 } });
  assert.deepEqual(createSchemaValidator().validateState("hotel-chart", state), []);
});

test("chartMessage numbers the pages and labels their kind", () => {
  const message = chartMessage("Aeroplan", "2026-12-08", [{ url: "https://a.example/chart", kind: "official-page", render: false, text: "Business 75,000" }]);
  assert.match(message, /^Program: Aeroplan/);
  assert.match(message, /<page number="0" kind="official-page" url="https:\/\/a.example\/chart">\nBusiness 75,000\n<\/page>/);
});

test("chartMessage tells the model today's date right after the program", () => {
  const message = chartMessage("Aeroplan", "2026-12-08", []);
  assert.match(message, /^Program: Aeroplan\nToday: 2026-12-08\n/);
});

test("a table with no rows is dropped and reported", () => {
  const x = extraction();
  x.tables.push({ ...x.tables[0], carriers: "own", rows: [] });
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.equal(state.tables?.length, 1);
  assert.ok(dropped.includes("a own one-way table with no rows dropped"));
  const empty = extraction();
  empty.tables[0].rows = [];
  const only = toAwardState(empty, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(only.state.tables, []);
  assert.ok(only.dropped.includes("a partners one-way table with no rows dropped"));
});

test("zones whose slugs collide or are empty, and empty season slugs, are dropped and reported", () => {
  const base = extraction().zones[1];
  const x = extraction({
    zones: [base, { ...base, slug: "asia-1" }, { ...base, slug: "!!!" }],
    seasons: [{ slug: "???", start: "2027-03-14", end: "2027-04-06", recurring: false }],
  });
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(Object.keys(state.zones ?? {}), ["asia-1"]);
  assert.equal(dropped.filter((d) => /zone/.test(d)).length, 2);
  assert.ok(dropped.some((d) => /season/.test(d)));
  assert.equal(state.seasons, null);
});

test("hotel pieces that cannot validate are dropped and reported", () => {
  const x: HotelExtraction = {
    pricing: "chart",
    categories: [
      { category: "1/2", prices: [{ season: "Standard", points: 5000 }], page: 0 },
      { category: "2", prices: [], page: 0 },
      { category: "1", prices: [{ season: "Standard", points: 5000 }, { season: "—", points: 1 }, { season: "standard", points: 9 }], page: 0 },
      { category: "1", prices: [{ season: "Peak", points: 7000 }], page: 0 },
    ],
    dynamic_floor: null,
    dynamic_cap: null,
    notes: { free_night: null, other: null },
    effective: null,
    effective_future: null,
    quotes: [],
  };
  const { state, dropped } = toHotelState(x, "global/programs/world-of-hyatt");
  assert.deepEqual(state.categories, { "1": { standard: 5000 } });
  assert.equal(dropped.length, 5);
  assert.deepEqual(createSchemaValidator().validateState("hotel-chart", state), []);
});

test("tables with the same carriers, trip and season merge into one, in canonical order, and are reported", () => {
  const x = extraction();
  x.tables.push({ ...x.tables[0], rows: [{ ...x.tables[0].rows[0], from: "Asia 1", to: "Asia 1" }] });
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.equal(state.tables?.length, 1);
  assert.deepEqual(state.tables?.[0].rows.map((r) => [r.from, r.to]), [["asia-1", "asia-1"], ["asia-1", "north-america"]]);
  assert.ok(dropped.includes("merged 2 tables for partners one-way regular"));
});

test("a chart with no stated distance basis assumes trip and says so", () => {
  const { state, dropped } = toAwardState(extraction({ distance_basis: null }), "global/programs/aeroplan", KNOWN);
  assert.equal(state.distance_basis, "trip");
  assert.ok(dropped.includes("distance basis not stated; assumed trip (check: Avios-style charts price each flight)"));
});

function mixedBasis() {
  const x = extraction({ distance_basis: "trip" });
  x.tables = [
    { ...x.tables[0], carriers: "own", distance_basis: "segment" },
    { ...x.tables[0], carriers: "partners", distance_basis: "trip" },
  ];
  return x;
}

test("a table's own distance basis is kept when it differs from the chart's and left off when it matches", () => {
  const { state } = toAwardState(mixedBasis(), "global/programs/aeroplan", KNOWN);
  assert.equal(state.distance_basis, "trip");
  assert.deepEqual(state.tables?.map((t) => [t.carriers, t.distance_basis]), [["own", "segment"], ["partners", undefined]]);
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
});

test("tables that differ only in distance basis do not merge", () => {
  const x = extraction({ distance_basis: "trip" });
  x.tables = [{ ...x.tables[0], distance_basis: "segment" }, { ...x.tables[0], distance_basis: null }];
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.equal(state.tables?.length, 2);
  assert.ok(!dropped.some((d) => d.startsWith("merged")));
});

test("no assumed-basis flag when the chart basis is unstated but a kept table states segment", () => {
  const x = extraction({ distance_basis: null });
  x.tables = [{ ...x.tables[0], carriers: "own", distance_basis: "segment" }, { ...x.tables[0], carriers: "partners", distance_basis: null }];
  const { dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.ok(!dropped.some((d) => d.startsWith("distance basis not stated")));
});

test("the assumed-basis flag still appears when every table states trip", () => {
  const x = extraction({ distance_basis: null });
  x.tables = [{ ...x.tables[0], carriers: "own", distance_basis: "trip" }, { ...x.tables[0], carriers: "partners", distance_basis: "trip" }];
  const { dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.ok(dropped.includes("distance basis not stated; assumed trip (check: Avios-style charts price each flight)"));
});

test("a segment table that is itself dropped does not silence the assumed-basis flag", () => {
  const x = extraction({ distance_basis: null });
  x.tables = [{ ...x.tables[0], carriers: "own", distance_basis: "segment", rows: [] }, { ...x.tables[0], carriers: "partners", distance_basis: null }];
  const { dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.ok(dropped.includes("distance basis not stated; assumed trip (check: Avios-style charts price each flight)"));
});

test("no assumed-basis flag when every table states segment", () => {
  const x = extraction({ distance_basis: null });
  x.tables = [{ ...x.tables[0], carriers: "own", distance_basis: "segment" }, { ...x.tables[0], carriers: "partners", distance_basis: "segment" }];
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.ok(!dropped.some((d) => d.startsWith("distance basis not stated")));
  assert.deepEqual(state.tables?.map((t) => t.distance_basis), ["segment", "segment"]);
});

test("the two-run comparison flags a table whose basis differs between runs", () => {
  const first = toAwardState(mixedBasis(), "global/programs/aeroplan", KNOWN).state;
  const x = mixedBasis();
  x.tables[0].distance_basis = "trip";
  const second = toAwardState(x, "global/programs/aeroplan", KNOWN).state;
  assert.deepEqual(compareAwardRuns(first, first), []);
  assert.notDeepEqual(compareAwardRuns(first, second), []);
});

test("the award prompt tells the model to set distance_basis per table when tables differ", () => {
  assert.ok(AWARD_SYSTEM_PROMPT.includes("If one table prices per flight and another per trip (e.g. own flights per segment, partner awards per direction), set distance_basis on each table."));
});

test("toAwardState output is canonical: oriented rows, sorted rows and tables, de-duplicated season ranges", () => {
  const row = (from: string, to: string, min: number | null, max: number | null, economy: number) => ({ from, to, symmetric: true, distance_min: min, distance_max: max, prices: prices(economy, null), page: 0 });
  const x = extraction({ seasons: [{ slug: "peak", start: "2027-12-15", end: "2028-01-05", recurring: false }, { slug: "peak", start: "2027-03-14", end: "2027-04-06", recurring: false }, { slug: "peak", start: "2027-03-14", end: "2027-04-06", recurring: false }] });
  x.tables = [
    { ...x.tables[0], carriers: "partners", season: "peak", rows: [row("Asia 1", "North America", null, null, 1)] },
    { ...x.tables[0], carriers: "own", season: null, rows: [row("North America", "Asia 1", 4001, 6001, 3), row("North America", "Asia 1", 0, 4001, 2), row("Asia 1", "Asia 1", null, null, 4)] },
  ];
  const { state } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.tables?.map((t) => t.carriers), ["own", "partners"]);
  assert.deepEqual(state.tables?.[0].rows.map((r) => [r.from, r.to, r.distance?.min ?? null]), [["asia-1", "asia-1", null], ["asia-1", "north-america", 0], ["asia-1", "north-america", 4001]]);
  assert.deepEqual(state.tables?.[1].rows.map((r) => [r.from, r.to]), [["asia-1", "north-america"]]);
  assert.deepEqual(state.seasons?.peak, [{ start: "2027-03-14", end: "2027-04-06" }, { start: "2027-12-15", end: "2028-01-05" }]);
});

test("canonicalAwardState leaves asymmetric rows oriented as given and is idempotent", () => {
  const x = extraction();
  x.tables[0].rows = [{ ...x.tables[0].rows[0], from: "North America", to: "Asia 1", symmetric: false }];
  const once = canonicalAwardState(toAwardState(x, "global/programs/aeroplan", KNOWN).state);
  assert.deepEqual([once.tables?.[0].rows[0].from, once.tables?.[0].rows[0].to], ["north-america", "asia-1"]);
  assert.deepEqual(canonicalAwardState(once), once);
});

test("canonicalHotelState orders categories and season keys", () => {
  const x: HotelExtraction = {
    pricing: "chart",
    categories: [
      { category: "B", prices: [{ season: "standard", points: 2 }, { season: "off-peak", points: 1 }], page: 0 },
      { category: "A", prices: [{ season: "peak", points: 3 }], page: 0 },
    ],
    dynamic_floor: null,
    dynamic_cap: null,
    notes: { free_night: null, other: null },
    effective: null,
    effective_future: null,
    quotes: [],
  };
  const { state } = toHotelState(x, "global/programs/world-of-hyatt");
  assert.deepEqual(Object.keys(state.categories ?? {}), ["A", "B"]);
  assert.deepEqual(Object.keys(state.categories?.B ?? {}), ["off-peak", "standard"]);
  assert.deepEqual(canonicalHotelState(state), state);
});

test("the award prompt states the distance, airport and N/A conventions", () => {
  for (const sentence of [
    "distance_max is the first mileage NOT in the band: a band printed 0–4,000 followed by 4,001–6,000 is distance_min 0, distance_max 4001, then 4001 and 6001.",
    "When a zone is defined by cities or airports rather than countries, list their IATA airport codes in airports_include (use every airport in the city's IATA metropolitan area, e.g. Tokyo (TYO) is HND and NRT, London (LON) is LHR, LGW, STN, LTN, LCY and SEN). When a zone is named for a country or part of one, such as South Korea or Hawaii, list that country or region code too.",
    "slug is the zone's own name; when the chart numbers its zones, slug is the number, as in zone-1 for \"Japan (Zone 1)\".",
    "When the pages give separate season calendars for different routes, list every calendar's date ranges under the season names they share.",
    "A table that prices by distance regardless of zones (common for partner awards) leaves from and to null on every row, even when the chart also has zones.",
    "When a chart splits one country into several zones (for example US West Coast and US East), list each zone's ISO 3166-2 regions or its airports, never the whole country in more than one zone.",
    'If the chart marks a cabin as not available (N/A, —) for a zone pair, that cabin\'s price is "none".',
    'If the chart prices each flight of a connecting itinerary separately (Avios-style distance charts, as used by British Airways, Iberia, Qatar and others), distance_basis is "segment".',
    "If a table applies only inside one area (e.g. flights within North America under a distance limit), set within to that area.",
    "A table for flights from one airport or country to anywhere is not a within table; leave within null.",
  ]) assert.ok(AWARD_SYSTEM_PROMPT.includes(sentence), sentence);
});

const AIRPORTS = new Map<string, Airport>([
  ["ICN", airport("ICN", "KR", "KR-11", 37.4691, 126.451)],
  ["GMP", airport("GMP", "KR", "KR-11", 37.5583, 126.7906)],
  ["VVO", airport("VVO", "RU", "RU-PRI", 43.399, 132.148)],
  ["HNL", airport("HNL", "US", "US-HI", 21.3187, -157.9225)],
  ["KTI", airport("KTI", "KH", "KH-8", 11.2, 104.9)],
]);

const withZone = (zone: Partial<ReturnType<typeof extraction>["zones"][number]>) => extraction({ zones: [{ ...extraction().zones[0], countries: [], ...zone }] });

test("airports already inside a zone's countries or regions are dropped from airports_include", () => {
  const korea = toAwardState(withZone({ countries: ["KR"], airports_include: ["ICN", "GMP", "VVO"] }), "global/programs/aeroplan", KNOWN, AIRPORTS);
  assert.deepEqual(listed(korea.state.zones, "north-america").airports_include, ["VVO"]);
  const hawaii = toAwardState(withZone({ regions: ["US-HI"], airports_include: ["HNL"] }), "global/programs/aeroplan", KNOWN, AIRPORTS);
  assert.deepEqual(listed(hawaii.state.zones, "north-america").airports_include, []);
});

test("an airport code missing from the airports table is dropped and reported", () => {
  const { state, dropped } = toAwardState(withZone({ airports_include: ["PNH", "KTI"] }), "global/programs/aeroplan", KNOWN, AIRPORTS);
  assert.deepEqual(listed(state.zones, "north-america").airports_include, ["KTI"]);
  assert.ok(dropped.some((d) => d.includes("PNH")));
});

test("without an airports table, airports_include is left as extracted", () => {
  const { state } = toAwardState(withZone({ airports_include: ["PNH"] }), "global/programs/aeroplan", KNOWN);
  assert.deepEqual(listed(state.zones, "north-america").airports_include, ["PNH"]);
});

const cabinTables = (oneWayFirst: number | null, roundTripFirst: number | "none") => {
  const x = extraction();
  const row = (first: number | "none" | null) => ({ ...x.tables[0].rows[0], prices: { economy: 1, premium: null, business: 2, first } });
  x.tables = [
    { ...x.tables[0], trip: "one-way", rows: [row(oneWayFirst)] },
    { ...x.tables[0], trip: "round-trip", rows: [row(roundTripFirst)] },
  ];
  return x;
};

test('a cabin missing from the one-way table becomes "none" when the round-trip table for the same carriers and season marks it "none"', () => {
  const { state, dropped } = toAwardState(cabinTables(null, "none"), "global/programs/aeroplan", KNOWN);
  const oneWay = state.tables?.find((t) => t.trip === "one-way");
  assert.equal(oneWay?.rows[0].prices.first, "none");
  assert.ok(dropped.some((d) => /first/.test(d) && /none/.test(d)));
});

test("a missing cabin stays null when the sibling table gives it a price", () => {
  const { state } = toAwardState(cabinTables(null, 90000), "global/programs/aeroplan", KNOWN);
  assert.equal(state.tables?.find((t) => t.trip === "one-way")?.rows[0].prices.first, null);
});

test("canonicalAwardState coalesces overlapping and adjacent ranges in a season", () => {
  const base = toAwardState(extraction(), "global/programs/aeroplan", KNOWN).state;
  const ranges = (list: [string, string][]) => ({ ...base, seasons: { peak: list.map(([start, end]) => ({ start, end })) } });
  const merged = canonicalAwardState(ranges([["2027-02-07", "2027-03-31"], ["2027-04-01", "2027-04-11"]]));
  assert.deepEqual(merged.seasons?.peak, [{ start: "2027-02-07", end: "2027-04-11" }]);
  const overlap = canonicalAwardState(ranges([["2026-01-05", "2026-02-13"], ["2026-01-06", "2026-02-28"]]));
  assert.deepEqual(overlap.seasons?.peak, [{ start: "2026-01-05", end: "2026-02-28" }]);
  const apart = canonicalAwardState(ranges([["2026-01-01", "2026-01-03"], ["2026-01-05", "2026-01-06"]]));
  assert.equal(apart.seasons?.peak.length, 2);
  assert.deepEqual(canonicalAwardState(merged), merged);
});

test("an empty airports map leaves airports_include alone", () => {
  const { state } = toAwardState(withZone({ airports_include: ["PNH", "KTI"] }), "global/programs/aeroplan", KNOWN, new Map());
  assert.deepEqual(listed(state.zones, "north-america").airports_include, ["KTI", "PNH"]);
});

test("a cabin the price check nulled is not turned into none by a sibling table", () => {
  const { extraction: checked, unfound } = checkAwardPrices(cabinTables(1234, "none"), ["Economy 1 Business 2"]);
  assert.equal(checked.tables[0].rows[0].prices.first, null);
  const { state } = toAwardState(checked, "global/programs/aeroplan", KNOWN, undefined, unfound);
  assert.equal(state.tables?.find((t) => t.trip === "one-way")?.rows[0].prices.first, null);
  assert.equal(toAwardState(cabinTables(null, "none"), "global/programs/aeroplan", KNOWN).state.tables?.find((t) => t.trip === "one-way")?.rows[0].prices.first, "none");
});

test("a checked null stays null when its table is merged with a duplicate table", () => {
  const x = cabinTables(1234, "none");
  x.tables.push({ ...x.tables[0], rows: [{ ...x.tables[0].rows[0], from: "Asia 1", to: "Asia 1" }] });
  const { extraction: checked, unfound } = checkAwardPrices(x, ["Economy 1 Business 2"]);
  const { state, dropped } = toAwardState(checked, "global/programs/aeroplan", KNOWN, undefined, unfound);
  assert.ok(dropped.some((d) => d.startsWith("merged 2 tables")));
  const merged = state.tables?.find((t) => t.trip === "one-way");
  assert.equal(merged?.rows.find((r) => r.from === "asia-1" && r.to === "north-america")?.prices.first, null);
});

test("season ranges with malformed or reversed dates are dropped and reported", () => {
  const x = extraction({ seasons: [
    { slug: "peak", start: "2027-13-01", end: "2027-13-05", recurring: false },
    { slug: "peak", start: "spring", end: "2027-04-01", recurring: false },
    { slug: "peak", start: "2027-02-30", end: "2027-03-05", recurring: false },
    { slug: "peak", start: "2027-05-02", end: "2027-05-01", recurring: false },
    { slug: "peak", start: "2027-03-14", end: "2027-04-06", recurring: false },
  ] });
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.seasons, { peak: [{ start: "2027-03-14", end: "2027-04-06" }] });
  assert.equal(dropped.filter((d) => d.includes("peak")).length, 4);
});

test("canonicalAwardState does not throw on an invalid season range", () => {
  const base = toAwardState(extraction(), "global/programs/aeroplan", KNOWN).state;
  const bad = { ...base, seasons: { peak: [{ start: "2026-13-01", end: "2026-13-05" }, { start: "2027-03-01", end: "2027-03-05" }, { start: "2027-03-06", end: "2027-03-09" }] } };
  const out = canonicalAwardState(bad);
  assert.deepEqual(out.seasons?.peak.filter((r) => r.start === "2027-03-01"), [{ start: "2027-03-01", end: "2027-03-09" }]);
});

const zoneOf = (over: Partial<ReturnType<typeof extraction>["zones"][number]>) => ({ ...extraction().zones[0], countries: [], ...over });

const aadvantage = () => {
  const x = extraction({
    zones: [
      zoneOf({ slug: "us-canada", countries: ["US", "CA"] }),
      zoneOf({ slug: "hawaii", regions: ["US-HI"] }),
      zoneOf({ slug: "alaska", regions: ["US-AK"] }),
      zoneOf({ slug: "asia", countries: ["JP"] }),
    ],
  });
  x.tables[0].rows = [{ ...x.tables[0].rows[0], from: "us-canada", to: "asia" }];
  return x;
};

test("a region with its own zone is carved out of the country zone and reported", () => {
  const { state } = toAwardState(aadvantage(), "global/programs/xa-miles", KNOWN, AIRPORTS);
  assert.deepEqual(listed(state.zones, "us-canada").regions_exclude, ["US-AK", "US-HI"]);
});

test("a carved chart passes validation against the airports table", () => {
  const { state } = toAwardState({ ...aadvantage(), surcharges_by_carrier: [] }, "global/programs/xa-miles", KNOWN, AIRPORTS);
  const world = chartWorld();
  world["global/geo/airports"] = airportsFile([airport("ANC", "US", "US-AK", 61.1743, -149.9962), ...TEST_AIRPORTS]);
  const chart = timeline("award-chart", "global/award-charts/xa-miles", state as unknown as Record<string, unknown>);
  assert.deepEqual(validateWrites(writeData(world), new Map([[chart.id, chart as never]])), []);
});

test("an airport another zone includes is carved out of the country zone by airport", () => {
  const x = extraction({ zones: [zoneOf({ slug: "mainland", countries: ["US"] }), zoneOf({ slug: "islands", airports_include: ["HNL"] })] });
  const { state, carved } = toAwardState(x, "global/programs/xa-miles", KNOWN, AIRPORTS);
  assert.deepEqual(listed(state.zones, "mainland").airports_exclude, ["HNL"]);
  assert.deepEqual(carved, ["Zone mainland now excludes HNL because zone islands lists it; confirm the chart prices HNL from islands"]);
});

test("two zones that both list a country are not carved and still fail validation", () => {
  const x = extraction({ zones: [zoneOf({ slug: "east", countries: ["JP"] }), zoneOf({ slug: "west", countries: ["JP"] })] });
  x.tables[0].rows = [{ ...x.tables[0].rows[0], from: "east", to: "west" }];
  const { state, carved } = toAwardState(x, "global/programs/xa-miles", KNOWN, AIRPORTS);
  assert.deepEqual(listed(state.zones, "east").regions_exclude, []);
  assert.deepEqual(carved, []);
  const chart = timeline("award-chart", "global/award-charts/xa-miles", state as unknown as Record<string, unknown>);
  const issues = validateWrites(writeData(chartWorld()), new Map([[chart.id, chart as never]]));
  assert.match(issues.map((i) => i.message).join("\n"), /zones "east" and "west" both contain/);
});

test("an airport is not carved out of a zone defined only by a region", () => {
  const x = extraction({ zones: [zoneOf({ slug: "hawaii", regions: ["US-HI"] }), zoneOf({ slug: "asia", countries: ["JP"], airports_include: ["HNL"] })] });
  x.tables[0].rows = [{ ...x.tables[0].rows[0], from: "hawaii", to: "asia" }];
  const { state, carved } = toAwardState({ ...x, surcharges_by_carrier: [] }, "global/programs/xa-miles", KNOWN, AIRPORTS);
  assert.deepEqual(listed(state.zones, "hawaii").airports_exclude, []);
  assert.deepEqual(carved, []);
  const chart = timeline("award-chart", "global/award-charts/xa-miles", state as unknown as Record<string, unknown>);
  const issues = validateWrites(writeData(chartWorld()), new Map([[chart.id, chart as never]]));
  assert.match(issues.map((i) => i.message).join("\n"), /zones "asia" and "hawaii" both contain HNL/);
});

test("carves are returned as confirm-this notices, not routine dropped lines", () => {
  const { dropped, carved } = toAwardState(aadvantage(), "global/programs/xa-miles", KNOWN, AIRPORTS);
  assert.deepEqual(carved, [
    "Zone us-canada now excludes US-HI because zone hawaii lists it; confirm the chart prices US-HI from hawaii",
    "Zone us-canada now excludes US-AK because zone alaska lists it; confirm the chart prices US-AK from alaska",
  ]);
  assert.deepEqual(dropped.filter((d) => d.startsWith("carved")), []);
});

const kmBands = (bands: [number | null, number | null][], over: Partial<ReturnType<typeof extraction>> = {}) => {
  const x = extraction({ distance_unit: "km", ...over });
  x.tables[0].rows = bands.map(([distance_min, distance_max]) => ({ ...x.tables[0].rows[0], distance_min, distance_max }));
  return x;
};

test("kilometer bands convert to contiguous mile bands, edges rounded outward", () => {
  const { state } = toAwardState(kmBands([[0, 800], [800, 1600]]), "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.tables?.[0].rows.map((r) => r.distance), [{ min: 0, max: 498 }, { min: 498, max: 995 }]);
});

test("a band printed as 0-800 then 801-1,600 km still leaves no mile between bands", () => {
  const { state } = toAwardState(kmBands([[0, 801], [801, 1601], [1601, null]]), "global/programs/aeroplan", KNOWN);
  const bands = state.tables?.[0].rows.map((r) => r.distance) ?? [];
  assert.deepEqual(bands, [{ min: 0, max: 498 }, { min: 498, max: 995 }, { min: 995, max: null }]);
});

test("no integer mile from 0 to 2000 is unmatched or doubly matched across converted kilometer bands", () => {
  const edges = [0, 300, 800, 1200, 1600, 2400, 3200];
  const bands: [number | null, number | null][] = edges.map((e, i) => [e, edges[i + 1] ?? null]);
  const { state } = toAwardState(kmBands(bands), "global/programs/aeroplan", KNOWN);
  const converted = (state.tables?.[0].rows ?? []).map((r) => r.distance!);
  for (let miles = 0; miles <= 2000; miles++) {
    const matches = converted.filter((b) => miles >= b.min && (b.max === null || miles < b.max));
    assert.equal(matches.length, 1, `${miles} miles matched ${matches.length} bands`);
  }
});

test("a very narrow kilometer band keeps a positive width", () => {
  const { state } = toAwardState(kmBands([[0, 800], [800, 801], [801, null]]), "global/programs/aeroplan", KNOWN);
  for (const row of state.tables?.[0].rows ?? []) assert.ok(row.distance!.max === null || row.distance!.max > row.distance!.min);
});

test("bands of different zone pairs are converted separately", () => {
  const x = kmBands([[0, 800]]);
  x.tables[0].rows.push({ ...x.tables[0].rows[0], from: "Asia 1", to: "Asia 1", distance_min: 800, distance_max: 1600 });
  const { state } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.tables?.[0].rows.map((r) => r.distance), [{ min: 497, max: 995 }, { min: 0, max: 498 }]);
});

test("mile bands are unchanged", () => {
  const x = kmBands([[0, 800], [800, 1600]], { distance_unit: "mi" });
  const { state } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.tables?.[0].rows.map((r) => r.distance), [{ min: 0, max: 800 }, { min: 800, max: 1600 }]);
});

test("the prompt names the unit the bands are printed in", () => {
  assert.ok(AWARD_SYSTEM_PROMPT.includes("distance_unit is the unit the chart prints its distance bands in."));
});

test("recurring ranges that end on Dec 31 absorb overlapping later ranges", () => {
  const x = extraction({ seasons: [
    { slug: "Peak", start: "12-01", end: "12-31", recurring: true },
    { slug: "Peak", start: "12-10", end: "12-20", recurring: true },
  ], tables: [{ ...extraction().tables[0], season: "Peak" }] });
  assert.deepEqual(toAwardState(x, "global/programs/aeroplan", KNOWN).state.seasons, { peak: [{ start: "12-01", end: "12-31", recurring: true }] });
});

const kmBandsOf = (bands: [number | null, number | null][]) => toAwardState(kmBands(bands), "global/programs/aeroplan", KNOWN).state.tables?.[0].rows.map((r) => r.distance);

test("a gap the page prints between kilometer bands stays unpriced", () => {
  const bands = kmBandsOf([[0, 800], [1200, 1600]]) as { min: number; max: number }[];
  assert.deepEqual(bands, [{ min: 0, max: 498 }, { min: 745, max: 995 }]);
  assert.equal(bands.filter((b) => 600 >= b.min && 600 < b.max).length, 0);
});

test("bands printed one kilometer apart are still chained", () => {
  assert.deepEqual(kmBandsOf([[0, 800], [801, 1600]]), [{ min: 0, max: 498 }, { min: 498, max: 995 }]);
});

test("overlapping kilometer bands convert independently and fail validation", () => {
  const { state } = toAwardState(kmBands([[0, 1000], [800, 1600]]), "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.tables?.[0].rows.map((r) => r.distance), [{ min: 0, max: 622 }, { min: 497, max: 995 }]);
  const chart = timeline("award-chart", "global/award-charts/aeroplan", state as unknown as Record<string, unknown>);
  const issues = validateWrites(writeData(chartWorld()), new Map([[chart.id, chart as never]]));
  assert.match(issues.map((i) => i.message).join("\n"), /over the same distances/);
});

test("duplicate kilometer bands stay duplicates", () => {
  assert.deepEqual(kmBandsOf([[0, 800], [0, 800]]), [{ min: 0, max: 498 }, { min: 0, max: 498 }]);
});

const mapZone = (slug: string, over: Partial<ReturnType<typeof extraction>["zones"][number]> = {}) => ({ slug, name: slug, rest: false, countries: [], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [], ...over });

const partnerMaps = () => {
  const x = extraction({
    surcharges_by_carrier: [],
    zone_maps: [
      { name: "Star Partners", zones: [mapZone("Americas", { countries: ["US"] }), mapZone("Europe", { countries: ["GB"] })] },
      { name: "Oneworld", zones: [mapZone("North America", { countries: ["US"] }), mapZone("London", { airports_include: ["LHR"] })] },
    ],
  });
  const row = x.tables[0].rows[0];
  x.tables = [
    { ...x.tables[0], carriers: "own", zone_map: "Star Partners", rows: [{ ...row, from: "Americas", to: "Europe" }] },
    { ...x.tables[0], carriers: "partners", zone_map: "oneworld", rows: [{ ...row, from: "North America", to: "London" }] },
  ];
  return x;
};

const writtenIssues = (state: unknown) => {
  const chart = timeline("award-chart", "global/award-charts/xa-miles", state as Record<string, unknown>);
  return validateWrites(writeData(chartWorld()), new Map([[chart.id, chart as never]])).map((i) => i.message).join("\n");
};

test("a named zone map moves onto every table that names it; the chart keeps its own zones", () => {
  const { state, dropped } = toAwardState(partnerMaps(), "global/programs/xa-miles", KNOWN);
  assert.deepEqual(Object.keys(state.zones ?? {}), ["asia-1", "north-america"]);
  assert.deepEqual(state.tables?.map((t) => [t.carriers, Object.keys(t.zones ?? {})]), [["own", ["americas", "europe"]], ["partners", ["london", "north-america"]]]);
  assert.deepEqual(listed(state.tables?.[1].zones, "london").airports_include, ["LHR"]);
  assert.deepEqual(dropped, []);
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
});

test("two zone maps that both list LHR convert to a chart that validates", () => {
  assert.equal(writtenIssues(toAwardState(partnerMaps(), "global/programs/xa-miles", KNOWN).state), "");
});

test("one zone map that lists LHR in two of its zones fails validation", () => {
  const x = partnerMaps();
  x.zone_maps[1].zones.push(mapZone("UK", { countries: ["GB"] }));
  x.zone_maps[1].zones[1].countries = ["GB"];
  assert.match(writtenIssues(toAwardState(x, "global/programs/xa-miles", KNOWN).state), /tables\[1\] zones "london" and "uk" both contain LHR/);
});

test("a table naming an unknown zone map is dropped and reported", () => {
  const x = partnerMaps();
  x.tables[1].zone_map = "SkyTeam";
  const { state, dropped } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.deepEqual(state.tables?.map((t) => t.carriers), ["own"]);
  assert.ok(dropped.includes('a partners one-way table dropped: it names zone map "SkyTeam", which no zone map defines'), dropped.join("\n"));
  assert.ok(dropped.includes("zone map oneworld dropped: no table names it"), dropped.join("\n"));
});

test("zone maps that share a name are all dropped, with the tables naming them", () => {
  const x = partnerMaps();
  x.zone_maps[0].name = "oneworld";
  const { state, dropped } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.deepEqual(state.tables, []);
  assert.ok(dropped.includes("zone map oneworld dropped: two zone maps share that name"), dropped.join("\n"));
  assert.ok(dropped.includes('a own one-way table dropped: it names zone map "Star Partners", which no zone map defines'), dropped.join("\n"));
  assert.ok(dropped.includes('a partners one-way table dropped: it names zone map "oneworld", which was dropped'), dropped.join("\n"));
});

test("a zone map with no usable zones is dropped, with the tables naming it", () => {
  const x = partnerMaps();
  x.zone_maps[0].zones = [mapZone("!!!", { countries: ["US"] })];
  const { state, dropped } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.deepEqual(state.tables?.map((t) => t.carriers), ["partners"]);
  assert.ok(dropped.includes('zone "!!!" in zone map star-partners dropped: its name has no letters or digits'), dropped.join("\n"));
  assert.ok(dropped.includes("zone map star-partners dropped: it has no zones"), dropped.join("\n"));
  assert.ok(dropped.includes('a own one-way table dropped: it names zone map "Star Partners", which was dropped'), dropped.join("\n"));
});

test("a zone map with an empty name is dropped and reported", () => {
  const x = partnerMaps();
  x.zone_maps[0].name = "???";
  x.tables[0].zone_map = "???";
  const { dropped } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.ok(dropped.includes('zone map "???" dropped: its name has no letters or digits'), dropped.join("\n"));
  assert.ok(dropped.includes('a own one-way table dropped: it names zone map "???", which no zone map defines'), dropped.join("\n"));
});

const LHR_AIRPORTS = new Map<string, Airport>([["LHR", airport("LHR", "GB", "GB-ENG", 51.4706, -0.4619)]]);

test("carve-outs run within each zone map and never across sets", () => {
  const x = partnerMaps();
  x.zones = [mapZone("Europe", { countries: ["GB"] }), ...extraction().zones];
  x.zone_maps[1].zones.push(mapZone("Europe", { countries: ["GB"] }));
  const { state, carved } = toAwardState(x, "global/programs/xa-miles", KNOWN, LHR_AIRPORTS);
  assert.deepEqual(listed(state.zones, "europe").airports_exclude, []);
  assert.deepEqual(listed(state.tables?.[0].zones, "europe").airports_exclude, []);
  assert.deepEqual(listed(state.tables?.[1].zones, "europe").airports_exclude, ["LHR"]);
  assert.deepEqual(carved, ["Zone europe in zone map oneworld now excludes LHR because zone london lists it; confirm the chart prices LHR from london"]);
});

test("the airport tidy runs within each zone map and names the map", () => {
  const x = partnerMaps();
  x.zone_maps[1].zones[1].airports_include = ["LHR", "PNH"];
  x.zone_maps[1].zones[0].airports_include = ["JFK"];
  const airports = new Map([...LHR_AIRPORTS, ["JFK", airport("JFK", "US", "US-NY", 40.6398, -73.7789)]]);
  const { state, dropped } = toAwardState(x, "global/programs/xa-miles", KNOWN, airports);
  assert.deepEqual(listed(state.tables?.[1].zones, "london").airports_include, ["LHR"]);
  assert.deepEqual(listed(state.tables?.[1].zones, "north-america").airports_include, []);
  assert.ok(dropped.includes("airport PNH dropped from zone london in zone map oneworld: it is not in the airports table"), dropped.join("\n"));
});

test("tables naming different zone maps never merge", () => {
  const x = partnerMaps();
  x.tables[1].carriers = "own";
  const { state, dropped } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.length, 2);
  assert.ok(!dropped.some((d) => d.startsWith("merged")));
  assert.match(writtenIssues(state), /use different zone maps; one carrier set can use one zone map per trip and season/);
});

test("tables naming the same zone map merge as before", () => {
  const x = partnerMaps();
  x.tables[1] = { ...x.tables[0], rows: [{ ...x.tables[0].rows[0], from: "Europe", to: "Europe" }] };
  const { state, dropped } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.length, 1);
  assert.ok(dropped.includes("merged 2 tables for own one-way regular"));
});

test("a sibling table on another zone map never fills a cabin with none", () => {
  const x = partnerMaps();
  x.zone_maps[1].zones = x.zone_maps[0].zones.map((z) => ({ ...z, countries: z.slug === "Europe" ? ["FR"] : z.countries }));
  const row = (first: number | "none" | null) => ({ ...x.tables[0].rows[0], prices: { economy: 1, premium: null, business: 2, first } });
  x.tables = [
    { ...x.tables[0], trip: "one-way", zone_map: "Star Partners", rows: [row(null)] },
    { ...x.tables[0], trip: "round-trip", zone_map: "Oneworld", rows: [row("none")] },
  ];
  const { state } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.find((t) => t.trip === "one-way")?.rows[0].prices.first, null);
  x.tables[1].zone_map = "Star Partners";
  x.zone_maps = [x.zone_maps[0]];
  assert.equal(toAwardState(x, "global/programs/xa-miles", KNOWN).state.tables?.find((t) => t.trip === "one-way")?.rows[0].prices.first, "none");
});

test("a table zone map identical to the chart's zones is left off the table", () => {
  const x = partnerMaps();
  x.zone_maps[0].zones = extraction().zones;
  x.tables[0].rows = [{ ...x.tables[0].rows[0], from: "North America", to: "Asia 1" }];
  const { state } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.[0].zones, undefined);
  assert.notEqual(state.tables?.[1].zones, undefined);
});

test("canonicalAwardState orders a table's zones by slug and is idempotent", () => {
  const { state } = toAwardState(partnerMaps(), "global/programs/xa-miles", KNOWN);
  const shuffled = structuredClone(state);
  shuffled.tables![1].zones = { "north-america": state.tables![1].zones!["north-america"], london: state.tables![1].zones!.london };
  const canonical = canonicalAwardState(shuffled);
  assert.deepEqual(Object.keys(canonical.tables![1].zones!), ["london", "north-america"]);
  assert.deepEqual(canonicalAwardState(canonical), canonical);
});

test("the two-run comparison flags a table that has its own zones in one run only", () => {
  const first = toAwardState(partnerMaps(), "global/programs/xa-miles", KNOWN).state;
  const second = structuredClone(first);
  delete second.tables![0].zones;
  assert.deepEqual(compareAwardRuns(first, first), []);
  assert.notDeepEqual(compareAwardRuns(first, second), []);
});

test("the award prompt asks for one zone map per distinct zone definition", () => {
  assert.ok(AWARD_SYSTEM_PROMPT.includes("zone_maps: when tables use different zone definitions (for example each partner airline has its own zone map), put the zones the chart itself defines in zones and give every other map as a zone_maps entry with a name and its zones. Each table's zone_map is the name of the zone map its rows use, or null when it uses zones."));
});

test("canonicalAwardState leaves off a table map equal to the chart's zones whatever its key order", () => {
  const { state } = toAwardState(extraction(), "global/programs/xa-miles", KNOWN);
  const reordered = Object.fromEntries(Object.entries(state.zones!).reverse().map(([slug, z]) => [slug, Object.fromEntries(Object.entries(z).reverse())])) as typeof state.zones;
  const withMap = { ...state, tables: state.tables!.map((t) => ({ ...t, zones: reordered! })) };
  assert.equal(canonicalAwardState(withMap).tables?.[0].zones, undefined);
});

const WITHIN_NONE: NonNullable<ReturnType<typeof extraction>["tables"][number]["within"]> = { zone: null, countries: [], regions: [], airports: [] };
const limited = (within: Partial<typeof WITHIN_NONE> | null, over: Record<string, unknown> = {}) => {
  const x = extraction({ surcharges_by_carrier: [] });
  const general = x.tables[0];
  x.tables = [general, { ...general, within: within === null ? null : { ...WITHIN_NONE, ...within }, rows: [{ ...general.rows[0], prices: prices(20000, 40000) }], ...over }];
  return x;
};

test("a table limited to codes keeps them upper-cased and sorted, and the chart validates", () => {
  const { state, dropped } = toAwardState(limited({ countries: ["us", "CA"], regions: ["us-hi"], airports: ["jfk"] }), "global/programs/xa-miles", KNOWN);
  assert.deepEqual(state.tables?.map((t) => t.within), [undefined, { countries: ["CA", "US"], regions: ["US-HI"], airports: ["JFK"] }]);
  assert.ok(!dropped.some((d) => d.startsWith("merged")), dropped.join("\n"));
  assert.equal(writtenIssues(state), "");
});

test("a table limited to a zone keeps its slug, resolved against the table's zone map", () => {
  const { state } = toAwardState(limited({ zone: "North America" }), "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.[1].within, "north-america");
  const x = partnerMaps();
  x.tables[1].within = { ...WITHIN_NONE, zone: "London" };
  assert.equal(toAwardState(x, "global/programs/xa-miles", KNOWN).state.tables?.[1].within, "london");
});

const TO_GENERAL = "; trips inside it would be priced from the general table";
const stopsWith = (x: ReturnType<typeof extraction>, message: string) =>
  assert.throws(() => toAwardState(x, "global/programs/xa-miles", KNOWN), { message: `${message}${TO_GENERAL}` });

test("a table limited to a zone its zone set lacks stops the run", () => {
  const x = partnerMaps();
  x.tables[1].within = { ...WITHIN_NONE, zone: "Asia 1" };
  stopsWith(x, 'the table limited to zone Asia 1 was dropped (it is limited to zone "Asia 1", which its zones lack)');
});

test("a table whose area names nothing, or both a zone and codes, stops the run", () => {
  stopsWith(limited({}), "the table limited to an empty area was dropped (its within area names no zone and no codes)");
  stopsWith(limited({ zone: "North America", countries: ["us"] }), "the table limited to zone North America, US was dropped (its within area names both a zone and codes)");
});

test("a limited table with no rows stops the run", () => {
  stopsWith(limited({ countries: ["US"] }, { rows: [] }), "the table limited to US was dropped (it has no rows)");
});

test("a limited table naming an unknown or dropped zone map stops the run", () => {
  const x = partnerMaps();
  x.tables[1].within = { ...WITHIN_NONE, countries: ["GB"] };
  x.tables[1].zone_map = "SkyTeam";
  stopsWith(x, 'the table limited to GB was dropped (it names zone map "SkyTeam", which no zone map defines)');
  const dropped = partnerMaps();
  dropped.tables[1].within = { ...WITHIN_NONE, countries: ["GB"] };
  dropped.zone_maps[1].zones = [mapZone("!!!", { countries: ["GB"] })];
  stopsWith(dropped, 'the table limited to GB was dropped (it names zone map "oneworld", which was dropped)');
});

test("a limited table for a season with no dates stops the run", () => {
  stopsWith(limited({ countries: ["US"] }, { season: "Peak" }), 'the table limited to US was dropped (the pages give no dates for season "peak")');
});

test("a limited table whose listed carriers are all unknown stops the run", () => {
  stopsWith(limited({ countries: ["US"] }, { carriers: "listed", carrier_codes: ["ZZ"] }), "the table limited to US was dropped (none of its carriers are in the dataset)");
});

test("a dropped table without an area still only adds a line", () => {
  const { dropped } = toAwardState(limited(null, { rows: [] }), "global/programs/xa-miles", KNOWN);
  assert.ok(dropped.includes("a partners one-way table with no rows dropped"), dropped.join("\n"));
});

test("a table without an area has no within", () => {
  const { state } = toAwardState(extraction(), "global/programs/xa-miles", KNOWN);
  assert.equal("within" in state.tables![0], false);
});

test("tables limited to the same area merge; a limited table never merges with a general one", () => {
  const x = limited({ countries: ["US", "CA"] });
  x.tables.push({ ...x.tables[1], within: { ...WITHIN_NONE, countries: ["ca", "us"] }, rows: [{ ...x.tables[1].rows[0], from: "Asia 1", to: "Asia 1" }] });
  const { state, dropped } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.length, 2);
  assert.ok(dropped.includes("merged 2 tables for partners one-way regular within CA, US"), dropped.join("\n"));
});

test("a general table never fills a limited table's cabin with none", () => {
  const x = limited({ countries: ["US"] }, { trip: "round-trip" });
  x.tables[0].rows[0].prices = { economy: 1, premium: null, business: 2, first: "none" };
  x.tables[1].rows[0].prices = { economy: 1, premium: null, business: 2, first: null };
  const { state } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.find((t) => t.within !== undefined)?.rows[0].prices.first, null);
});

test("canonicalAwardState orders limited tables after general ones and sorts their codes", () => {
  const { state } = toAwardState(limited({ countries: ["US"] }), "global/programs/xa-miles", KNOWN);
  const shuffled = structuredClone(state);
  shuffled.tables!.reverse();
  shuffled.tables![0].within = { countries: ["US", "CA"], regions: [], airports: [] };
  const canonical = canonicalAwardState(shuffled);
  assert.deepEqual(canonical.tables?.map((t) => t.within), [undefined, { countries: ["CA", "US"], regions: [], airports: [] }]);
  assert.deepEqual(canonicalAwardState(canonical), canonical);
});

test("the two-run comparison flags a table limited to an area in one run only", () => {
  const first = toAwardState(limited({ countries: ["US"] }), "global/programs/xa-miles", KNOWN).state;
  const second = toAwardState(limited({ countries: ["CA"] }), "global/programs/xa-miles", KNOWN).state;
  assert.deepEqual(compareAwardRuns(first, first), []);
  assert.match(compareAwardRuns(first, second).join("\n"), /within US/);
});

test("the award prompt never offers a from-one-place table as a within example", () => {
  assert.doesNotMatch(AWARD_SYSTEM_PROMPT, /home airport/);
});

const TEST_AIRPORT_MAP = new Map([...TEST_AIRPORTS, airport("YYZ", "CA", "CA-ON", 43.6777, -79.6248)].map((a) => [a.iata, a]));
const UNKNOWN_CODES = "; fix the chart's area before it can be priced";

test("unknown codes in an area given as codes stop the run", () => {
  assert.throws(() => toAwardState(limited({ countries: ["US", "UK"], airports: ["ZZZ", "JFK"] }), "global/programs/xa-miles", KNOWN, TEST_AIRPORT_MAP), {
    message: `the area of table partners one-way regular within UK, US, JFK, ZZZ lists unknown code(s) UK, ZZZ${UNKNOWN_CODES}`,
  });
});

test("unknown codes in a zone used as an area stop the run, before the airport tidy drops them", () => {
  const x = limited({ zone: "North America" });
  x.zones[0] = { ...x.zones[0], countries: ["US", "UK"], airports_include: ["ZZZ"] };
  assert.throws(() => toAwardState(x, "global/programs/xa-miles", KNOWN, TEST_AIRPORT_MAP), {
    message: `the area of table partners one-way regular within zone north-america lists unknown code(s) UK, ZZZ${UNKNOWN_CODES}`,
  });
});

test("known codes in an area, and unknown codes in a zone no table is limited to, do not stop the run", () => {
  assert.doesNotThrow(() => toAwardState(limited({ countries: ["US", "GB"], airports: ["JFK"] }), "global/programs/xa-miles", KNOWN, TEST_AIRPORT_MAP));
  const x = limited({ zone: "North America" });
  x.zones[1] = { ...x.zones[1], countries: ["JP", "UK"] };
  assert.doesNotThrow(() => toAwardState(x, "global/programs/xa-miles", KNOWN, TEST_AIRPORT_MAP));
});

test("a real country with no airport in the data does not stop an area; a code that is not ISO 3166-1 does", () => {
  const zoneWith = (countries: string[]) => {
    const x = limited({ zone: "North America" });
    x.zones[0] = { ...x.zones[0], countries };
    return x;
  };
  assert.doesNotThrow(() => toAwardState(zoneWith(["US", "MC", "VA"]), "global/programs/xa-miles", KNOWN, TEST_AIRPORT_MAP));
  assert.doesNotThrow(() => toAwardState(limited({ countries: ["US", "MC"] }), "global/programs/xa-miles", KNOWN, TEST_AIRPORT_MAP));
  for (const code of ["UK", "EU", "SU", "ZZ"]) {
    assert.throws(() => toAwardState(zoneWith(["US", code]), "global/programs/xa-miles", KNOWN, TEST_AIRPORT_MAP), { message: new RegExp(`lists unknown code\\(s\\) ${code};`) }, code);
  }
});

test("a points unit that also names a currency or unit is unclear", () => {
  assert.equal(resolveUnit(extraction({ unit_kind: "points", unit_currency: "NZD" })), null);
  assert.equal(resolveUnit(extraction({ unit_kind: "points", unit_name: "Airpoints Dollars" })), null);
  assert.deepEqual(resolveUnit(extraction({ unit_kind: "points", unit_currency: " ", unit_name: "" })), { kind: "points" });
  assert.throws(() => toAwardState(extraction({ unit_kind: "points", unit_currency: "NZD" }), "global/programs/xa-miles", KNOWN), { message: "the price unit is unclear (points, currency NZD, name null)" });
});

function tiered() {
  const x = extraction({ surcharges_by_carrier: [] });
  const standard = { ...x.tables[0], tier_name: "Award Ticket", tier_rank: 2, rows: [{ ...x.tables[0].rows[0], prices: prices(17000, 85000) }] };
  x.tables = [{ ...x.tables[0], tier_name: "Promotion Award Ticket", tier_rank: 1 }, standard];
  return x;
}

test("the award prompt asks for one table per parallel price column", () => {
  assert.ok(AWARD_SYSTEM_PROMPT.includes("If a chart prints parallel price columns for the same routes, such as Saver and Standard, Promotion and Award, or base and PLUS miles, write one table per column with tier_name as the page names it and tier_rank 1 for the cheapest."));
});

test("tables with a tier name and rank become tier tables that never merge", () => {
  const { state, dropped } = toAwardState(tiered(), "global/programs/xa-miles", KNOWN);
  assert.deepEqual(state.tables?.map((t) => [t.tier, t.rows[0].prices.business]), [
    [{ name: "Promotion Award Ticket", rank: 1 }, 75000],
    [{ name: "Award Ticket", rank: 2 }, 85000],
  ]);
  assert.ok(!dropped.some((d) => d.startsWith("merged")), dropped.join("\n"));
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
  assert.equal(writtenIssues(state), "");
});

test("two tables of one tier merge, and the report line names the tier", () => {
  const x = tiered();
  x.tables.push({ ...x.tables[1], rows: [{ ...x.tables[1].rows[0], from: "Asia 1", to: "Asia 1" }] });
  const { state, dropped } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.length, 2);
  assert.ok(dropped.includes("merged 2 tables for partners one-way regular (Award Ticket)"), dropped.join("\n"));
});

test("a tier with a name but no rank, or a rank but no name, is dropped and reported", () => {
  for (const [tier_name, tier_rank] of [["Saver", null], [null, 1], ["  ", 1]] as const) {
    const x = extraction();
    x.tables[0] = { ...x.tables[0], tier_name, tier_rank };
    const { state, dropped } = toAwardState(x, "global/programs/xa-miles", KNOWN);
    assert.equal(state.tables?.[0].tier, undefined);
    assert.ok(dropped.includes("tier of table partners one-way regular dropped: it needs both a tier_name and a tier_rank"), dropped.join("\n"));
  }
});

test("a cabin one tier marks none is not set to none in another tier", () => {
  const x = tiered();
  x.tables[0].rows[0].prices = { ...prices(35000, 75000), premium: "none" };
  x.tables[1] = { ...x.tables[1], trip: "round-trip" };
  const { state } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.find((t) => t.tier?.rank === 2)?.rows[0].prices.premium, null);
});

test("the two-run comparison keys tier tables by tier name", () => {
  const first = toAwardState(tiered(), "global/programs/xa-miles", KNOWN).state;
  const x = tiered();
  x.tables[1].rows[0].prices = prices(17000, 90000);
  const second = toAwardState(x, "global/programs/xa-miles", KNOWN).state;
  assert.deepEqual(compareAwardRuns(first, first), []);
  assert.match(compareAwardRuns(first, second).join("\n"), /tables\[partners, one-way, all seasons, Award Ticket\]\.asia-1>north-america any\.business: run 1 85000, run 2 90000/);
});

test("the award prompt asks for a catch-all zone when a chart defines one", () => {
  assert.ok(AWARD_SYSTEM_PROMPT.includes("If a chart defines a zone as all other countries, any route not involving the listed countries, or other destinations, give that zone rest true and no members."));
});

const catchAllChart = (rest: Partial<ReturnType<typeof extraction>["zones"][number]> & { except?: string[] }) => {
  const x = extraction({ zones: [...extraction().zones, mapZone("Other Destinations", { rest: true, ...rest })] });
  x.tables[0].rows.push({ ...x.tables[0].rows[0], from: "North America", to: "Other Destinations" });
  return x;
};

test("a zone marked rest becomes a catch-all zone that validates", () => {
  const { state, dropped } = toAwardState(catchAllChart({}), "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.zones?.["other-destinations"], { rest: true, except: [] });
  assert.ok(state.tables?.[0].rows.some((r) => r.to === "other-destinations" || r.from === "other-destinations"));
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
  assert.deepEqual(dropped, ["surcharge for unknown carrier ZZ"]);
});

test("a catch-all zone keeps the countries the country check excepted, as codes", () => {
  const { state } = toAwardState(catchAllChart({ except: ["mx", "CU"] }), "global/programs/aeroplan", KNOWN);
  assert.deepEqual(state.zones?.["other-destinations"], { rest: true, except: ["CU", "MX"] });
});

test("a zone marked rest that lists members becomes a catch-all, its members dropped and reported", () => {
  const { state, dropped } = toAwardState(catchAllChart({ countries: ["SG", "HK"], airports_include: ["LHR"] }), "global/programs/aeroplan", KNOWN, AIRPORTS);
  assert.deepEqual(state.zones?.["other-destinations"], { rest: true, except: [] });
  assert.ok(dropped.includes("zone other-destinations is the catch-all zone, so the members it lists (HK, SG, LHR) were dropped"), dropped.join("\n"));
});

const withRepeatedSlug = () => {
  const x = catchAllChart({});
  x.zones.splice(2, 0, mapZone("Asia 1", { countries: ["KR"] }));
  return x;
};

test("a named zone dropped from a set with a catch-all drops the catch-all and its rows, so that zone's trips are unknown", () => {
  const { state, dropped } = toAwardState(withRepeatedSlug(), "global/programs/aeroplan", KNOWN);
  assert.equal(state.zones?.["other-destinations"], undefined);
  assert.deepEqual(state.tables?.[0].rows.map((r) => [r.from, r.to]), [["asia-1", "north-america"]]);
  assert.ok(dropped.includes('zone "Asia 1" was dropped, so the catch-all zone other-destinations was dropped; trips there are unknown'), dropped.join("\n"));
  assert.deepEqual(zonesOf(TEST_AIRPORTS.find((a) => a.iata === "ICN")!, state.zones ?? {}), []);
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
});

test("a named-zone member that matches no airport drops the set's catch-all, so the country meant is unknown, not priced as everywhere else", () => {
  const airports = new Map([...TEST_AIRPORTS].map((a) => [a.iata, a]));
  const cases: [Partial<ReturnType<typeof extraction>["zones"][number]>, string][] = [
    [{ countries: ["JP", "UK"] }, "zone asia-1 lists UK, which matches no airport"],
    [{ countries: ["JP"], regions: ["UK-ENG"] }, "zone asia-1 lists UK-ENG, which matches no airport"],
    [{ countries: ["JP"], airports_include: ["LHR", "QQQ"] }, "zone asia-1 lists QQQ, which matches no airport"],
  ];
  for (const [member, line] of cases) {
    const x = catchAllChart({});
    x.zones[1] = { ...x.zones[1], ...member };
    const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN, airports);
    assert.equal(state.zones?.["other-destinations"], undefined, line);
    assert.ok(dropped.includes(`${line}, so the catch-all zone other-destinations was dropped; trips there are unknown`), dropped.join("\n"));
  }
});

test("a region no airport has drops the set's catch-all, while a region an airport has keeps it", () => {
  const airports = new Map([...TEST_AIRPORTS].map((a) => [a.iata, a]));
  const lost = catchAllChart({});
  lost.zones[1] = { ...lost.zones[1], countries: ["ES"], regions: ["GB-LND"] };
  const { state, dropped } = toAwardState(lost, "global/programs/aeroplan", KNOWN, airports);
  assert.equal(state.zones?.["other-destinations"], undefined);
  assert.ok(dropped.includes("zone asia-1 lists GB-LND, which matches no airport, so the catch-all zone other-destinations was dropped; trips there are unknown"), dropped.join("\n"));
  assert.deepEqual(zonesOf(TEST_AIRPORTS.find((a) => a.iata === "LHR")!, state.zones ?? {}), []);
  const kept = catchAllChart({});
  kept.zones[1] = { ...kept.zones[1], countries: ["ES"], regions: ["GB-ENG"] };
  assert.deepEqual(toAwardState(kept, "global/programs/aeroplan", KNOWN, airports).state.zones?.["other-destinations"], { rest: true, except: [] });
});

test("a table limited to a catch-all dropped with a named zone stops the conversion", () => {
  const x = withRepeatedSlug();
  x.tables.push({ ...x.tables[0], carriers: "all", within: { zone: "Other Destinations", countries: [], regions: [], airports: [] }, rows: [{ ...x.tables[0].rows[0], from: "Other Destinations", to: "Other Destinations" }] });
  assert.throws(() => toAwardState(x, "global/programs/aeroplan", KNOWN), /the table limited to zone Other Destinations was dropped/);
});

test("a dropped tier table stops the run while another tier of the same trips remains", () => {
  const noRows = tiered();
  noRows.tables[1].rows = [];
  assert.throws(() => toAwardState(noRows, "global/programs/xa-miles", KNOWN), { message: "the Award Ticket tier table for partners one-way regular was dropped (it has no rows) while another tier of the same trips remains; a quote would leave that tier's price out" });
  const onlyCatchAll = withRepeatedSlug();
  const [saver] = onlyCatchAll.tables;
  onlyCatchAll.tables = [{ ...saver, tier_name: "Saver", tier_rank: 1 }, { ...saver, tier_name: "Standard", tier_rank: 2, rows: [saver.rows[1]] }];
  assert.throws(() => toAwardState(onlyCatchAll, "global/programs/xa-miles", KNOWN), /^Error: the Standard tier table for partners one-way regular was dropped \(every row names a dropped catch-all zone\) while another tier/);
});

test("tier tables dropped together leave no tier behind, so the run goes on", () => {
  const x = tiered();
  x.tables.push({ ...x.tables[0], trip: "round-trip", rows: [] }, { ...x.tables[1], trip: "round-trip", rows: [] });
  assert.equal(toAwardState(x, "global/programs/xa-miles", KNOWN).state.tables?.length, 2);
});

const sameCountry = (over: Record<string, unknown> = {}) => {
  const x = extraction({ surcharges_by_carrier: [] });
  const general = x.tables[0];
  x.tables = [general, { ...general, within: { same_country: true }, rows: [{ ...general.rows[0], from: null, to: null, distance_min: 0, prices: prices(7500, 15000) }], ...over }];
  return x;
};

test("a table within one country is written as within same-country, and the chart validates", () => {
  const { state } = toAwardState(sameCountry(), "global/programs/xa-miles", KNOWN);
  assert.deepEqual(state.tables?.map((t) => t.within), [undefined, "same-country"]);
  assert.equal(writtenIssues(state), "");
});

test("the model gives a table within one country as same_country true, never as a zone", () => {
  const table = (within: unknown) => awardExtractionSchema.safeParse({ ...extraction(), tables: [{ ...extraction().tables[0], within }] });
  assert.deepEqual((table({ same_country: true }).data?.tables[0].within), { same_country: true });
  assert.equal(table({ same_country: false }).success, false);
});

test("a table within one country that is dropped stops the run", () => {
  stopsWith(sameCountry({ rows: [] }), "the table limited to one country was dropped (it has no rows)");
});

test("the prompt asks for same_country when a table applies within one country, whichever country", () => {
  assert.ok(AWARD_SYSTEM_PROMPT.includes("If a table applies to flights within one country, whichever country that is (for example partner domestic flights), set within to same_country."));
});

test("the prompt pins the round 3 extraction rules from the diagnosis", () => {
  for (const sentence of [
    "Zones within one map must not overlap. If two printed routes share an airport, make a smaller zone for that airport and repeat the row for each zone.",
    "Skip round-the-world and multi-carrier itinerary charts; mention them in notes.",
    "A seasonal table carries every cabin the chart prices in that season; copy cabins printed once for all seasons into each season's table.",
    "If a price depends on the flight number, leave it null.",
    "Keep charts with different zone maps (for example short-haul and long-haul) as separate tables.",
  ]) assert.ok(AWARD_SYSTEM_PROMPT.includes(sentence), sentence);
});

test("a flat any-to-any row with no band in a limited table prices every trip inside the area", () => {
  const x = sameCountry();
  x.tables[1].rows = [{ ...x.tables[1].rows[0], distance_min: null, distance_max: null }];
  const { state } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.deepEqual(state.tables?.[1].rows[0].distance, { min: 0, max: null });
  assert.equal(writtenIssues(state), "");
});

test("an any-to-any row with no band in a general table is left without a band", () => {
  const x = sameCountry();
  x.tables[0].rows = [{ ...x.tables[0].rows[0], from: null, to: null, distance_min: null, distance_max: null }];
  const { state } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.[0].rows[0].distance, null);
});

test("the prompt asks for connections_change_price when connections or stopovers change a table's price", () => {
  assert.ok(AWARD_SYSTEM_PROMPT.includes("Set connections_change_price on a table when the page says its awards must be nonstop, or that a connection or stopover changes the price (for example a domestic connection counted as a separate award)."));
});

test("conversion writes connections_change_price only when it is true", () => {
  const x = extraction({ surcharges_by_carrier: [] });
  x.tables = [{ ...x.tables[0], carriers: "own", connections_change_price: true }, { ...x.tables[0], connections_change_price: false }];
  const { state } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.deepEqual(state.tables?.map((t) => [t.carriers, "connections_change_price" in t ? t.connections_change_price : "absent"]), [["own", true], ["partners", "absent"]]);
  assert.deepEqual(createSchemaValidator().validateState("award-chart", state), []);
});

test("tables merged from parts keep connections_change_price when any part sets it", () => {
  const x = extraction({ surcharges_by_carrier: [] });
  x.tables.push({ ...x.tables[0], connections_change_price: true, rows: [{ ...x.tables[0].rows[0], from: "Asia 1", to: "Asia 1" }] });
  const { state } = toAwardState(x, "global/programs/xa-miles", KNOWN);
  assert.equal(state.tables?.length, 1);
  assert.equal(state.tables?.[0].connections_change_price, true);
});

test("the two-run comparison flags a table only one run says connections change the price of", () => {
  const first = toAwardState(extraction(), "global/programs/aeroplan", KNOWN).state;
  const x = extraction();
  x.tables[0].connections_change_price = true;
  const second = toAwardState(x, "global/programs/aeroplan", KNOWN).state;
  assert.deepEqual(compareAwardRuns(second, second), []);
  assert.match(compareAwardRuns(first, second).join("\n"), /connections change price/);
});
