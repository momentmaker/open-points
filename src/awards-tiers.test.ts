import { test } from "node:test";
import assert from "node:assert/strict";
import { awardOptions, awardPrice, type AwardQuote, type AwardRequest } from "./awards.js";
import { carrier, datasetWith, setChart, XA } from "./award-fixtures.js";
import { airlineProgramState, awardChartState, tieredChartState, timeline } from "./test-fixtures.js";

const base: AwardRequest = { program: XA, from: "SFO", to: "HND", cabin: "business", carrier: carrier("xb") };
const asOf = "2026-12-07";
const quoteFor = (state: Record<string, unknown>, request: Partial<AwardRequest> = {}) =>
  awardPrice(datasetWith((w) => setChart(w, state)), { ...base, ...request }, { asOf });
const priced = (quote: AwardQuote) => {
  assert.equal(quote.status, "priced", JSON.stringify(quote));
  return quote as Extract<AwardQuote, { status: "priced" }>;
};

function withPeakPromotion() {
  const state = tieredChartState({ seasons: { peak: [{ start: "2027-03-14", end: "2027-04-06" }] } });
  const peak = structuredClone((state.tables as any)[1]);
  peak.season = "peak";
  peak.rows[0].prices.business = 6000;
  (state.tables as any).push(peak);
  return state;
}

test("a two-tier quote ranges from the cheapest tier to the dearest and lists the tiers in rank order", () => {
  const quote = priced(quoteFor(tieredChartState()));
  assert.deepEqual(quote.points, { min: 4500, max: 8500 });
  assert.deepEqual(quote.tiers, [
    { name: "Promotion Award Ticket", rank: 1, points: 4500 },
    { name: "Award Ticket", rank: 2, points: 8500 },
  ]);
});

test("a chart without tiers quotes tiers as null", () => {
  const quote = priced(awardPrice(datasetWith(), base, { asOf }));
  assert.equal(quote.points, 75000);
  assert.equal(quote.tiers, null);
});

test("one tier with an unknown price makes the whole quote unknown, naming the tier", () => {
  const state = tieredChartState();
  (state.tables as any)[0].rows[0].prices.business = null;
  const quote = quoteFor(state);
  assert.equal(quote.status === "unknown" && quote.reason, "no-price");
  assert.match(quote.status === "unknown" ? quote.detail : "", /Award Ticket tier/);
});

test('a tier that does not offer the cabin ("none") is left out of the range and the list', () => {
  const state = tieredChartState();
  (state.tables as any)[1].rows[0].prices.business = "none";
  const quote = priced(quoteFor(state));
  assert.equal(quote.points, 8500);
  assert.deepEqual(quote.tiers, [{ name: "Award Ticket", rank: 2, points: 8500 }]);
});

test("a cabin no tier offers is not-bookable", () => {
  const quote = quoteFor(tieredChartState(), { cabin: "first" });
  assert.deepEqual(quote, { status: "not-bookable", program: XA, reason: "cabin" });
});

test("without a date, a tier with a season table ranges over its seasons while the other tier keeps its one price", () => {
  const quote = priced(quoteFor(withPeakPromotion()));
  assert.deepEqual(quote.points, { min: 4500, max: 8500 });
  assert.deepEqual(quote.tiers, [
    { name: "Promotion Award Ticket", rank: 1, points: { min: 4500, max: 6000 } },
    { name: "Award Ticket", rank: 2, points: 8500 },
  ]);
});

test("with a date, each tier picks its own season table, so a tier without one keeps its regular table", () => {
  const peak = priced(quoteFor(withPeakPromotion(), { date: "2027-03-20" }));
  assert.deepEqual(peak.tiers?.map((t) => t.points), [6000, 8500]);
  const regular = priced(quoteFor(withPeakPromotion(), { date: "2027-05-01" }));
  assert.deepEqual(regular.tiers?.map((t) => t.points), [4500, 8500]);
});

test("a tier with no table for the travel date makes the quote unknown", () => {
  const state = withPeakPromotion();
  (state.tables as any).splice(1, 1);
  const quote = quoteFor(state, { date: "2027-05-01" });
  assert.equal(quote.status === "unknown" && quote.reason, "no-row");
  assert.match(quote.status === "unknown" ? quote.detail : "", /Promotion Award Ticket tier has no table for 2027-05-01/);
});

test("round-trip tier tables are halved per tier when one-ways are half a round trip", () => {
  const state = tieredChartState({ one_way: "half-round-trip" });
  for (const table of state.tables as any[]) table.trip = "round-trip";
  const quote = priced(quoteFor(state));
  assert.deepEqual(quote.points, { min: 2250, max: 4250 });
  assert.deepEqual(quote.tiers?.map((t) => t.points), [2250, 4250]);
  assert.equal(quote.halved, true);
});

test("a tiered and an untiered table both applying make the quote unknown", () => {
  const state = tieredChartState();
  (state.tables as any).push({ ...structuredClone(awardChartState().tables as any[])[0], carriers: "all" });
  const quote = quoteFor(state);
  assert.equal(quote.status === "unknown" && quote.reason, "no-row");
  assert.match(quote.status === "unknown" ? quote.detail : "", /tiered and untiered tables both apply/);
});

function withRival(business: number, chart: Record<string, unknown>) {
  return datasetWith((w) => {
    setChart(w, chart);
    w["global/programs/xb-plus"] = timeline("program", "global/programs/xb-plus", airlineProgramState("global/carriers/xa"));
    const rival = awardChartState({ program: "global/programs/xb-plus" });
    (rival.tables as any)[0].rows[0].prices.business = business;
    w["global/award-charts/xb-plus"] = timeline("award-chart", "global/award-charts/xb-plus", rival);
  });
}

test("awardOptions ranks a tiered quote by its cheapest tier", () => {
  const { program: _drop, ...request } = base;
  const quotes = awardOptions(withRival(6000, tieredChartState()), request, { asOf });
  assert.deepEqual(quotes.map((q) => q.program), [XA, "global/programs/xb-plus"]);
});

test("awardOptions ranks a tiered quote whose cheapest tier lacks the cabin by its cheapest offered tier", () => {
  const state = tieredChartState();
  (state.tables as any)[1].rows[0].prices.business = "none";
  const { program: _drop, ...request } = base;
  const quotes = awardOptions(withRival(6000, state), request, { asOf });
  assert.deepEqual(quotes.map((q) => q.program), ["global/programs/xb-plus", XA]);
});

test("a dearer tier priced only per round trip makes the quote unknown, not a partial range", () => {
  const state = tieredChartState();
  (state.tables as any)[0].trip = "round-trip";
  const quote = quoteFor(state);
  assert.equal(quote.status === "unknown" && quote.reason, "no-row");
  assert.match(quote.status === "unknown" ? quote.detail : "", /the Award Ticket tier is priced only per round trip; check the chart/);
});

test("a cheaper tier priced only per round trip makes the quote unknown, not a wrong lowest price", () => {
  const state = tieredChartState({ one_way: null });
  (state.tables as any)[1].trip = "round-trip";
  const quote = quoteFor(state);
  assert.equal(quote.status === "unknown" && quote.reason, "no-row");
  assert.match(quote.status === "unknown" ? quote.detail : "", /the Promotion Award Ticket tier is priced only per round trip; check the chart/);
});
