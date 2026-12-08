import { test } from "node:test";
import assert from "node:assert/strict";
import { awardOptions, awardPrice, hotelPrice, inSeason } from "./awards.js";
import { at, AWARD, carrier, datasetWith, setChart, XA } from "./award-fixtures.js";
import { distanceMiles } from "./geo.js";
import { airlineProgramState, airport, airportsFile, awardChartState, carrierState, event, hotelChartState, source, TEST_AIRPORTS, timeline } from "./test-fixtures.js";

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

function recurringSeasonal(range: { start: string; end: string; recurring: true }) {
  const state = awardChartState({ seasons: { winter: [range] } });
  const winter = structuredClone((state.tables as any)[0]);
  winter.season = "winter";
  winter.rows[0].prices.business = 95000;
  (state.tables as any).push(winter);
  return datasetWith((w) => setChart(w, state));
}

test("a recurring season matches the same month and day in any year", () => {
  const dataset = recurringSeasonal({ start: "01-10", end: "03-14", recurring: true });
  for (const date of ["2027-02-01", "2031-02-01", "2027-01-10", "2031-03-14"]) assert.equal(points(awardPrice(dataset, { ...base, date }, { asOf: "2026-12-07" })), 95000, date);
  for (const date of ["2027-01-09", "2031-03-15"]) assert.equal(points(awardPrice(dataset, { ...base, date }, { asOf: "2026-12-07" })), 75000, date);
});

test("a recurring season that wraps the year end matches both sides of New Year, not summer", () => {
  const dataset = recurringSeasonal({ start: "12-15", end: "01-05", recurring: true });
  for (const date of ["2027-12-20", "2028-01-03", "2027-12-15", "2028-01-05"]) assert.equal(points(awardPrice(dataset, { ...base, date }, { asOf: "2026-12-07" })), 95000, date);
  for (const date of ["2027-06-01", "2027-12-14", "2028-01-06"]) assert.equal(points(awardPrice(dataset, { ...base, date }, { asOf: "2026-12-07" })), 75000, date);
});

test("inSeason compares full ranges by date and recurring ranges by month and day", () => {
  assert.equal(inSeason({ start: "2027-03-14", end: "2027-04-06" }, "2028-03-20"), false);
  assert.equal(inSeason({ start: "2027-03-14", end: "2027-04-06" }, "2027-03-20"), true);
  assert.equal(inSeason({ start: "12-15", end: "01-05", recurring: true }, "2031-01-03"), true);
  assert.equal(inSeason({ start: "12-15", end: "01-05", recurring: true }, "2031-06-01"), false);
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
  assert.equal(points(quote), 87500);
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

function mixedBasisState(overrides: Record<string, unknown> = {}) {
  const band = (min: number, max: number | null, business: number) => ({ from: null, to: null, symmetric: true, distance: { min, max }, prices: { economy: null, premium: null, business, first: null } });
  return awardChartState({
    zones: null,
    distance_basis: "trip",
    tables: [
      { carriers: "own", trip: "one-way", season: null, distance_basis: "segment", rows: [band(0, 6000, 20000), band(6000, null, 70000)] },
      { carriers: "partners", trip: "one-way", season: null, rows: [band(0, 6000, 40000), band(6000, null, 90000)] },
    ],
    ...overrides,
  });
}

test("a segment own table prices each leg while a trip partner table prices the whole trip", () => {
  const dataset = datasetWith((w) => setChart(w, mixedBasisState()));
  const via = { ...base, via: ["ICN"] };
  const own = awardPrice(dataset, { ...via, carrier: carrier("xa") }, { asOf: "2026-12-07" });
  const partner = awardPrice(dataset, via, { asOf: "2026-12-07" });
  assert.equal(points(own), 20000 + 20000);
  assert.equal(points(partner), 90000);
});

test("a table without its own basis uses the chart's", () => {
  const state = mixedBasisState({ distance_basis: "segment" });
  (state.tables as any)[0].distance_basis = "trip";
  const dataset = datasetWith((w) => setChart(w, state));
  const via = { ...base, via: ["ICN"] };
  assert.equal(points(awardPrice(dataset, { ...via, carrier: carrier("xa") }, { asOf: "2026-12-07" })), 70000);
  assert.equal(points(awardPrice(dataset, via, { asOf: "2026-12-07" })), 40000 + 40000);
});

test("tables of one quote with different bases each price their own way, giving a range", () => {
  const state = mixedBasisState();
  (state.tables as any)[0].carriers = "all";
  (state.tables as any)[1].carriers = "all";
  const dataset = datasetWith((w) => setChart(w, state));
  const quote = awardPrice(dataset, { ...base, via: ["ICN"] }, { asOf: "2026-12-07" });
  assert.deepEqual(points(quote), { min: 40000, max: 90000 });
});

test("a chart event changes prices from its date, and its sources join the quote", () => {
  const dataset = datasetWith((w) => {
    const devalued = structuredClone(awardChartState().tables as any);
    devalued[0].rows[0].prices.business = 90000;
    w[AWARD] = timeline("award-chart", AWARD, awardChartState(), [
      event("devaluation", "2027-01-01", [{ op: "set", path: "/tables", from: awardChartState().tables, to: devalued }], { sources: [source({ url: "https://example.com/new-chart", accessed: "2026-12-20" })] }),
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

test("quotes carry the chart's price unit", () => {
  const unit = { kind: "named", name: "Airpoints Dollars" };
  const priced = awardPrice(datasetWith((w) => setChart(w, awardChartState({ unit }))), base, { asOf: "2026-12-07" });
  assert.deepEqual(priced.status === "priced" && priced.unit, unit);
  const dynamic = awardPrice(datasetWith((w) => setChart(w, awardChartState({ unit, dynamic_carriers: [carrier("xb")] }))), base, { asOf: "2026-12-07" });
  assert.deepEqual(dynamic.status === "dynamic" && dynamic.unit, unit);
  const plain = awardPrice(datasetWith(), base, { asOf: "2026-12-07" });
  assert.deepEqual(plain.status === "priced" && plain.unit, { kind: "points" });
});

test("awardOptions ranks a named-unit quote after every points quote, however small its number", () => {
  const dataset = datasetWith((w) => {
    w["global/programs/xb-plus"] = timeline("program", "global/programs/xb-plus", airlineProgramState("global/carriers/xa"));
    const dollars = awardChartState({ program: "global/programs/xb-plus", unit: { kind: "named", name: "Airpoints Dollars" } });
    (dollars.tables as any)[0].rows[0].prices.business = 1300;
    w["global/award-charts/xb-plus"] = timeline("award-chart", "global/award-charts/xb-plus", dollars);
    w["global/programs/xb-club"] = timeline("program", "global/programs/xb-club", airlineProgramState("global/carriers/xb"));
    w["global/award-charts/xb-club"] = timeline("award-chart", "global/award-charts/xb-club", awardChartState({ program: "global/programs/xb-club", pricing: "dynamic", zones: null, tables: null, seasons: null, distance_basis: null, dynamic: { floor: null, cap: null } }));
  });
  const { program: _drop, ...request } = base;
  const quotes = awardOptions(dataset, request, { asOf: "2026-12-07" });
  assert.deepEqual(quotes.map((q) => [q.program, q.status, points(q)]), [
    [XA, "priced", 75000],
    ["global/programs/xb-plus", "priced", 1300],
    ["global/programs/xb-club", "dynamic", undefined],
  ]);
});

test("a carrier listed as dynamic in a chart is dynamic, the operator included, while others stay priced", () => {
  const dataset = datasetWith((w) => setChart(w, awardChartState({ dynamic_carriers: [carrier("xb"), carrier("xa")] })));
  const ask = (c: string) => awardPrice(dataset, { ...base, carrier: carrier(c) }, { asOf: "2026-12-07" });
  const partner = ask("xb");
  assert.equal(partner.status, "dynamic");
  assert.deepEqual(partner.status === "dynamic" && [partner.floor, partner.cap, partner.verified], [null, null, true]);
  assert.equal(partner.status === "dynamic" && partner.sources.length > 0, true);
  assert.equal(ask("xa").status, "dynamic");
  const unlisted = awardPrice(datasetWith((w) => setChart(w, awardChartState({ dynamic_carriers: [carrier("xa")] }))), base, { asOf: "2026-12-07" });
  assert.equal(unlisted.status, "priced");
});

test("a dynamic carrier still has to be bookable", () => {
  const dataset = datasetWith((w) => {
    w["global/carriers/xd"] = timeline("carrier", "global/carriers/xd", carrierState("XD"));
    setChart(w, awardChartState({ dynamic_carriers: [carrier("xd")] }));
  });
  const quote = awardPrice(dataset, { ...base, carrier: carrier("xd") }, { asOf: "2026-12-07" });
  assert.equal(quote.status, "not-bookable");
});

test("awardOptions sorts a chart's dynamic-carrier quote with the other dynamic ones", () => {
  const dataset = datasetWith((w) => {
    w["global/programs/xb-plus"] = timeline("program", "global/programs/xb-plus", airlineProgramState("global/carriers/xa"));
    w["global/award-charts/xb-plus"] = timeline("award-chart", "global/award-charts/xb-plus", awardChartState({ program: "global/programs/xb-plus", dynamic_carriers: [carrier("xb")] }));
    w["global/programs/xb-lite"] = timeline("program", "global/programs/xb-lite", airlineProgramState("global/carriers/xb"));
  });
  const { program: _drop, ...request } = base;
  const quotes = awardOptions(dataset, request, { asOf: "2026-12-07" });
  assert.deepEqual(quotes.map((q) => [q.program, q.status]), [
    [XA, "priced"],
    ["global/programs/xb-plus", "dynamic"],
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
  const unknownCategory = hotelPrice(dataset, { program, category: "9" }, { asOf: "2026-12-07" });
  assert.equal(unknownCategory.status === "unknown" && unknownCategory.reason, "no-category");
  const nullSeason = hotelPrice(dataset, { program, category: "2" }, { asOf: "2026-12-07" });
  assert.equal(nullSeason.status === "unknown" && nullSeason.reason, "no-price");
  assert.match(nullSeason.status === "unknown" ? nullSeason.detail : "", /peak/);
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

function withPeakBusiness(business: number | null) {
  const state = seasonal();
  (state.tables as any)[2].rows[0].prices.business = business;
  return state;
}

test("an undated quote is unknown when a season's price is unknown", () => {
  const dataset = datasetWith((w) => setChart(w, withPeakBusiness(null)));
  const quote = awardPrice(dataset, base, { asOf: "2026-12-07" });
  assert.equal(quote.status === "unknown" && quote.reason, "no-price");
  assert.match(quote.status === "unknown" ? quote.detail : "", /peak/);
  assert.equal(points(awardPrice(dataset, { ...base, date: "2027-05-01" }, { asOf: "2026-12-07" })), 75000);
});

test("an undated range never mixes one-way and round-trip prices", () => {
  const state = seasonal();
  (state.tables as any)[2].trip = "round-trip";
  (state.tables as any)[2].rows[0].prices.business = 140000;
  const quote = awardPrice(datasetWith((w) => setChart(w, state)), base, { asOf: "2026-12-07" });
  assert.equal(points(quote), 75000);
  assert.equal(quote.status === "priced" && quote.trip, "one-way");
});

test("awardOptions throws for an unknown carrier or airport", () => {
  const { program: _drop, ...request } = base;
  assert.throws(() => awardOptions(datasetWith(), { ...request, carrier: "global/carriers/typo" }), /Unknown carrier/);
  assert.throws(() => awardOptions(datasetWith(), { ...request, from: "ZZZ" }), /Unknown airport "ZZZ"/);
});

test("awardPrice and awardOptions throw for a travel date that is not YYYY-MM-DD", () => {
  const { program: _drop, ...request } = base;
  const message = /Invalid travel date "2027-03-15T09:00:00Z"; use YYYY-MM-DD/;
  assert.throws(() => awardPrice(datasetWith(), { ...base, date: "2027-03-15T09:00:00Z" }, { asOf: "2026-12-07" }), message);
  assert.throws(() => awardOptions(datasetWith(), { ...request, date: "2027-03-15T09:00:00Z" }, { asOf: "2026-12-07" }), message);
});

test("hotelPrice matches a season written as the chart page writes it", () => {
  const quote = hotelPrice(datasetWith(), { program: "global/programs/hotel-points", category: "1", season: "Off-Peak" }, { asOf: "2026-12-07" });
  assert.equal(points(quote), 3500);
});

function partnerZoneMaps() {
  const zone = (countries: string[], airports: string[] = []) => ({ countries, regions: [], regions_exclude: [], airports_include: airports, airports_exclude: [] });
  const row = (from: string, to: string, business: number) => ({ from, to, symmetric: true, distance: null, prices: { economy: null, premium: null, business, first: null } });
  return awardChartState({
    tables: [
      { carriers: "own", trip: "one-way", season: null, zones: { home: zone(["US"]), europe: zone(["GB", "ES"]) }, rows: [row("home", "europe", 60000)] },
      { carriers: "partners", trip: "one-way", season: null, zones: { americas: zone(["US"]), london: zone([], ["LHR"]) }, rows: [row("americas", "london", 50000)] },
    ],
  });
}

test("each table prices an airport from its own zone map", () => {
  const dataset = datasetWith((w) => setChart(w, partnerZoneMaps()));
  const own = awardPrice(dataset, { ...base, to: "LHR", carrier: carrier("xa") }, { asOf: "2026-12-07" });
  const partner = awardPrice(dataset, { ...base, to: "LHR" }, { asOf: "2026-12-07" });
  assert.equal(points(own), 60000);
  assert.deepEqual(own.status === "priced" && own.zones, { from: "home", to: "europe" });
  assert.equal(points(partner), 50000);
  assert.deepEqual(partner.status === "priced" && partner.zones, { from: "americas", to: "london" });
});

test("a table with its own zones never falls back to the chart's zones", () => {
  const quote = awardPrice(datasetWith((w) => setChart(w, partnerZoneMaps())), base, { asOf: "2026-12-07" });
  assert.equal(quote.status === "unknown" && quote.reason, "no-zone");
  assert.match(quote.status === "unknown" ? quote.detail : "", /HND is in no zone of this table/);
});

test("a table without its own zones still uses the chart's", () => {
  const state = partnerZoneMaps();
  (state.tables as any)[1] = structuredClone((awardChartState().tables as any)[0]);
  assert.equal(points(awardPrice(datasetWith((w) => setChart(w, state)), base, { asOf: "2026-12-07" })), 75000);
});

test("a multi-table quote gives zones only when every chosen table resolved the same ones", () => {
  const same = awardPrice(datasetWith((w) => setChart(w, seasonal())), base, { asOf: "2026-12-07" });
  assert.deepEqual(same.status === "priced" && same.zones, { from: "home", to: "asia" });
  const state = seasonal();
  const zone = (countries: string[]) => ({ countries, regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] });
  (state.tables as any)[2].zones = { us: zone(["US"]), japan: zone(["JP"]) };
  (state.tables as any)[2].rows = [{ ...(state.tables as any)[2].rows[0], from: "us", to: "japan" }];
  const mixed = awardPrice(datasetWith((w) => setChart(w, state)), base, { asOf: "2026-12-07" });
  assert.deepEqual(points(mixed), { min: 75000, max: 95000 });
  assert.equal(mixed.status === "priced" && mixed.zones, null);
});

const NORTH_AMERICA_AIRPORTS = [...TEST_AIRPORTS, airport("ORD", "US", "US-IL", 41.9786, -87.9048), airport("YYZ", "CA", "CA-ON", 43.6777, -79.6248)].sort((a, b) => a.iata.localeCompare(b.iata));
const band = (min: number, max: number | null, business: number) => ({ from: null, to: null, symmetric: true, distance: { min, max }, prices: { economy: null, premium: null, business, first: null } });
const NORTH_AMERICA = { countries: ["CA", "US"], regions: [], airports: [] };
const generalBands = () => [band(0, 1151, 11000), band(1151, 3000, 20000), band(3000, 4000, 25000), band(4000, null, 50000)];
const shortHaulBands = () => [band(0, 1151, 9000)];

function avios(tables: Record<string, unknown>[], overrides: Record<string, unknown> = {}) {
  const state = awardChartState({ zones: null, distance_basis: "segment", tables, ...overrides });
  return datasetWith((w) => {
    w["global/geo/airports"] = airportsFile(NORTH_AMERICA_AIRPORTS);
    setChart(w, state);
  });
}

const partnerTables = () => [
  { carriers: "partners", trip: "one-way", season: null, rows: generalBands() },
  { carriers: "partners", trip: "one-way", season: null, within: NORTH_AMERICA, rows: shortHaulBands() },
];
const trip = (from: string, to: string, over: Record<string, unknown> = {}) => ({ ...base, from, to, ...over });

test("a table limited to North America prices JFK to ORD; the general table prices JFK to LHR", () => {
  const dataset = avios(partnerTables());
  assert.equal(points(awardPrice(dataset, trip("JFK", "ORD"), { asOf: "2026-12-07" })), 9000);
  assert.equal(points(awardPrice(dataset, trip("JFK", "LHR"), { asOf: "2026-12-07" })), 25000);
});

test("the limited table wins over the general one when both could price the trip", () => {
  const dataset = avios(partnerTables());
  const quote = awardPrice(dataset, trip("JFK", "YYZ"), { asOf: "2026-12-07" });
  assert.equal(points(quote), 9000);
  const reversed = avios([...partnerTables()].reverse());
  assert.equal(points(awardPrice(reversed, trip("YYZ", "JFK"), { asOf: "2026-12-07" })), 9000);
});

test("a limited table never prices a trip with any airport outside its area; the general table does", () => {
  const dataset = avios([{ ...partnerTables()[0] }, { ...partnerTables()[1], rows: [band(0, null, 1)] }]);
  const general = (from: string, to: string) => {
    const miles = distanceMiles(at(from), at(to));
    return generalBands().find((b) => miles >= b.distance.min && (b.distance.max === null || miles < b.distance.max))!.prices.business;
  };
  assert.equal(points(awardPrice(dataset, trip("LHR", "JFK"), { asOf: "2026-12-07" })), general("LHR", "JFK"));
  assert.equal(points(awardPrice(dataset, trip("JFK", "LHR"), { asOf: "2026-12-07" })), general("JFK", "LHR"));
  assert.equal(points(awardPrice(dataset, trip("JFK", "SFO", { via: ["LHR"] }), { asOf: "2026-12-07" })), general("JFK", "LHR") + general("LHR", "SFO"));
  assert.equal(points(awardPrice(dataset, trip("JFK", "SFO", { via: ["ORD"] }), { asOf: "2026-12-07" })), 2);
});

test("a trip inside the area beyond the limited table's bands is unknown, not the general price", () => {
  const quote = awardPrice(avios(partnerTables()), trip("JFK", "SFO"), { asOf: "2026-12-07" });
  assert.equal(quote.status === "unknown" && quote.reason, "no-row");
});

test("a limited table may name a zone, resolved against the table's own zones", () => {
  const zone = (countries: string[]) => ({ countries, regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] });
  const dataset = avios([
    { carriers: "partners", trip: "one-way", season: null, rows: generalBands() },
    { carriers: "partners", trip: "one-way", season: null, zones: { "north-america": zone(["US", "CA"]) }, within: "north-america", rows: shortHaulBands() },
  ]);
  assert.equal(points(awardPrice(dataset, trip("JFK", "ORD"), { asOf: "2026-12-07" })), 9000);
  assert.equal(points(awardPrice(dataset, trip("JFK", "LHR"), { asOf: "2026-12-07" })), 25000);
});

test("a limited table naming a zone its zone set lacks makes the quote unknown", () => {
  const dataset = avios([
    { carriers: "partners", trip: "one-way", season: null, rows: generalBands() },
    { carriers: "partners", trip: "one-way", season: null, within: "north-america", rows: shortHaulBands() },
  ]);
  const quote = awardPrice(dataset, trip("JFK", "LHR"), { asOf: "2026-12-07" });
  assert.equal(quote.status, "unknown");
  assert.match(quote.status === "unknown" ? quote.detail : "", /north-america/);
});

test("a limited table naming the carrier does not hide the general table outside its area", () => {
  const dataset = avios([
    { carriers: "partners", trip: "one-way", season: null, rows: generalBands() },
    { carriers: { carriers: [carrier("xb")] }, trip: "one-way", season: null, within: NORTH_AMERICA, rows: shortHaulBands() },
  ]);
  assert.equal(points(awardPrice(dataset, trip("JFK", "ORD"), { asOf: "2026-12-07" })), 9000);
  assert.equal(points(awardPrice(dataset, trip("JFK", "LHR"), { asOf: "2026-12-07" })), 25000);
});

test("a limited table naming the carrier beats a general table naming it inside the area", () => {
  const dataset = avios([
    { carriers: { carriers: [carrier("xb")] }, trip: "one-way", season: null, rows: generalBands() },
    { carriers: { carriers: [carrier("xb")] }, trip: "one-way", season: null, within: NORTH_AMERICA, rows: shortHaulBands() },
  ]);
  assert.equal(points(awardPrice(dataset, trip("JFK", "ORD"), { asOf: "2026-12-07" })), 9000);
});

test("a limited partners table and a table naming the carrier both applying is unknown, not a guess", () => {
  const dataset = avios([
    { carriers: { carriers: [carrier("xb")] }, trip: "one-way", season: null, rows: generalBands() },
    { carriers: "partners", trip: "one-way", season: null, within: NORTH_AMERICA, rows: shortHaulBands() },
  ]);
  const inside = awardPrice(dataset, trip("JFK", "ORD"), { asOf: "2026-12-07" });
  assert.equal(inside.status, "unknown");
  assert.match(inside.status === "unknown" ? inside.detail : "", /limited to an area/);
  assert.equal(points(awardPrice(dataset, trip("JFK", "LHR"), { asOf: "2026-12-07" })), 25000);
});

test("a limited table applies only to the carriers it covers", () => {
  const dataset = avios([
    { carriers: "all", trip: "one-way", season: null, rows: generalBands() },
    { carriers: "own", trip: "one-way", season: null, within: NORTH_AMERICA, rows: shortHaulBands() },
  ]);
  assert.equal(points(awardPrice(dataset, trip("JFK", "ORD"), { asOf: "2026-12-07" })), 11000);
  assert.equal(points(awardPrice(dataset, trip("JFK", "ORD", { carrier: carrier("xa") }), { asOf: "2026-12-07" })), 9000);
});

test("inside the area, seasons are picked among the limited tables only", () => {
  const seasons = { peak: [{ start: "2027-03-14", end: "2027-04-06" }] };
  const dataset = avios([...partnerTables(), { carriers: "partners", trip: "one-way", season: "peak", rows: generalBands().map((b) => ({ ...b, prices: { ...b.prices, business: b.prices.business * 2 } })) }], { seasons });
  assert.equal(points(awardPrice(dataset, trip("JFK", "ORD", { date: "2027-03-20" }), { asOf: "2026-12-07" })), 9000);
  assert.equal(points(awardPrice(dataset, trip("JFK", "LHR", { date: "2027-03-20" }), { asOf: "2026-12-07" })), 50000);
  assert.equal(points(awardPrice(dataset, trip("JFK", "ORD"), { asOf: "2026-12-07" })), 9000);
});

test("a trip partly inside the area of a per-flight limited table is unknown, not the general price", () => {
  const quote = awardPrice(avios(partnerTables()), trip("YYZ", "LHR", { via: ["ORD"] }), { asOf: "2026-12-07" });
  assert.equal(quote.status, "unknown");
  assert.match(quote.status === "unknown" ? quote.detail : "", /part of this trip is inside CA, US, whose table this chart prices per flight; price it leg by leg/);
});

test("a trip partly inside a per-flight limited zone names the zone", () => {
  const zone = (countries: string[]) => ({ countries, regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] });
  const dataset = avios([
    { carriers: "partners", trip: "one-way", season: null, rows: generalBands() },
    { carriers: "partners", trip: "one-way", season: null, zones: { "north-america": zone(["US", "CA"]) }, within: "north-america", rows: shortHaulBands() },
  ]);
  const quote = awardPrice(dataset, trip("YYZ", "LHR", { via: ["ORD"] }), { asOf: "2026-12-07" });
  assert.match(quote.status === "unknown" ? quote.detail : "", /part of this trip is inside north-america/);
});

test("a trip partly inside the area of a whole-trip limited table takes the general price", () => {
  const tables = partnerTables().map((t) => ({ ...t, distance_basis: "trip" }));
  const quote = awardPrice(avios(tables), trip("YYZ", "LHR", { via: ["ORD"] }), { asOf: "2026-12-07" });
  assert.equal(quote.status, "priced");
});
