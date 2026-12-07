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
    seasons: [{ slug: "???", start: "2027-03-14", end: "2027-04-06" }],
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

test("tables with the same carriers, trip and season merge into one, in order, and are reported", () => {
  const x = extraction();
  x.tables.push({ ...x.tables[0], rows: [{ ...x.tables[0].rows[0], from: "Asia 1", to: "Asia 1" }] });
  const { state, dropped } = toAwardState(x, "global/programs/aeroplan", KNOWN);
  assert.equal(state.tables?.length, 1);
  assert.deepEqual(state.tables?.[0].rows.map((r) => [r.from, r.to]), [["north-america", "asia-1"], ["asia-1", "asia-1"]]);
  assert.ok(dropped.includes("merged 2 tables for partners one-way regular"));
});

test("a chart with no stated distance basis assumes trip and says so", () => {
  const { state, dropped } = toAwardState(extraction({ distance_basis: null }), "global/programs/aeroplan", KNOWN);
  assert.equal(state.distance_basis, "trip");
  assert.ok(dropped.includes("distance basis not stated; assumed trip (check: Avios-style charts price each flight)"));
});
