import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { Entity } from "../../../src/dataset.js";
import { loadDataset } from "../../../src/dataset.js";
import { AIRPORTS_ID } from "../../../src/kinds.js";
import { REPO_ROOT } from "../lib/data.js";
import { awardChartView as maybeAwardView, chartsIndex, hotelChartView as maybeHotelView, priceCell, zonesText, type AwardChartView, type HotelChartView } from "./chart.js";
import { entity, event } from "./fixtures.js";
import { AIR, HOTEL_PROGRAM, programDataset } from "./program-fixtures.js";

const TODAY = "2026-12-09";
const AIR_CHART = "global/award-charts/test-air";
const HOTEL_CHART = "global/hotel-charts/test-hotel";
const [TA, TB, TC, TD] = ["ta", "tb", "tc", "td"].map((slug) => `global/carriers/${slug}`);

type State = Record<string, unknown>;

const listed = (members: Partial<Record<"countries" | "regions" | "regions_exclude" | "airports_include" | "airports_exclude", string[]>>) => ({
  countries: [], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [], ...members,
});

const prices = (economy: unknown, premium: unknown, business: unknown, first: unknown) => ({ economy, premium, business, first });

const row = (from: string | null, to: string | null, p: State, extra: State = {}) => ({ from, to, symmetric: true, distance: null, prices: p, ...extra });

function awardState(overrides: State = {}): State {
  return {
    program: AIR,
    pricing: "chart",
    unit: { kind: "points" },
    one_way: "allowed",
    zones: { asia: listed({ countries: ["KR", "JP"] }), "north-america": listed({ countries: ["US", "CA"] }) },
    tables: [{ carriers: "partners", trip: "one-way", season: null, rows: [row("north-america", "asia", prices(35000, null, 75000, "none"))] }],
    distance_basis: "trip",
    seasons: null,
    surcharges: { default: null, by_carrier: {} },
    dynamic: null,
    dynamic_carriers: [],
    notes: { stopovers: null, open_jaw: null, mixed_cabin: null },
    ...overrides,
  };
}

function hotelState(overrides: State = {}): State {
  return { program: HOTEL_PROGRAM, pricing: "chart", categories: null, dynamic: null, notes: { free_night: null, other: null }, ...overrides };
}

function airports(): Entity {
  const json = {
    source: { url: "https://example.com/airports.csv", fetched: "2026-12-07" },
    airports: [
      { iata: "JFK", name: "John F Kennedy International Airport", country: "US", region: "US-NY", lat: 40.6, lon: -73.8 },
      { iata: "MAO", name: "Eduardo Gomes International Airport", country: "BR", region: "BR-AM", lat: -3.0, lon: -60.0 },
    ],
  };
  return { id: AIRPORTS_ID, kind: "airports", file: `data/${AIRPORTS_ID}.json`, text: JSON.stringify(json), json };
}

const awardDataset = (state: State = {}, events: Parameters<typeof entity>[2] = []) => programDataset([entity(AIR_CHART, awardState(state), events), airports()]);
const hotelDataset = (state: State = {}) => programDataset([entity(HOTEL_CHART, hotelState(state))]);

function awardView(state: State = {}, today = TODAY): AwardChartView {
  const view = maybeAwardView(awardDataset(state), AIR_CHART, today);
  if (!view) throw new Error("no award chart view");
  return view;
}

function hotelView(state: State = {}): HotelChartView {
  const view = maybeHotelView(hotelDataset(state), HOTEL_CHART, TODAY);
  if (!view) throw new Error("no hotel chart view");
  return view;
}

test("a price cell reads the price, 'Not recorded' for null and 'Not offered' for a cabin marked none", () => {
  assert.deepEqual(priceCell(75000), { state: "price", text: "75,000" });
  assert.deepEqual(priceCell(null), { state: "unknown", text: "Not recorded" });
  assert.deepEqual(priceCell("none"), { state: "none", text: "Not offered" });
});

test("a zoned table reads route by route, in cabin order, with each cell labeled", () => {
  const [table] = awardView().tables;
  assert.deepEqual(table.cabins, ["economy", "premium", "business"]);
  assert.deepEqual(table.notOffered, ["first"]);
  assert.deepEqual(table.rows.map((r) => [r.route, r.distance, r.cells.map((c) => c.text)]), [
    [{ from: "north-america", to: "asia", symmetric: true }, null, ["35,000", "Not recorded", "75,000"]],
  ]);
  assert.equal(table.hasDistance, false);
});

test("a cabin column that is unknown in every row stays, so 'Not recorded' isn't hidden", () => {
  const tables = [{ carriers: "partners", trip: "one-way", season: null, rows: [row("asia", "asia", prices(10000, null, null, null))] }];
  const [table] = awardView({ tables }).tables;
  assert.deepEqual(table.cabins, ["economy", "premium", "business", "first"]);
  assert.deepEqual(table.rows[0].cells.map((c) => c.text), ["10,000", "Not recorded", "Not recorded", "Not recorded"]);
});

test("distance bands read as inclusive mile ranges, with an open top band", () => {
  const tables = [{
    carriers: "all", trip: "one-way", season: null,
    rows: [row(null, null, prices(3000, null, 7500, null), { distance: { min: 0, max: 301 } }), row(null, null, prices(9000, null, 20000, null), { distance: { min: 10000, max: null } })],
  }];
  const [table] = awardView({ tables, zones: null }).tables;
  assert.equal(table.hasRoute, false);
  assert.equal(table.hasDistance, true);
  assert.deepEqual(table.rows.map((r) => [r.route, r.distance]), [[null, "0–300"], [null, "10,000 and over"]]);
});

test("table headings name the carriers, trip, season and tier", () => {
  const seasons = { peak: [{ start: "12-20", end: "01-05", recurring: true }] };
  const tables = [
    { carriers: "own", trip: "one-way", season: "peak", tier: { name: "Saver", rank: 1 }, rows: [] },
    { carriers: "own", trip: "one-way", season: "peak", tier: { name: "Standard", rank: 2 }, rows: [] },
    { carriers: "partners", trip: "round-trip", season: "peak", rows: [] },
    { carriers: "partners", trip: "round-trip", season: null, rows: [] },
    { carriers: "all", trip: "one-way", season: null, within: { countries: ["JP"], regions: [], airports: [] }, rows: [] },
    { carriers: "all", trip: "one-way", season: null, within: "same-country", distance_basis: "segment", connections_change_price: true, rows: [] },
    { carriers: "all", trip: "one-way", season: null, within: "asia", rows: [] },
  ];
  const v = awardView({ tables, seasons });
  assert.deepEqual(v.tables.map((t) => t.heading), [
    "Test Airways A flights · One-way · Peak season · Saver (tier 1)",
    "Test Airways A flights · One-way · Peak season · Standard (tier 2)",
    "Partner airlines · Round-trip · Peak season",
    "Partner airlines · Round-trip · Other dates",
    "All airlines · One-way · All dates · Only within Japan",
    "All airlines · One-way · All dates · Only for trips inside a single country (any country)",
    "All airlines · One-way · All dates · Only within zone asia",
  ]);
  assert.deepEqual(v.tables.map((t) => t.anchor), ["table-1", "table-2", "table-3", "table-4", "table-5", "table-6", "table-7"]);
  assert.equal(v.tables[4].within, "Only within Japan");
  assert.equal(v.tables[0].within, null);
  assert.equal(v.tables[5].distanceBasis, "Each flight is priced on its own and the prices are added");
  assert.equal(v.tables[5].connectionsChangePrice, true);
  assert.equal(v.tables[0].distanceBasis, null);
});

test("a season-less table reads 'Other dates' only beside a seasonal table for the same airlines, area and tier; otherwise 'All dates'", () => {
  const seasons = { peak: [{ start: "12-20", end: "01-05", recurring: true }] };
  const japan = { countries: ["JP"], regions: [], airports: [] };
  const tables = [
    { carriers: "own", trip: "one-way", season: "peak", tier: { name: "Saver", rank: 1 }, rows: [] },
    { carriers: "own", trip: "one-way", season: null, tier: { name: "Saver", rank: 1 }, rows: [] },
    { carriers: "own", trip: "one-way", season: null, tier: { name: "Standard", rank: 2 }, rows: [] },
    { carriers: "partners", trip: "one-way", season: "peak", rows: [] },
    { carriers: "partners", trip: "one-way", season: null, within: japan, rows: [] },
    { carriers: { carriers: [TB] }, trip: "one-way", season: null, rows: [] },
  ];
  assert.deepEqual(awardView({ tables, seasons }).tables.map((t) => t.heading.split(" · ").filter((part) => /dates|season/.test(part))), [
    ["Peak season"], ["Other dates"], ["All dates"], ["Peak season"], ["All dates"], ["All dates"],
  ]);
});

test("a table limited to a long list of places counts them in its heading and lists them in full", () => {
  const within = { countries: ["JP", "KR", "TW"], regions: ["US-HI"], airports: ["GUM"] };
  const [table] = awardView({ tables: [{ carriers: "all", trip: "one-way", season: null, within, rows: [] }] }).tables;
  assert.equal(table.heading, "All airlines · One-way · Only within 5 listed places");
  assert.equal(table.within, "Only within Japan, South Korea, Taiwan, US-HI and GUM");
});

test("a chart without seasons doesn't mention seasons in its headings", () => {
  assert.equal(awardView().tables[0].heading, "Partner airlines · One-way");
});

test("seasons list their dates, recurring ones every year, ended ones marked, and a season without dates says so", () => {
  const seasons = {
    peak: [{ start: "12-20", end: "01-05", recurring: true }, { start: "2025-06-01", end: "2025-08-31" }, { start: "2027-06-01", end: "2027-08-31" }],
    "off-peak": [],
    "caribbean-maldives-peak": [{ start: "2026-12-01", end: "2027-03-01" }],
  };
  const v = awardView({ seasons });
  assert.deepEqual(v.seasons, [
    { key: "caribbean-maldives-peak", label: "Caribbean Maldives peak", ranges: ["Dec 1, 2026 – Mar 1, 2027"] },
    { key: "off-peak", label: "Off peak", ranges: [] },
    { key: "peak", label: "Peak", ranges: ["Dec 20 – Jan 5, every year", "Jun 1 – Aug 31, 2025 (ended)", "Jun 1 – Aug 31, 2027"] },
  ]);
  assert.equal(v.seasonsEnded, false);
});

test("a chart whose every table is seasonal and whose recorded seasons have all ended says future prices aren't recorded", () => {
  const seasons = { peak: [{ start: "2025-06-01", end: "2025-08-31" }], "off-peak": [{ start: "2025-09-01", end: "2025-12-31" }] };
  const seasonal = (season: string) => ({ carriers: "all", trip: "one-way", season, rows: [] });
  const ended = awardView({ seasons, tables: [seasonal("peak"), seasonal("off-peak")] });
  assert.equal(ended.seasonsEnded, true);
  assert.match(ended.summary, / This chart's recorded seasons have all ended, so prices for future dates aren't recorded\.$/);
  const withRegular = awardView({ seasons, tables: [seasonal("peak"), { carriers: "all", trip: "one-way", season: null, rows: [] }] });
  assert.equal(withRegular.seasonsEnded, false);
  const recurring = awardView({ seasons: { ...seasons, peak: [{ start: "06-01", end: "08-31", recurring: true }] }, tables: [seasonal("peak"), seasonal("off-peak")] });
  assert.equal(recurring.seasonsEnded, false);
});

test("zones list member countries by name, plus regions and airports included or left out", () => {
  const zones = {
    "north-america": listed({ countries: ["US", "CA"], regions_exclude: ["US-HI"], airports_exclude: ["JFK"] }),
    "south-america": listed({ regions: ["BR-AM"], airports_include: ["MAO"] }),
  };
  const [map] = awardView({ zones, tables: [] }).zoneMaps;
  assert.equal(map.title, "Zones");
  assert.deepEqual(map.zones.map((z) => [z.slug, z.countries, z.regions, z.regionsExcluded, z.airports, z.airportsExcluded, z.text]), [
    ["north-america", ["Canada", "United States"], [], ["US-HI"], [], ["JFK (John F Kennedy International Airport)"], null],
    ["south-america", [], ["BR-AM"], [], ["MAO (Eduardo Gomes International Airport)"], [], null],
  ]);
});

test("a catch-all zone reads 'Everywhere else', naming the countries it leaves out", () => {
  const zones = { japan: listed({ countries: ["JP"] }), rest: { rest: true, except: ["JP", "IN"] }, world: { rest: true, except: [] } };
  const [map] = awardView({ zones, tables: [] }).zoneMaps;
  assert.deepEqual(map.zones.map((z) => [z.slug, z.rest, z.text, z.countries, z.except]), [
    ["japan", false, null, ["Japan"], []],
    ["rest", true, "Everywhere else, except India and Japan", [], ["India", "Japan"]],
    ["world", true, "Everywhere else", [], []],
  ]);
});

test("tables with their own zones get their own zone map; tables with the same map share it", () => {
  const own = { asia: listed({ countries: ["JP"] }) };
  const tables = [
    { carriers: "partners", trip: "one-way", season: null, rows: [row("asia", "asia", prices(1, 1, 1, 1))] },
    { carriers: { carriers: [TB] }, trip: "one-way", season: null, zones: own, rows: [row("asia", "asia", prices(1, 1, 1, 1))] },
    { carriers: { carriers: [TC] }, trip: "one-way", season: null, zones: own, rows: [row("asia", "asia", prices(1, 1, 1, 1))] },
  ];
  const v = awardView({ tables });
  assert.deepEqual(v.zoneMaps.map((m) => [m.anchor, m.title, m.tables]), [
    ["zones", "Zones", [1]],
    ["zones-2", "Zones for tables 2 and 3", [2, 3]],
  ]);
  assert.deepEqual(v.tables.map((t) => t.zoneMap), ["zones", "zones-2", "zones-2"]);
});

test("a distance-only table links a zone map only when it's limited to one of its zones", () => {
  const band = [row(null, null, prices(1, 1, 1, 1), { distance: { min: 0, max: 100 } })];
  const tables = [
    { carriers: "own", trip: "one-way", season: null, within: "asia", rows: band },
    { carriers: "partners", trip: "one-way", season: null, rows: band },
  ];
  assert.deepEqual(awardView({ tables }).tables.map((t) => t.zoneMap), ["zones", null]);
});

test("a listed carrier its program can't book today is marked, rather than shown as bookable", () => {
  const tables = [{ carriers: { carriers: [TC, TD] }, trip: "one-way", season: null, rows: [] }];
  const [table] = awardView({ tables }).tables;
  assert.equal(table.carriers.text, "Test Airways C and Test Airways D");
  assert.deepEqual(table.carriers.listed?.map((c) => [c.name, c.note]), [
    ["Test Airways C", null],
    ["Test Airways D", "Not bookable with Test Air as of Dec 9, 2026"],
  ]);
  assert.match(awardView({ tables }).summary, /Its tables name 1 airline Test Air can't book as of Dec 9, 2026, by its partner rules as recorded\./);
});

test("more than three listed carriers are counted in the heading", () => {
  const tables = [{ carriers: { carriers: [TA, TB, TC, TD] }, trip: "one-way", season: null, rows: [] }];
  assert.equal(awardView({ tables }).tables[0].heading, "4 listed airlines · One-way");
});

test("airlines priced dynamically are named, and no table claims them", () => {
  const tables = [
    { carriers: "own", trip: "one-way", season: null, rows: [] },
    { carriers: "partners", trip: "one-way", season: null, rows: [] },
    { carriers: { carriers: [TB, TC] }, trip: "one-way", season: null, rows: [] },
  ];
  const v = awardView({ tables, dynamic_carriers: [TA, TC] });
  assert.deepEqual(v.dynamicCarriers.map((c) => c.name), ["Test Airways A", "Test Airways C"]);
  assert.deepEqual(v.tables.map((t) => t.dynamicExcept.map((c) => c.name)), [["Test Airways A"], ["Test Airways C"], []]);
  assert.deepEqual(v.tables[2].carriers.listed?.map((c) => c.note), [null, "Priced dynamically"]);
  assert.match(v.summary, /Test Airways A and Test Airways C are priced dynamically, not from the chart\./);
});

test("a dynamic chart has no tables, says it's priced dynamically, and shows only what's recorded of its range", () => {
  const v = awardView({ pricing: "dynamic", zones: null, tables: null, distance_basis: null, dynamic: { floor: prices(5000, null, "none", null), cap: null } });
  assert.equal(v.pricing, "dynamic");
  assert.deepEqual(v.tables, []);
  assert.equal(v.summary, "Test Air prices awards dynamically, with no published chart.");
  assert.deepEqual(v.dynamic?.map((d) => [d.cabin, d.floor.text, d.cap.text]), [
    ["economy", "5,000", "Not recorded"],
    ["premium", "Not recorded", "Not recorded"],
    ["business", "Not offered", "Not recorded"],
    ["first", "Not recorded", "Not recorded"],
  ]);
  assert.equal(awardView({ pricing: "dynamic", zones: null, tables: null, distance_basis: null }).dynamic, null);
});

test("a chart whose pricing isn't recorded says so", () => {
  const v = awardView({ pricing: "unknown", zones: null, tables: null, distance_basis: null });
  assert.equal(v.summary, "How Test Air prices awards isn't recorded.");
  assert.deepEqual([v.tables, v.zoneMaps], [[], []]);
});

test("the chart's rules read in words: unit, one-way, distance basis, surcharges and notes", () => {
  const v = awardView({
    unit: { kind: "named", name: "Airpoints Dollars" },
    one_way: "half-round-trip",
    distance_basis: "segment",
    surcharges: { default: "low", by_carrier: { [TB]: { level: "high", typical_usd: 450 } } },
    notes: { stopovers: "One stopover for 5,000 points", open_jaw: null, mixed_cabin: null },
  });
  assert.equal(v.unit, "Airpoints Dollars");
  assert.equal(v.oneWay, "Half the round-trip price");
  assert.equal(v.distanceBasis, "Each flight is priced on its own and the prices are added");
  assert.deepEqual(v.surcharges, { default: "Low", byCarrier: [{ carrier: { id: TB, name: "Test Airways B", path: "/airlines/tb/" }, level: "High", typical: "$450" }] });
  assert.deepEqual(v.notes, [{ label: "Stopovers", text: "One stopover for 5,000 points" }]);
  assert.equal(awardView({ one_way: null }).oneWay, "Not recorded");
  assert.equal(awardView({ unit: { kind: "currency", currency: "NZD" } }).unit, "NZD");
  assert.deepEqual(awardView().surcharges, { default: "Not recorded", byCarrier: [] });
});

test("a chart with several zone maps counts the maps, not a sum of zones that may repeat across them", () => {
  const tables = [
    { carriers: "partners", trip: "one-way", season: null, rows: [] },
    { carriers: { carriers: [TB] }, trip: "one-way", season: null, zones: { asia: listed({ countries: ["JP"] }) }, rows: [] },
  ];
  const v = awardView({ tables });
  assert.match(v.summary, /: 2 price tables over 2 zone maps, in points\./);
  assert.equal(zonesText(v), "2 zone maps");
});

test("a chart's zones read as a count for one map, or priced by distance for none", () => {
  assert.equal(zonesText(awardView()), "2 zones");
  assert.equal(zonesText(awardView({ zones: null })), "priced by distance");
});

test("the summary answers first: what prices the chart has and over what", () => {
  assert.equal(awardView().summary, "Test Air prices awards from a published chart: 1 price table over 2 zones, in points. One-way awards are allowed.");
  const byDistance = [{ carriers: "all", trip: "one-way", season: null, rows: [row(null, null, prices(1, 1, 1, 1), { distance: { min: 0, max: 100 } })] }];
  assert.equal(awardView({ zones: null, tables: byDistance, one_way: "not-allowed" }).summary, "Test Air prices awards from a published chart: 1 price table priced by distance, in points. One-way awards aren't allowed.");
});

test("a chart's view carries its program, sources and a timeline whose events read as chart changes", () => {
  const change = event("2026-11-tables", "2026-11-25", [{ op: "set", path: "/tables", from: [], to: [] }, { op: "set", path: "/notes", from: {}, to: {} }], { audience: "all" });
  const v = maybeAwardView(awardDataset({}, [change]), AIR_CHART, TODAY)!;
  assert.deepEqual([v.name, v.slug, v.program], ["Test Air award chart", "test-air", { id: AIR, name: "Test Air", path: "/programs/test-air/" }]);
  assert.equal(v.basics.path, "/charts/test-air/");
  assert.deepEqual(v.basics.timeline.map((e) => e.text), ["Price tables changed; Notes changed"]);
  assert.equal(v.basics.lastChanged, "2026-11-25");
  assert.deepEqual(v.since, { start: "2019-01-01", end: "2019-01-01" });
  assert.deepEqual(v.sources.map((s) => s.url), ["https://example.com/premier"]);
});

test("a chart not yet in effect has no view; a hotel chart isn't an award chart", () => {
  const late = programDataset([entity(AIR_CHART, awardState(), [], "2027-01-01")]);
  assert.equal(maybeAwardView(late, AIR_CHART, TODAY), null);
  assert.throws(() => maybeAwardView(hotelDataset(), HOTEL_CHART, TODAY), /is a hotel-chart, not an award-chart/);
});

test("a hotel chart is categories by price level, levels cheapest first, categories in natural order", () => {
  const categories = {
    "10": { peak: 40000, standard: 35000, "off-peak": 30000 },
    "2": { peak: 9500, standard: 8000, "off-peak": 6500 },
    A: { peak: null, standard: 12000, "off-peak": null },
  };
  const v = hotelView({ categories });
  assert.deepEqual(v.levels, [{ key: "off-peak", label: "Off peak" }, { key: "standard", label: "Standard" }, { key: "peak", label: "Peak" }]);
  assert.deepEqual(v.categories.map((c) => [c.key, c.cells.map((x) => x.text)]), [
    ["2", ["6,500", "8,000", "9,500"]],
    ["10", ["30,000", "35,000", "40,000"]],
    ["A", ["Not recorded", "12,000", "Not recorded"]],
  ]);
  assert.equal(v.summary, "Test Hotel prices free nights from a published chart: 3 categories at 3 price levels, from 6,500 to 40,000 points.");
});

test("a category missing a level reads 'Not recorded' for it, not a blank", () => {
  const v = hotelView({ categories: { "1": { standard: 5000 }, "2": { standard: 9000, peak: 12000 } } });
  assert.deepEqual(v.categories.map((c) => c.cells.map((x) => x.text)), [["5,000", "Not recorded"], ["9,000", "12,000"]]);
});

test("a dynamic hotel chart says so, with the floor and cap only when recorded", () => {
  const v = hotelView({ pricing: "dynamic", dynamic: { floor: 5000, cap: null }, notes: { free_night: "Fifth night free", other: null } });
  assert.deepEqual(v.categories, []);
  assert.deepEqual(v.dynamic, { floor: "5,000", cap: "Not recorded" });
  assert.equal(v.summary, "Test Hotel prices free nights dynamically, with no published chart. The lowest price we've recorded is 5,000 points.");
  assert.deepEqual(v.notes, [{ label: "Free nights", text: "Fifth night free" }]);
  assert.equal(hotelView({ pricing: "dynamic", dynamic: { floor: 5000, cap: 250000 } }).summary, "Test Hotel prices free nights dynamically, with no published chart. Recorded prices run from 5,000 to 250,000 points.");
  assert.equal(hotelView({ pricing: "unknown" }).summary, "How Test Hotel prices free nights isn't recorded.");
});

test("the charts index lists award and hotel charts with program, pricing and last change", () => {
  const ds = programDataset([entity(AIR_CHART, awardState({ dynamic_carriers: [TA] })), entity(HOTEL_CHART, hotelState({ pricing: "dynamic", dynamic: { floor: null, cap: null } }))]);
  const index = chartsIndex(ds, TODAY);
  assert.deepEqual(index.award.map((r) => [r.name, r.program.name, r.pricing, r.dynamicCarriers, r.path, r.lastChanged]), [
    ["Silent Air award chart", "Silent Air", "dynamic", 0, "/charts/silent-air/", "2019-01-01"],
    ["Test Air award chart", "Test Air", "chart", 1, "/charts/test-air/", "2019-01-01"],
  ]);
  assert.deepEqual(index.hotel.map((r) => [r.name, r.pricing, r.path]), [["Test Hotel hotel chart", "dynamic", "/charts/hotels/test-hotel/"]]);
});

const real = loadDataset(join(REPO_ROOT, "data")).dataset;

test("every real chart has a view, and every cell of every table reads as a price, 'Not recorded' or 'Not offered'", () => {
  const index = chartsIndex(real, TODAY);
  assert.equal(index.award.length, 48);
  assert.equal(index.hotel.length, 9);
  for (const row of index.award) {
    const v = maybeAwardView(real, row.id, TODAY)!;
    assert.ok(v, row.id);
    const text = JSON.stringify(v);
    assert.doesNotMatch(text, /undefined|NaN|\[object Object\]/, row.id);
    for (const table of v.tables) for (const r of table.rows) assert.equal(r.cells.length, table.cabins.length, row.id);
  }
  for (const row of index.hotel) assert.ok(maybeHotelView(real, row.id, TODAY), row.id);
});

test("Emirates' chart names airlines Emirates Skywards can't book today, and marks them", () => {
  const v = maybeAwardView(real, "global/award-charts/emirates-skywards", TODAY)!;
  const marked = v.tables.flatMap((t) => t.carriers.listed ?? []).filter((c) => c.note?.startsWith("Not bookable")).map((c) => c.id.split("/")[2]);
  assert.deepEqual([...new Set(marked)].sort(), ["a3", "cm", "ga", "sa", "tp"]);
  assert.equal(v.dynamicCarriers.map((c) => c.id).join(), "global/carriers/ek");
});

test("a real catch-all zone reads 'Everywhere else'", () => {
  const v = maybeAwardView(real, "global/award-charts/cathay-asia-miles", TODAY)!;
  const rest = v.zoneMaps.flatMap((m) => m.zones).find((z) => z.rest);
  assert.equal(rest?.text, "Everywhere else");
});

test("a real seasonal hotel chart reads cheapest level first, and a real dynamic award chart says so", () => {
  const hyatt = maybeHotelView(real, "global/hotel-charts/world-of-hyatt", TODAY)!;
  assert.deepEqual(hyatt.levels.map((l) => l.key), ["lowest", "low", "moderate", "upper", "top"]);
  assert.equal(hyatt.categories[0].key, "1");
  const united = maybeAwardView(real, "global/award-charts/united-mileageplus", TODAY)!;
  assert.equal(united.pricing, "dynamic");
});
