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

test('a round-trip table with one_way "allowed" quotes the round-trip price', () => {
  const allowed = awardChartState({ one_way: "allowed" });
  (allowed.tables as any)[0].trip = "round-trip";
  const quote = ask(datasetWith((w) => setChart(w, allowed)));
  assert.equal(quote.status === "priced" && quote.points, 75000);
  assert.equal(quote.status === "priced" && quote.trip, "round-trip");
  assert.equal(quote.status === "priced" && quote.halved, false);
});

test("a distance-only table prices partner flights between airports in no zone; own flights still price by zone", () => {
  const tables = structuredClone(awardChartState().tables) as any[];
  tables[0] = {
    carriers: "partners",
    trip: "one-way",
    season: null,
    rows: [
      { from: null, to: null, symmetric: true, distance: { min: 0, max: 1000 }, prices: { economy: 10000, premium: null, business: 20000, first: "none" } },
      { from: null, to: null, symmetric: true, distance: { min: 1000, max: null }, prices: { economy: 20000, premium: null, business: 40000, first: "none" } },
    ],
  };
  const dataset = datasetWith((world) => setChart(world, awardChartState({ tables })));
  const partner = ask(dataset, { from: "LHR", to: "MAD" });
  assert.equal(partner.status, "priced");
  if (partner.status === "priced") assert.equal(partner.points, 20000);
  const own = ask(dataset, { from: "SFO", to: "HND", carrier: carrier("xa") });
  assert.equal(own.status, "priced");
  if (own.status === "priced") assert.deepEqual(own.zones, { from: "home", to: "asia" });
  assert.equal(ask(dataset, { from: "LHR", to: "HND", carrier: carrier("xa") }).status, "unknown");
});

test("a chart without zones quotes zones as null from and to for a single flight", () => {
  const tables = [
    { carriers: "partners", trip: "one-way", season: null, rows: [{ from: null, to: null, symmetric: true, distance: { min: 0, max: null }, prices: { economy: 10000, premium: null, business: 20000, first: "none" } }] },
  ];
  const quote = ask(datasetWith((world) => setChart(world, awardChartState({ zones: null, tables }))));
  assert.equal(quote.status === "priced" && JSON.stringify(quote.zones), JSON.stringify({ from: null, to: null }));
});
