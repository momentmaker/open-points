import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { awardPrice, type AwardQuote, type AwardRequest } from "./awards.js";
import { carrier, datasetWith, setChart, XA } from "./award-fixtures.js";
import { loadDataset } from "./dataset.js";
import { awardChartState, tieredChartState } from "./test-fixtures.js";

const asOf = "2026-12-07";
const partnerTrip: AwardRequest = { program: XA, from: "SFO", to: "HND", cabin: "business", carrier: carrier("xb") };
const withConnection: AwardRequest = { ...partnerTrip, via: ["ICN"] };

function flaggedChart(tableIndex: number) {
  const state = awardChartState();
  (state.tables as any)[tableIndex].connections_change_price = true;
  return state;
}

const quoteFor = (state: Record<string, unknown>, request: AwardRequest): AwardQuote => awardPrice(datasetWith((w) => setChart(w, state)), request, { asOf });

test("a trip with a connection is unknown when its table says connections change the price", () => {
  const quote = quoteFor(flaggedChart(0), withConnection);
  assert.equal(quote.status === "unknown" && quote.reason, "no-row", JSON.stringify(quote));
  assert.match(quote.status === "unknown" ? quote.detail : "", /^this chart's partner table prices a trip with connections differently; price it without connections or check the program/);
});

test("the same trip without a connection is still priced from the flagged table", () => {
  assert.equal(quoteFor(flaggedChart(0), partnerTrip).status, "priced");
});

test("a trip with a connection on a table without the flag is priced as before", () => {
  assert.equal(quoteFor(awardChartState(), withConnection).status, "priced");
});

test("a flagged table the trip does not use leaves the trip priced", () => {
  assert.equal(quoteFor(flaggedChart(1), withConnection).status, "priced");
});

const shipped = loadDataset(join(import.meta.dirname, "../data")).dataset;
const shippedQuote = (request: Omit<AwardRequest, "cabin"> & { cabin?: AwardRequest["cabin"] }): AwardQuote =>
  awardPrice(shipped, { cabin: "economy", ...request }, { asOf: "2026-12-08" });

const EASTERN_MILES = "global/programs/china-eastern-eastern-miles";
const VELOCITY = "global/programs/velocity-frequent-flyer";

test("China Eastern's own flights with a connection are unknown, since its own awards must be nonstop", () => {
  const quote = shippedQuote({ program: EASTERN_MILES, carrier: "global/carriers/mu", from: "PVG", via: ["PEK"], to: "URC" });
  assert.equal(quote.status === "unknown" && quote.reason, "no-row", JSON.stringify(quote));
});

test("a nonstop China Eastern own flight is still priced", () => {
  assert.equal(shippedQuote({ program: EASTERN_MILES, carrier: "global/carriers/mu", from: "PVG", to: "URC" }).status, "priced");
});

test("Velocity long-haul with a domestic connection is unknown, since the connection counts as a break", () => {
  const quote = shippedQuote({ program: VELOCITY, carrier: "global/carriers/va", from: "SYD", via: ["PER", "DOH"], to: "LHR", cabin: "business" });
  assert.equal(quote.status === "unknown" && quote.reason, "no-row", JSON.stringify(quote));
});

test("a Velocity domestic flight is still priced from the Australia table", () => {
  const quote = shippedQuote({ program: VELOCITY, carrier: "global/carriers/va", from: "SYD", to: "MEL", cabin: "business" });
  assert.equal(quote.status === "priced" && quote.points, 15500, JSON.stringify(quote));
});

test("an empty via list counts as no connections", () => {
  assert.equal(quoteFor(flaggedChart(0), { ...partnerTrip, via: [] }).status, "priced");
});

test("a flagged price tier makes a connecting quote unknown, naming the tier", () => {
  const state = tieredChartState();
  (state.tables as any)[1].connections_change_price = true;
  const quote = quoteFor(state, withConnection);
  assert.equal(quote.status === "unknown" && quote.reason, "no-row", JSON.stringify(quote));
  assert.match(quote.status === "unknown" ? quote.detail : "", /^this chart's partner Promotion Award Ticket tier table prices a trip with connections differently/);
});

test("a Velocity domestic connection inside Australia is still priced from the Australia table", () => {
  const quote = shippedQuote({ program: VELOCITY, carrier: "global/carriers/va", from: "SYD", via: ["MEL"], to: "PER", cabin: "business" });
  assert.equal(quote.status, "priced", JSON.stringify(quote));
});
