import { test } from "node:test";
import assert from "node:assert/strict";
import { awardPrice, type AwardQuote, type AwardRequest } from "./awards.js";
import { carrier, datasetWith, setChart, XA } from "./award-fixtures.js";
import { airport, airportsFile, awardChartState, TEST_AIRPORTS } from "./test-fixtures.js";

const asOf = "2026-12-07";
const AIRPORTS = [...TEST_AIRPORTS, airport("HKG", "HK", "HK-NT", 22.3118, 113.9149), airport("SIN", "SG", "SG-04", 1.3502, 103.994)].sort((a, b) => a.iata.localeCompare(b.iata));
const prices = (economy: number) => ({ economy, premium: null, business: economy * 2, first: "none" });
const row = (from: string, to: string, economy: number) => ({ from, to, symmetric: true, distance: null, prices: prices(economy) });

// Cathay-style: "Type 2" routes involve the listed countries; "Type 1" is any route not involving them.
function cathayStyle(except: string[] = [], extraTables: unknown[] = []) {
  return awardChartState({
    zones: {
      "type-1": { rest: true, except },
      "type-2": { countries: ["BD", "ID", "IN", "JP", "LK", "NP"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] },
    },
    tables: [{ carriers: "partners", trip: "one-way", season: null, rows: [row("type-1", "type-1", 10000), row("type-1", "type-2", 20000), row("type-2", "type-2", 30000)] }, ...extraTables],
  });
}

const quoteFor = (state: Record<string, unknown>, from: string, to: string, via?: string[]): AwardQuote => {
  const dataset = datasetWith((w) => {
    w["global/geo/airports"] = airportsFile(AIRPORTS);
    setChart(w, state);
  });
  const request: AwardRequest = { program: XA, from, to, ...(via ? { via } : {}), cabin: "economy", carrier: carrier("xb") };
  return awardPrice(dataset, request, { asOf });
};

const priced = (quote: AwardQuote) => {
  assert.equal(quote.status, "priced", JSON.stringify(quote));
  return quote as Extract<AwardQuote, { status: "priced" }>;
};

test("a catch-all zone prices NRT to HKG as a Type 2 route and HKG to SIN as a Type 1 route", () => {
  const typeTwo = priced(quoteFor(cathayStyle(), "NRT", "HKG"));
  assert.equal(typeTwo.points, 20000);
  assert.deepEqual(typeTwo.zones, { from: "type-2", to: "type-1" });
  const typeOne = priced(quoteFor(cathayStyle(), "HKG", "SIN"));
  assert.equal(typeOne.points, 10000);
  assert.deepEqual(typeOne.zones, { from: "type-1", to: "type-1" });
});

test("an airport in a country the catch-all excepts is in no zone, so the trip is unknown", () => {
  const quote = quoteFor(cathayStyle(["SG"]), "HKG", "SIN");
  assert.deepEqual(quote, { status: "unknown", program: XA, reason: "no-zone", detail: "SIN is in no zone of this chart" });
});

test("a table limited to the catch-all zone holds only for trips no named zone touches", () => {
  const limited = { carriers: "partners", trip: "one-way", season: null, within: "type-1", rows: [row("type-1", "type-1", 7500)] };
  assert.equal(priced(quoteFor(cathayStyle([], [limited]), "HKG", "SIN")).points, 7500);
  assert.equal(priced(quoteFor(cathayStyle([], [limited]), "NRT", "HKG")).points, 20000);
});

// The general table prices by distance alone, so it would price any trip the limited table lets go.
function limitedToCatchAll(except: string[], distanceBasis: "trip" | "segment" = "trip") {
  return awardChartState({
    distance_basis: distanceBasis,
    zones: cathayStyle(except).zones,
    tables: [
      { carriers: "partners", trip: "one-way", season: null, rows: [{ from: null, to: null, symmetric: true, distance: { min: 0, max: null }, prices: prices(25000) }] },
      { carriers: "partners", trip: "one-way", season: null, within: "type-1", rows: [row("type-1", "type-1", 7500)] },
    ],
  });
}

test("a trip to a country the limiting catch-all excepts is unknown, never priced from the general table", () => {
  assert.equal(priced(quoteFor(limitedToCatchAll([]), "HKG", "SIN")).points, 7500);
  assert.deepEqual(quoteFor(limitedToCatchAll(["SG"]), "HKG", "SIN"), { status: "unknown", program: XA, reason: "no-row", detail: 'SIN is in a country the catch-all zone "type-1" excepts, so whether its table applies is unknown in global/award-charts/xa-miles' });
});

test("a trip with an airport outside the limiting catch-all still takes the general table when another airport is excepted", () => {
  assert.equal(priced(quoteFor(limitedToCatchAll(["SG"]), "NRT", "SIN")).points, 25000);
});

test("a per-flight trip with one leg maybe inside the limiting catch-all is unknown", () => {
  const quote = quoteFor(limitedToCatchAll(["SG"], "segment"), "HKG", "NRT");
  assert.equal(priced(quote).points, 25000);
  const viaSingapore = quoteFor(limitedToCatchAll(["SG"], "segment"), "HKG", "NRT", ["SIN"]);
  assert.match(viaSingapore.status === "unknown" ? viaSingapore.detail : JSON.stringify(viaSingapore), /^SIN is in a country the catch-all zone "type-1" excepts/);
});
