import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { AwardQuote } from "../../../src/awards.js";
import { AWARD, carrier, datasetWith, setChart, XA } from "../../../src/award-fixtures.js";
import { loadDataset } from "../../../src/dataset.js";
import { awardChartState, carrierState, source, tieredChartState, timeline } from "../../../src/test-fixtures.js";
import { REPO_ROOT } from "../lib/data.js";
import { reachIndex } from "./points-index.js";
import {
  airportCodes,
  awardResults,
  carrierCodes,
  carrierOptions,
  CHART_PRICE_LABEL,
  parseAwardForm,
  quoteRow,
  resolveAward,
  type AwardForm,
  type QuoteRow,
  type ReachIndex,
  awardSummary,
} from "./award-tool.js";

const TODAY = "2026-12-10";
const AIRPORTS = new Set(["JFK", "HND", "NRT", "SFO"]);
const CARRIERS = new Map([["JL", "global/carriers/jl"], ["NH", "global/carriers/nh"]]);
const NO_REACH: ReachIndex = {};
const XC = "global/programs/xc-miles";

const formOf = (overrides: Partial<AwardForm> = {}): AwardForm => ({ from: "JFK", to: "HND", via: [], cabin: "business", carriers: [carrier("xa")], date: null, ...overrides });
const errorsOf = (params: Record<string, string>) => {
  const parsed = parseAwardForm(params, AIRPORTS, CARRIERS);
  return "errors" in parsed ? parsed.errors : [];
};
const VALID = { from: "JFK", to: "HND", cabin: "business", carrier: "JL" };

const onlyRow = (dataset: ReturnType<typeof datasetWith>, form: AwardForm = formOf(), reach: ReachIndex = NO_REACH): QuoteRow => {
  const [group] = awardResults(dataset, form, TODAY, reach);
  assert.equal(group?.rows.length, 1, JSON.stringify(group));
  return group!.rows[0]!;
};

const unknownQuote = (reason: "no-chart" | "no-zone" | "no-row" | "no-price", detail: string): AwardQuote => ({ status: "unknown", program: XA, reason, detail });

test("parseAwardForm reads a whole trip", () => {
  assert.deepEqual(parseAwardForm({ ...VALID, via: "NRT", date: "2027-03-15" }, AIRPORTS, CARRIERS), {
    form: { from: "JFK", to: "HND", via: ["NRT"], cabin: "business", carriers: ["global/carriers/jl"], date: "2027-03-15" },
  });
});

test("parseAwardForm accepts lowercase codes and cabins", () => {
  assert.deepEqual(parseAwardForm({ from: "jfk", to: " hnd ", cabin: "BUSINESS", carrier: "nh,jl", via: "nrt" }, AIRPORTS, CARRIERS), {
    form: { from: "JFK", to: "HND", via: ["NRT"], cabin: "business", carriers: ["global/carriers/nh", "global/carriers/jl"], date: null },
  });
});

test("parseAwardForm keeps the airlines in the order given, once each", () => {
  const parsed = parseAwardForm({ ...VALID, carrier: "NH,jl,JL" }, AIRPORTS, CARRIERS);
  assert.deepEqual("form" in parsed && parsed.form.carriers, ["global/carriers/nh", "global/carriers/jl"]);
});

test("an airport code not in the dataset names the field and the code", () => {
  assert.deepEqual(errorsOf({ ...VALID, from: "XYZ" }), ["From: We don't have an airport with code XYZ."]);
  assert.deepEqual(errorsOf({ ...VALID, to: "qqq" }), ["To: We don't have an airport with code qqq."]);
  assert.deepEqual(errorsOf({ ...VALID, via: "NRT,ZZZ" }), ["Connections: We don't have an airport with code ZZZ."]);
});

test("missing airports ask for them", () => {
  assert.deepEqual(errorsOf({ ...VALID, from: "" }), ["Enter the airport you fly from."]);
  assert.deepEqual(errorsOf({ ...VALID, to: " " }), ["Enter the airport you fly to."]);
});

test("from and to the same airport is an error", () => {
  assert.deepEqual(errorsOf({ ...VALID, to: "jfk" }), ["From and to are the same airport."]);
});

test("a connection at the from or to airport is an error", () => {
  assert.deepEqual(errorsOf({ ...VALID, via: "HND" }), ["Connections: HND is already the from or to airport."]);
});

test("no airline asks for the one that operates the flight", () => {
  assert.deepEqual(errorsOf({ ...VALID, carrier: "" }), ["Pick the airline that operates the flight."]);
  assert.deepEqual(errorsOf({ from: "JFK", to: "HND", cabin: "business" }), ["Pick the airline that operates the flight."]);
});

test("an unknown airline code names the code", () => {
  assert.deepEqual(errorsOf({ ...VALID, carrier: "JL,ZZ" }), ["Airline: We don't track an airline with code ZZ."]);
});

test("a malformed date names the value", () => {
  assert.deepEqual(errorsOf({ ...VALID, date: "12/01/2027" }), ['Date must be YYYY-MM-DD (you gave "12/01/2027").']);
  assert.deepEqual(errorsOf({ ...VALID, date: "2027-02-30" }), ["Date: 2027-02-30 isn't a real date."]);
});

test("a missing or unknown cabin is an error naming the value", () => {
  assert.deepEqual(errorsOf({ ...VALID, cabin: "" }), ["Pick a cabin."]);
  assert.deepEqual(errorsOf({ ...VALID, cabin: "lie-flat" }), ['Cabin: We don\'t know a cabin called "lie-flat". Pick economy, premium, business or first.']);
});

test("every bad input is reported at once", () => {
  assert.equal(errorsOf({ from: "XYZ", to: "QQQ", cabin: "x", carrier: "ZZ", date: "soon" }).length, 5);
});

test("parseAwardForm never throws on junk", () => {
  for (const junk of ["", " ", ",", ",,,", "<b>", "JFK,HND", "日本", "%", "-".repeat(500)]) {
    for (const key of ["from", "to", "via", "cabin", "carrier", "date"]) {
      assert.doesNotThrow(() => parseAwardForm({ ...VALID, [key]: junk }, AIRPORTS, CARRIERS), `${key}=${junk}`);
    }
  }
});

test("resolveAward leaves a blank form quiet and reports unknown parameters", () => {
  assert.deepEqual(resolveAward({}, [], AIRPORTS, CARRIERS), { form: null, messages: [] });
  assert.deepEqual(resolveAward({}, ["utm_source", "x"], AIRPORTS, CARRIERS), { form: null, messages: ["Ignoring unknown parameters: utm_source, x."] });
});

test("resolveAward returns the form or its errors", () => {
  assert.equal(resolveAward(VALID, [], AIRPORTS, CARRIERS).form?.from, "JFK");
  assert.deepEqual(resolveAward({ ...VALID, from: "XYZ" }, [], AIRPORTS, CARRIERS), { form: null, messages: ["From: We don't have an airport with code XYZ."] });
});

test("airportCodes and carrierCodes come from the dataset", () => {
  const dataset = datasetWith();
  assert.ok(airportCodes(dataset).has("HND"));
  assert.equal(carrierCodes(dataset, TODAY).get("XA"), carrier("xa"));
  assert.deepEqual(carrierOptions(dataset, TODAY).map((c) => c.code), ["XA", "XB", "XC"]);
  assert.equal(carrierOptions(dataset, TODAY)[0]!.name, "Carrier XA");
});

test("a priced trip reads as points, one way, with its surcharges and when it was read", () => {
  const row = onlyRow(datasetWith());
  assert.equal(row.kind, "priced");
  assert.equal(row.price, "70,000 points");
  assert.deepEqual(row.detail, ["One way", "Zones: home → asia", "Carrier surcharges: low"]);
  assert.equal(row.verified, "Last read from the program's own pages on Nov 30, 2026");
  assert.deepEqual(row.program, { id: XA, name: "Test Air Miles", path: "/programs/xa-miles/" });
  assert.equal(row.chartPath, "/charts/xa-miles/");
  assert.deepEqual(row.sources, [{ label: "example.com · Official page, accessed Nov 30, 2026", url: "https://example.com/card" }]);
});

test("surcharges give the typical amount when recorded", () => {
  const row = onlyRow(datasetWith(), formOf({ carriers: [carrier("xb")] }));
  assert.equal(row.price, "87,500 points");
  assert.ok(row.detail.includes("Carrier surcharges: high, about $450"), row.detail.join(" | "));
});

test("unrecorded surcharges say so", () => {
  const row = onlyRow(datasetWith((w) => setChart(w, awardChartState({ surcharges: { default: null, by_carrier: {} } }))));
  assert.ok(row.detail.includes("Carrier surcharges: not recorded"));
  const none = onlyRow(datasetWith((w) => setChart(w, awardChartState({ surcharges: { default: "none", by_carrier: {} } }))));
  assert.ok(none.detail.includes("Carrier surcharges: none"));
});

test("a halved round-trip price says so", () => {
  const roundTrip = awardChartState();
  for (const t of roundTrip.tables as { trip: string }[]) t.trip = "round-trip";
  const halved = onlyRow(datasetWith((w) => setChart(w, { ...roundTrip, one_way: "half-round-trip" })));
  assert.equal(halved.price, "35,000 points");
  assert.equal(halved.detail[0], "One way (half the round-trip price)");
  const whole = onlyRow(datasetWith((w) => setChart(w, { ...roundTrip, one_way: "not-allowed" })));
  assert.equal(whole.price, "70,000 points round trip");
  assert.equal(whole.detail[0], "Round trip: this chart has no one-way price for this trip");
});

test("round-trip prices come after one-way prices, before dynamic and unknown rows", () => {
  const roundTrip: Record<string, any> = awardChartState({ one_way: "not-allowed" });
  for (const t of roundTrip.tables as { trip: string }[]) t.trip = "round-trip";
  const dataset = datasetWith((w) => {
    setChart(w, roundTrip);
    w["global/award-charts/xc-miles"] = timeline("award-chart", "global/award-charts/xc-miles", awardChartState({ program: XC, surcharges: { default: null, by_carrier: {} } }));
    w["global/programs/xd-miles"] = timeline("program", "global/programs/xd-miles", { ...(w[XC] as { initial: { state: Record<string, unknown> } }).initial.state, operator: "global/carriers/xd" });
    w["global/award-charts/xd-miles"] = timeline("award-chart", "global/award-charts/xd-miles", awardChartState({ program: "global/programs/xd-miles", pricing: "dynamic", tables: null, zones: null }));
    w["global/carriers/xd"] = timeline("carrier", "global/carriers/xd", carrierState("XD", { program: "global/programs/xd-miles" }));
    const alliance = w["global/alliances/test-alliance"] as { initial: { state: { members: Record<string, boolean> } } };
    alliance.initial.state.members = { xa: true, xb: true, xc: true, xd: true };
  });
  const [group] = awardResults(dataset, formOf({ carriers: [carrier("xb")] }), TODAY, NO_REACH);
  assert.deepEqual(group!.rows.map((r) => [r.program.id, r.price]), [
    [XC, "87,500 points"],
    [XA, "87,500 points round trip"],
    ["global/programs/xd-miles", "Priced dynamically"],
  ]);
});

test("a range with no tiers and no date asks for a travel date", () => {
  const state: Record<string, any> = awardChartState({ seasons: { peak: [{ start: "2027-06-01", end: "2027-08-31" }] } });
  const tables = state.tables as { season: string | null; rows: { prices: Record<string, unknown> }[] }[];
  const peak = JSON.parse(JSON.stringify(tables)).map((t: { season: string | null; rows: { prices: { business: number } }[] }) => ({ ...t, season: "peak", rows: t.rows.map((r) => ({ ...r, prices: { ...r.prices, business: r.prices.business + 10000 } })) }));
  state.tables = [...tables, ...peak];
  const dataset = datasetWith((w) => setChart(w, state));
  const undated = onlyRow(dataset, formOf({ carriers: [carrier("xb")] }));
  assert.equal(undated.price, "87,500–97,500 points");
  assert.equal(undated.detail[1], "Depends on the season; add a travel date to narrow it");
  const dated = onlyRow(dataset, formOf({ carriers: [carrier("xb")], date: "2027-07-01" }));
  assert.ok(!dated.detail.some((d) => d.startsWith("Depends on the season")));
});

test("tiers make a range and are listed by name, in rank order", () => {
  const row = onlyRow(datasetWith((w) => setChart(w, tieredChartState())), formOf({ carriers: [carrier("xb")] }));
  assert.equal(row.price, "4,500–8,500 points");
  assert.ok(row.detail.includes("Promotion Award Ticket: 4,500 points"));
  assert.ok(row.detail.includes("Award Ticket: 8,500 points"));
  assert.ok(row.detail.indexOf("Promotion Award Ticket: 4,500 points") < row.detail.indexOf("Award Ticket: 8,500 points"));
});

test("a single season is named", () => {
  const state: Record<string, any> = awardChartState({ seasons: { "high-peak": [{ start: "2027-01-01", end: "2027-12-31" }] } });
  const tables = state.tables as { season: string | null }[];
  state.tables = [...tables, ...tables.map((t) => ({ ...t, season: "high-peak" }))];
  const row = onlyRow(datasetWith((w) => setChart(w, state)), formOf({ date: "2027-03-15" }));
  assert.ok(row.detail.includes("High peak season"), row.detail.join(" | "));
});

test("non-point units say their unit", () => {
  const named = onlyRow(datasetWith((w) => setChart(w, awardChartState({ unit: { kind: "named", name: "Airpoints Dollars" } }))));
  assert.equal(named.price, "70,000 Airpoints Dollars");
  const cash = onlyRow(datasetWith((w) => setChart(w, awardChartState({ unit: { kind: "currency", currency: "USD" } }))));
  assert.equal(cash.price, "70,000 USD");
});

test("a dynamic program says so, with its floor and cap when known", () => {
  const plain = onlyRow(datasetWith((w) => setChart(w, awardChartState({ pricing: "dynamic", tables: null, zones: null }))));
  assert.equal(plain.kind, "dynamic");
  assert.equal(plain.price, "Priced dynamically");
  const prices = (business: number | null) => ({ economy: null, premium: null, business, first: null });
  const floor = onlyRow(datasetWith((w) => setChart(w, awardChartState({ pricing: "dynamic", tables: null, zones: null, dynamic: { floor: prices(30000), cap: null } }))));
  assert.equal(floor.price, "Priced dynamically, from 30,000 points");
  const cap = onlyRow(datasetWith((w) => setChart(w, awardChartState({ pricing: "dynamic", tables: null, zones: null, dynamic: { floor: null, cap: prices(120000) } }))));
  assert.equal(cap.price, "Priced dynamically, up to 120,000 points");
  const both = onlyRow(datasetWith((w) => setChart(w, awardChartState({ pricing: "dynamic", tables: null, zones: null, dynamic: { floor: prices(30000), cap: prices(120000) } }))));
  assert.equal(both.price, "Priced dynamically, from 30,000 points, up to 120,000 points");
  assert.equal(both.verified, "Last read from the program's own pages on Nov 30, 2026");
});

test("an airline priced dynamically on an otherwise fixed chart is dynamic", () => {
  const row = onlyRow(datasetWith((w) => setChart(w, awardChartState({ dynamic_carriers: [carrier("xb")] }))), formOf({ carriers: [carrier("xb")] }));
  assert.equal(row.price, "Priced dynamically");
});

test("no-chart is worded", () => {
  const row = onlyRow(datasetWith(), formOf({ carriers: [carrier("xc")] }));
  assert.equal(row.kind, "unknown");
  assert.equal(row.price, "Unknown");
  assert.deepEqual(row.detail, ["No published chart we've recorded"]);
  assert.equal(row.chartPath, null);
});

test("a recorded chart that doesn't say how it prices keeps its link and says so", () => {
  const row = onlyRow(datasetWith((w) => setChart(w, awardChartState({ pricing: "unknown", tables: null, zones: null }))));
  assert.deepEqual(row.detail, ["The chart we've recorded doesn't say how it prices"]);
  assert.equal(row.chartPath, "/charts/xa-miles/");
});

test("no-zone names the airport", () => {
  const row = onlyRow(datasetWith(), formOf({ to: "LHR" }));
  assert.deepEqual(row.detail, ["Zone not recorded for LHR"]);
  assert.equal(row.chartPath, "/charts/xa-miles/");
});

test("no-price is worded", () => {
  const row = onlyRow(datasetWith(), formOf({ carriers: [carrier("xb")], cabin: "premium" }));
  assert.deepEqual(row.detail, ["Price not recorded"]);
});

test("no-row without a partner table keeps its meaning without ids", () => {
  const own: Record<string, any> = awardChartState();
  own.tables = (own.tables as { carriers: string }[]).filter((t) => t.carriers === "own");
  const row = onlyRow(datasetWith((w) => setChart(w, own)), formOf({ carriers: [carrier("xb")] }));
  assert.deepEqual(row.detail, ["No partner table on this chart"]);
});

test("no-row for a date names the date", () => {
  const state: Record<string, any> = awardChartState({ seasons: { peak: [{ start: "2027-06-01", end: "2027-08-31" }] } });
  state.tables = (state.tables as { season: string | null }[]).map((t) => ({ ...t, season: "peak" }));
  const row = onlyRow(datasetWith((w) => setChart(w, state)), formOf({ carriers: [carrier("xb")], date: "2027-03-15" }));
  assert.deepEqual(row.detail, ["No partner table for Mar 15, 2027"]);
});

test("no-row when connections change the price says so", () => {
  const state: Record<string, any> = awardChartState();
  state.tables = (state.tables as Record<string, unknown>[]).map((t) => ({ ...t, connections_change_price: true }));
  const row = onlyRow(datasetWith((w) => setChart(w, state)), formOf({ carriers: [carrier("xb")], via: ["NRT"] }));
  assert.deepEqual(row.detail, ["Connections change the price on this chart's partner table; price it without connections or check with the program"]);
});

test("no-row with no matching row keeps the route and distance", () => {
  const state: Record<string, any> = awardChartState();
  state.tables = (state.tables as { carriers: string; rows: { to: string }[] }[]).map((t) => ({ ...t, rows: t.rows.filter((r) => r.to !== "asia") }));
  const row = onlyRow(datasetWith((w) => setChart(w, state)), formOf({ carriers: [carrier("xb")] }));
  assert.deepEqual(row.detail, ["No row for home → asia at 6,758 miles"]);
});

test("no-row details from the library are reworded without ids", () => {
  const dataset = datasetWith();
  const detail = (text: string) => quoteRow(dataset, unknownQuote("no-row", text), TODAY, NO_REACH).detail;
  assert.deepEqual(detail(`the Award Ticket tier is priced only per round trip; check the chart in ${AWARD}`), ["The Award Ticket tier is priced only per round trip; check the chart"]);
  assert.deepEqual(detail(`the Saver tier has no table for 2027-03-15 in ${AWARD}`), ["The Saver tier has no table for Mar 15, 2027"]);
  assert.deepEqual(detail(`both a table naming ${carrier("xb")} and a table limited to an area apply; check the chart in ${AWARD}`), ["Both a table naming Carrier XB and a table limited to an area apply; check the chart"]);
  assert.deepEqual(detail(`no own-flight table in ${AWARD}`), ["No own-flight table on this chart"]);
  assert.deepEqual(detail("no row for JFK → HND at 6758 miles (Saver tier, regular table); give a travel date"), ["No row for JFK → HND at 6,758 miles (Saver tier, regular table); give a travel date"]);
});

test("unknown reasons other than no-row keep the library's tier and date hints", () => {
  const dataset = datasetWith();
  const detail = (reason: "no-zone" | "no-price", text: string) => quoteRow(dataset, unknownQuote(reason, text), TODAY, NO_REACH).detail;
  assert.deepEqual(detail("no-price", "the business price for Home → Asia is unknown (peak table); give a travel date"), ["Price not recorded (peak table); give a travel date"]);
  assert.deepEqual(detail("no-zone", "LHR is in no zone of this table (Saver tier)"), ["Zone not recorded for LHR (Saver tier)"]);
});

test("an airline that no program we track can book says so", () => {
  const dataset = datasetWith((w) => {
    w["global/carriers/xd"] = timeline("carrier", "global/carriers/xd", carrierState("XD"));
  });
  assert.deepEqual(awardResults(dataset, formOf({ carriers: [carrier("xd")] }), TODAY, NO_REACH), [
    { carrier: "Carrier XD (XD)", rows: [], none: "No program we track can book Carrier XD." },
  ]);
});

test("a cabin the booking programs don't offer says so", () => {
  const [group] = awardResults(datasetWith(), formOf({ carriers: [carrier("xb")], cabin: "first" }), TODAY, NO_REACH);
  assert.deepEqual(group, { carrier: "Carrier XB (XB)", rows: [], none: "The programs we track that book Carrier XB don't offer first class on this trip." });
});

test("results are grouped per airline in the order given", () => {
  const groups = awardResults(datasetWith(), formOf({ carriers: [carrier("xc"), carrier("xa")] }), TODAY, NO_REACH);
  assert.deepEqual(groups.map((g) => g.carrier), ["Carrier XC (XC)", "Carrier XA (XA)"]);
});

test("the chart-price label is the brief's wording", () => {
  assert.equal(CHART_PRICE_LABEL, "Chart price; check availability with the program. A price here doesn't mean a seat is available.");
});

test("a priced program lists the bank currencies that reach it, with ratio", () => {
  const dataset = datasetWith();
  const row = onlyRow(dataset, formOf(), reachIndex(dataset, TODAY));
  assert.deepEqual(row.banks, [{ name: "Test Points", path: "/programs/test-points/", ratio: "1:1", note: null }]);
});

const TEN_SEVEN = [{ ratio: "10:7", cards: ["Bank Basic", "Bank Plus"] }];

test("gated, unrecorded and per-card bank transfers carry their note", () => {
  const reach: ReachIndex = {
    [XA]: [
      { bank: "us/programs/b", name: "Bank B", path: "/programs/b/", ratio: "1:1", onlyCards: ["b/premier"], cardRuleRecorded: true, otherRatios: [] },
      { bank: "us/programs/a", name: "Bank A", path: "/programs/a/", ratio: null, onlyCards: null, cardRuleRecorded: false, otherRatios: [] },
      { bank: "us/programs/c", name: "Bank C", path: "/programs/c/", ratio: "1:1", onlyCards: null, cardRuleRecorded: true, otherRatios: TEN_SEVEN },
    ],
  };
  const row = onlyRow(datasetWith(), formOf(), reach);
  assert.deepEqual(row.banks, [
    { name: "Bank A", path: "/programs/a/", ratio: null, note: "Which cards can transfer: not recorded" },
    { name: "Bank B", path: "/programs/b/", ratio: "1:1", note: "Of the cards we track, only some" },
    { name: "Bank C", path: "/programs/c/", ratio: "1:1", note: "10:7 with Bank Basic, Bank Plus" },
  ]);
});

test("a gated or unrecorded transfer still names the cards with other ratios", () => {
  const entry = { path: "/programs/d/", ratio: "1:1", cardRuleRecorded: true, otherRatios: TEN_SEVEN };
  const reach: ReachIndex = {
    [XA]: [
      { ...entry, bank: "us/programs/d", name: "Bank D", onlyCards: ["d/basic", "d/plus"] },
      { ...entry, bank: "us/programs/e", name: "Bank E", onlyCards: null, cardRuleRecorded: false },
    ],
  };
  assert.deepEqual(onlyRow(datasetWith(), formOf(), reach).banks.map((b) => b.note), [
    "Of the cards we track, only some; 10:7 with Bank Basic, Bank Plus",
    "Which cards can transfer: not recorded; 10:7 with Bank Basic, Bank Plus",
  ]);
});

test("priced and dynamic programs list banks; unknown rows don't", () => {
  const bankA = { bank: "us/programs/a", name: "Bank A", path: "/programs/a/", ratio: "1:1", onlyCards: null, cardRuleRecorded: true, otherRatios: [] };
  assert.deepEqual(onlyRow(datasetWith(), formOf({ carriers: [carrier("xc")] }), { [XC]: [bankA] }).banks, []);
  const dynamic = onlyRow(datasetWith((w) => setChart(w, awardChartState({ pricing: "dynamic", tables: null, zones: null }))), formOf(), { [XA]: [bankA] });
  assert.equal(dynamic.kind, "dynamic");
  assert.deepEqual(dynamic.banks, [{ name: "Bank A", path: "/programs/a/", ratio: "1:1", note: null }]);
});

test("quoteRow names the program from its entity", () => {
  const dataset = datasetWith((w) => {
    w[XC] = timeline("program", XC, { ...(w[XC] as { initial: { state: Record<string, unknown> } }).initial.state, name: { en: "XC Miles" } });
  });
  const row = quoteRow(dataset, unknownQuote("no-chart", `no award chart for ${XC} as of ${TODAY}`), TODAY, NO_REACH);
  assert.equal(row.program.name, "Test Air Miles");
  const xc = quoteRow(dataset, { ...unknownQuote("no-chart", "x"), program: XC }, TODAY, NO_REACH);
  assert.equal(xc.program.name, "XC Miles");
});

test("sources are listed once each", () => {
  const dataset = datasetWith((w) => {
    const chart = timeline("award-chart", AWARD, awardChartState());
    chart.initial.sources = [source(), source(), source({ url: "https://www.example.org/chart", type: "secondary", kind: "blog", accessed: "2026-12-01" })];
    w[AWARD] = chart;
  });
  const row = onlyRow(dataset);
  assert.equal(row.sources.length, 2);
  assert.equal(row.sources[1]!.url, "https://www.example.org/chart");
  assert.match(row.sources[1]!.label, /^example\.org · /);
});

function visibleText(groups: ReturnType<typeof awardResults>): string[] {
  return groups.flatMap((g) => [g.carrier, g.none ?? "", ...g.rows.flatMap((r) => [r.program.name, r.price, ...r.detail, r.verified ?? "", ...r.sources.map((s) => s.label), ...r.banks.flatMap((b) => [b.name, b.ratio ?? "", b.note ?? ""])])]);
}

const ID_LIKE = /\b[a-z]{2,6}\/[a-z0-9-]+\/[a-z0-9-]+/;

test("real data: JFK to HND in business on JL includes a priced program", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const form = parseAwardForm({ from: "JFK", to: "HND", cabin: "business", carrier: "JL" }, airportCodes(dataset), carrierCodes(dataset, TODAY));
  assert.ok("form" in form);
  const groups = awardResults(dataset, form.form, TODAY, reachIndex(dataset, TODAY));
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.carrier, "Japan Airlines (JL)");
  const priced = groups[0]!.rows.filter((r) => r.kind === "priced");
  assert.ok(priced.length > 0);
  assert.ok(priced.some((r) => /^\d{1,3}(,\d{3})* points$/.test(r.price)), priced.map((r) => r.price).join(", "));
  assert.ok(priced.some((r) => r.banks.length > 0));
  for (const text of visibleText(groups)) assert.doesNotMatch(text, ID_LIKE, text);
});

test("real data: Citi ThankYou to Asia Miles names the cards that transfer at 10:7", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const form = parseAwardForm({ from: "JFK", to: "NRT", cabin: "business", carrier: "JL" }, airportCodes(dataset), carrierCodes(dataset, TODAY));
  assert.ok("form" in form);
  const row = awardResults(dataset, form.form, TODAY, reachIndex(dataset, TODAY))[0]!.rows.find((r) => r.program.name === "Asia Miles");
  const citi = row?.banks.find((b) => b.name === "Citi ThankYou Rewards");
  assert.equal(citi?.ratio, "1:1");
  assert.match(citi?.note ?? "", /^Of the cards we track, only some; 10:7 with .*Double Cash/);
});

test("real data: JFK to CDG on AF marks a round-trip price and sorts it after the one-way prices", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const form = parseAwardForm({ from: "JFK", to: "CDG", cabin: "business", carrier: "AF" }, airportCodes(dataset), carrierCodes(dataset, TODAY));
  assert.ok("form" in form);
  const rows = awardResults(dataset, form.form, TODAY, reachIndex(dataset, TODAY))[0]!.rows;
  const priced = rows.filter((r) => r.kind === "priced");
  const firstRoundTrip = priced.findIndex((r) => r.price.endsWith("round trip"));
  assert.ok(firstRoundTrip > 0, priced.map((r) => r.price).join(", "));
  assert.ok(priced.slice(firstRoundTrip).every((r) => r.price.endsWith("round trip")));
});

test("real data: a connection through SFO on UA words every unknown without ids", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const form = parseAwardForm({ from: "JFK", via: "SFO", to: "HND", cabin: "business", carrier: "UA,NH,JL" }, airportCodes(dataset), carrierCodes(dataset, TODAY));
  assert.ok("form" in form);
  const groups = awardResults(dataset, form.form, TODAY, reachIndex(dataset, TODAY));
  const unknown = groups.flatMap((g) => g.rows).filter((r) => r.kind === "unknown");
  assert.ok(unknown.length > 0);
  for (const row of unknown) assert.ok(row.detail.length > 0 && row.detail.every((d) => d.trim() !== ""), row.program.name);
  for (const text of visibleText(groups)) assert.doesNotMatch(text, ID_LIKE, text);
});

test("the prices are announced in one line, by airline and program count", () => {
  const group = (rows: number) => ({ carrier: "X", rows: Array.from({ length: rows }, () => ({}) as never), none: rows === 0 ? "none" : null });
  assert.equal(awardSummary([group(14), group(0)]), "Prices for 2 airlines: 14 programs");
  assert.equal(awardSummary([group(1)]), "Prices for 1 airline: 1 program");
  assert.equal(awardSummary([group(0)]), "Prices for 1 airline: no programs");
});
