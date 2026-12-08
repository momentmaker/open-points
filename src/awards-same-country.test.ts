import { test } from "node:test";
import assert from "node:assert/strict";
import { awardPrice, SAME_COUNTRY, type AwardQuote, type AwardRequest } from "./awards.js";
import { carrier, datasetWith, setChart, XA } from "./award-fixtures.js";
import { airport, airportsFile, awardChartState, TEST_AIRPORTS } from "./test-fixtures.js";

const asOf = "2026-12-07";
const AIRPORTS = [
  ...TEST_AIRPORTS,
  airport("CTU", "CN", "CN-SC", 30.5785, 103.9471),
  airport("LAX", "US", "US-CA", 33.9416, -118.4085),
  airport("MEX", "MX", "MX-CMX", 19.4363, -99.0721),
  airport("ORD", "US", "US-IL", 41.9786, -87.9048),
  airport("PEK", "CN", "CN-BJ", 40.0799, 116.6031),
  airport("PVG", "CN", "CN-SH", 31.1443, 121.8083),
  airport("SJU", "PR", "PR-SJ", 18.4394, -66.0018),
  airport("YVR", "CA", "CA-BC", 49.1947, -123.1792),
  airport("YYZ", "CA", "CA-ON", 43.6777, -79.6248),
].sort((a, b) => a.iata.localeCompare(b.iata));

const prices = (economy: number) => ({ economy, premium: null, business: economy * 2, first: "none" });
const row = (from: string, to: string, economy: number, distance: { min: number; max: number | null } | null = null) => ({ from, to, symmetric: true, distance, prices: prices(economy) });
const anyDistance = (economy: number) => ({ from: null, to: null, symmetric: true, distance: { min: 0, max: null }, prices: prices(economy) });
const listed = (countries: string[]) => ({ countries, regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] });

const general = { carriers: "partners", trip: "one-way", season: null, rows: [row("north-america", "north-america", 12500), row("north-america", "asia", 40000), row("asia", "asia", 15000)] };

function chart(tables: unknown[], overrides: Record<string, unknown> = {}) {
  return awardChartState({ zones: { "north-america": listed(["CA", "MX", "PR", "US"]), asia: listed(["CN", "JP", "KR"]) }, tables: [general, ...tables], ...overrides });
}

// Turkish-style: Star Alliance partner flights inside one country have one price, whichever country.
const partnerDomestic = { carriers: "partners", trip: "one-way", season: null, within: SAME_COUNTRY, rows: [anyDistance(7500)] };

// China Eastern-style: within one country, mainland China (group I) is priced by distance and every
// other country (group II, a catch-all) at one price.
const withinOneCountry = {
  carriers: "partners",
  trip: "one-way",
  season: null,
  within: SAME_COUNTRY,
  zones: { "group-1": listed(["CN"]), "group-2": { rest: true, except: [] } },
  rows: [row("group-1", "group-1", 10000, { min: 0, max: 746 }), row("group-1", "group-1", 16000, { min: 746, max: null }), row("group-2", "group-2", 20000)],
};

const quoteFor = (state: Record<string, unknown>, from: string, to: string, via: string[] = []): AwardQuote => {
  const dataset = datasetWith((w) => {
    w["global/geo/airports"] = airportsFile(AIRPORTS);
    setChart(w, state);
  });
  const request: AwardRequest = { program: XA, from, to, via, cabin: "economy", carrier: carrier("xb") };
  return awardPrice(dataset, request, { asOf });
};

const pointsOf = (quote: AwardQuote) => {
  assert.equal(quote.status, "priced", JSON.stringify(quote));
  return quote.status === "priced" ? quote.points : null;
};

test("a same-country table prices a trip inside the US", () => {
  assert.equal(pointsOf(quoteFor(chart([partnerDomestic]), "ORD", "LAX")), 7500);
});

test("a same-country table prices a trip inside any one country, Hawaii included in the US", () => {
  assert.equal(pointsOf(quoteFor(chart([partnerDomestic]), "YYZ", "YVR")), 7500);
  assert.equal(pointsOf(quoteFor(chart([partnerDomestic]), "JFK", "HNL")), 7500);
});

test("a same-country table never prices a trip between two countries; the general table does", () => {
  assert.equal(pointsOf(quoteFor(chart([partnerDomestic]), "ORD", "YYZ")), 12500);
});

test("Puerto Rico has its own country code, so JFK to SJU takes the general table", () => {
  assert.equal(pointsOf(quoteFor(chart([partnerDomestic]), "JFK", "SJU")), 12500);
});

test("a trip inside the US with a connection in Mexico is not same-country", () => {
  assert.equal(pointsOf(quoteFor(chart([partnerDomestic]), "ORD", "LAX", ["MEX"])), 12500);
});

test("a same-country table with its own zones prices group II to group II only inside one country", () => {
  const state = chart([withinOneCountry]);
  assert.equal(pointsOf(quoteFor(state, "ORD", "LAX")), 20000);
  assert.equal(pointsOf(quoteFor(state, "YYZ", "YVR")), 20000);
  assert.equal(pointsOf(quoteFor(state, "ORD", "YYZ")), 12500);
});

test("a same-country table with its own zones keeps mainland China's distance bands", () => {
  const state = chart([withinOneCountry]);
  assert.equal(pointsOf(quoteFor(state, "PVG", "PEK")), 10000);
  assert.equal(pointsOf(quoteFor(state, "PVG", "CTU")), 16000);
  assert.equal(pointsOf(quoteFor(state, "PVG", "ORD")), 40000);
});

test("a per-flight trip with one domestic leg and one international leg is unknown", () => {
  const quote = quoteFor(chart([partnerDomestic], { distance_basis: "segment" }), "ORD", "YYZ", ["LAX"]);
  assert.equal(quote.status, "unknown");
  assert.match(quote.status === "unknown" ? quote.detail : "", /^part of this trip is inside one country, whose table this chart prices per flight; price it leg by leg/);
});

test("a per-flight trip with no leg inside one country takes the general table", () => {
  assert.equal(pointsOf(quoteFor(chart([partnerDomestic], { distance_basis: "segment" }), "ORD", "LAX", ["MEX"])), 25000);
});

test("a per-flight trip inside one country takes the same-country table on every leg", () => {
  assert.equal(pointsOf(quoteFor(chart([partnerDomestic], { distance_basis: "segment" }), "ORD", "LAX", ["JFK"])), 15000);
});
