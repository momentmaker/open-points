import { test } from "node:test";
import assert from "node:assert/strict";
import { awardChartState, hotelChartState, tieredChartState } from "../../src/test-fixtures.js";
import { awardMarkdown, hotelMarkdown } from "./report.js";

const pages = [{ url: "https://air.example/chart", kind: "official-page" as const, render: false }];
const none = { notices: [], unfound: [], removed: [], dropped: [], disagreements: [] };

test("the award report shows each table as a markdown table with zones and bands", () => {
  const md = awardMarkdown("XA Miles", pages, awardChartState() as never, none);
  assert.match(md, /## XA Miles award chart/);
  assert.match(md, /### Partners, one-way/);
  assert.match(md, /\| home \| asia \| 0–6,000 \| 35,000 \| — \| 75,000 \| none \|/);
  assert.match(md, /\| home \| asia \| 6,000\+ \|/);
  assert.match(md, /- \*\*home\*\*: US; not US-HI/);
  assert.match(md, /https:\/\/air\.example\/chart/);
});

test("the award report shows the unit next to the pricing", () => {
  assert.match(awardMarkdown("XA Miles", pages, awardChartState() as never, none), /Pricing: \*\*chart\*\*\. Unit: points\./);
  assert.match(awardMarkdown("XA Miles", pages, awardChartState({ unit: { kind: "named", name: "Airpoints Dollars" } }) as never, none), /Unit: Airpoints Dollars\./);
  assert.match(awardMarkdown("XA Miles", pages, awardChartState({ unit: { kind: "currency", currency: "NZD" } }) as never, none), /Unit: NZD\./);
});

test("the award report names carriers priced dynamically under the pricing line, only when there are some", () => {
  const listed = awardMarkdown("XA Miles", pages, awardChartState({ dynamic_carriers: ["global/carriers/xb", "global/carriers/xa"] }) as never, none);
  assert.match(listed, /Surcharges: low\.\n\nPriced dynamically: global\/carriers\/xb, global\/carriers\/xa\n/);
  assert.doesNotMatch(awardMarkdown("XA Miles", pages, awardChartState() as never, none), /Priced dynamically/);
});

test("the report lists every finding a reviewer must check", () => {
  const md = awardMarkdown("XA Miles", pages, awardChartState() as never, {
    notices: [],
    unfound: [{ where: "tables[0] home → asia", cabin: "business", price: 75000, page: 0 }, { where: "tables[0] home → asia", cabin: "economy", price: 35000, page: 0, reason: "range-end" }],
    removed: [{ zone: "asia", country: "CN" }],
    dropped: ["surcharge for unknown carrier ZZ"],
    disagreements: [{ from: "home", to: "asia", cabin: "business", official: 75000, official_page: 0, other: 70000, other_page: 1 }],
  });
  assert.match(md, /75,000 \(business, tables\[0\] home → asia\) is not on page 0; left unknown/);
  assert.match(md, /35,000 \(economy, tables\[0\] home → asia\) is printed on page 0 only as one end of a range; left unknown/);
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

test("a table with its own distance basis says so in its heading", () => {
  const state = awardChartState() as any;
  state.tables[0].distance_basis = "segment";
  assert.match(awardMarkdown("XA Miles", pages, state, none), /### Partners, one-way, per segment/);
  assert.match(awardMarkdown("XA Miles", pages, awardChartState() as never, none), /### Partners, one-way\n/);
});

test("a table with its own zones lists them under its heading", () => {
  const state = awardChartState() as any;
  state.tables[1].zones = { europe: { countries: ["GB"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: ["LCY"] } };
  const md = awardMarkdown("XA Miles", pages, state, none);
  assert.match(md, /### Own flights, one-way\n\nZones for this table:\n\n- \*\*europe\*\*: GB; not LCY\n\n\| From \|/);
  assert.match(md, /### Partners, one-way\n\n\| From \|/);
});

test("a table limited to an area names it in its heading", () => {
  const state = awardChartState() as any;
  state.tables[0].within = { countries: ["CA", "US"], regions: ["MX-BCS"], airports: [] };
  state.tables[1].within = "home";
  const md = awardMarkdown("XA Miles", pages, state, none);
  assert.match(md, /### Partners, one-way, within CA, US, MX-BCS\n/);
  assert.match(md, /### Own flights, one-way, within zone home\n/);
});

test("the award report heading names a table's tier", () => {
  const md = awardMarkdown("XA Miles", pages, tieredChartState() as never, none);
  assert.match(md, /### Partners, one-way, Promotion Award Ticket \(tier 1\)\n/);
  assert.match(md, /### Partners, one-way, Award Ticket \(tier 2\)\n/);
});

test("the award report lists a catch-all zone as everywhere else, with its exceptions", () => {
  const zones = { ...awardChartState().zones, elsewhere: { rest: true, except: ["CU", "KP"] }, others: { rest: true, except: [] } };
  const md = awardMarkdown("XA Miles", pages, awardChartState({ zones }) as never, none);
  assert.match(md, /- \*\*elsewhere\*\*: everywhere else, except CU, KP\n/);
  assert.match(md, /- \*\*others\*\*: everywhere else\n/);
});
