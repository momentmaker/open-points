import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { airport, awardChartState, chartWorld, timeline, writeData } from "../../src/test-fixtures.js";
import { validateWrites } from "../partners/steps.js";
import type { AskRequest, StructuredAsk } from "./ask.js";
import { extraction, prices } from "./fixtures.js";
import { buildChart, type SkippedPage } from "./run.js";

const askReturning = (output: unknown): StructuredAsk => ({
  ask: async <T>(req: AskRequest<T>) => req.schema.parse(output),
  report: () => ({ calls: 1, inputTokens: 0, outputTokens: 0, usd: 0, apiEquivalentUsd: 0 }),
});

const pages = [{ url: "https://air.example/chart", kind: "official-page" as const, render: false, text: "North America to Japan. Economy 35,000. Business 75,000. Business 75,000 Canada" }];

test("buildChart checks, converts and writes a new chart with an official source", async () => {
  const { timeline, markdown } = await buildChart({
    program: "global/programs/aeroplan",
    programName: "Aeroplan",
    kind: "award-chart",
    pages,
    ask: askReturning(extraction()),
    knownCarriers: new Set(["global/carriers/lh"]),
    existing: null,
    skipped: [],
    today: "2026-12-08",
  });
  assert.equal(timeline?.id, "global/award-charts/aeroplan");
  assert.equal((timeline?.initial.state as any).tables[0].rows[0].prices.business, 75000);
  assert.deepEqual(timeline?.initial.sources.map((s) => s.type), ["primary"]);
  assert.match(markdown, /## Aeroplan award chart/);
});

test("buildChart refuses a chart no page supports", async () => {
  const base = extraction();
  const empty = extraction({ quotes: [], tables: [{ ...base.tables[0], rows: base.tables[0].rows.map((r) => ({ ...r, page: 7 })) }] });
  await assert.rejects(
    buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(empty), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08" }),
    /no page/,
  );
});

test("buildChart refuses a chart whose tables have no rows", async () => {
  const base = extraction();
  const rowless = extraction({ tables: [{ ...base.tables[0], rows: [] }] });
  await assert.rejects(
    buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(rowless), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08" }),
    /no usable prices/,
  );
});

const awardRun = (output: unknown, over: { existing?: Timeline | null; skipped?: SkippedPage[]; pages?: typeof pages; airports?: Parameters<typeof buildChart>[0]["airports"] } = {}) =>
  buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(output), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", ...over });

test("replacing a fixed chart with unknown pricing is the first thing to check", async () => {
  const existing = timeline("award-chart", "global/award-charts/aeroplan", awardChartState({ program: "global/programs/aeroplan" })) as Timeline;
  const { markdown } = await awardRun(extraction({ pricing: "unknown" }), { existing });
  assert.match(markdown, /### Check these\n\n- This replaces a fixed award chart with pricing unknown; confirm the program really changed\n/);
});

test("source pages that could not be read are listed to check", async () => {
  const { markdown } = await awardRun(extraction(), { skipped: [{ url: "https://air.example/partners.pdf", reason: "HTTP 403" }] });
  assert.match(markdown, /- https:\/\/air\.example\/partners\.pdf could not be read: HTTP 403/);
});

test("a page skipped for robots.txt is listed to check without saying it could not be read", async () => {
  const { markdown } = await awardRun(extraction(), { skipped: [{ url: "https://air.example/chart", reason: "robots.txt disallows it", robots: true }] });
  assert.match(markdown, /- https:\/\/air\.example\/chart skipped: robots\.txt disallows it/);
});

test("a future effective date is dated today and flagged", async () => {
  const { timeline: written, markdown } = await awardRun(extraction({ effective: "2099-01-01" }));
  assert.equal(written?.initial.effective, "2026-12-08");
  assert.match(markdown, /- The page's effective date 2099-01-01 is in the future; the record is dated today/);
});

test("a page announcing a future chart is flagged to rerun from that date", async () => {
  const { markdown } = await awardRun(extraction({ effective_future: "2027-03-01" }));
  assert.match(markdown, /- A page announces a new chart from 2027-03-01; rerun on or after that date/);
});

test("an announced chart date that is not a full date is ignored", async () => {
  const { markdown } = await awardRun(extraction({ effective_future: "soon" }));
  assert.doesNotMatch(markdown, /announces a new chart/);
});

test("an announced chart date that is not after today is ignored", async () => {
  const { markdown } = await awardRun(extraction({ effective_future: "2020-01-01" }));
  assert.doesNotMatch(markdown, /announces a new chart/);
});

test("a hotel page announcing a future chart is flagged too", async () => {
  const hotel = { pricing: "chart", categories: [{ category: "1", prices: [{ season: "Standard", points: 35000 }], page: 0 }], dynamic_floor: null, dynamic_cap: null, notes: { free_night: null, other: null }, effective: null, effective_future: "2027-03-01", quotes: [] };
  const { markdown } = await buildChart({ program: "global/programs/hotel-points", programName: "Hotel Points", kind: "hotel-chart", pages, ask: askReturning(hotel), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08" });
  assert.match(markdown, /- A page announces a new chart from 2027-03-01; rerun on or after that date/);
});

const askSequence = (outputs: unknown[]): StructuredAsk & { calls: () => number } => {
  let n = 0;
  return {
    ask: async <T>(req: AskRequest<T>) => req.schema.parse(outputs[Math.min(n++, outputs.length - 1)]),
    report: () => ({ calls: n, inputTokens: 0, outputTokens: 0, usd: 0, apiEquivalentUsd: 0 }),
    calls: () => n,
  };
};

const zone = (slug: string, countries: string[]) => ({ slug, name: slug, rest: false, countries, regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] });
const twoRuns = (first: unknown, second: unknown, over: { existing?: Timeline | null } = {}) => {
  const ask = askSequence([first, second]);
  return buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask, knownCarriers: new Set(["global/carriers/lh"]), existing: null, skipped: [], today: "2026-12-08", runs: 2, ...over });
};
const zonesOf = (written: Timeline | null) => (written?.initial.state as any).zones;

test("a country found only in run 2 is added to that zone", async () => {
  const first = extraction({ zones: [zone("North America", ["US", "CA"]), zone("Asia 1", [])] });
  const second = extraction({ zones: [zone("North America", ["US", "CA"]), zone("Asia 1", ["JP"])] });
  const { timeline: written } = await twoRuns(first, second);
  assert.deepEqual(zonesOf(written)["asia-1"].countries, ["JP"]);
});

test("a country run 2 adds that no page names is still removed", async () => {
  const second = extraction({ zones: [zone("North America", ["US", "CA"]), zone("Asia 1", ["JP", "FR"])] });
  const { timeline: written, markdown } = await twoRuns(extraction(), second);
  assert.deepEqual(zonesOf(written)["asia-1"].countries, ["JP"]);
  assert.doesNotMatch(markdown, /disagree/);
});

test("a price that differs between runs is flagged and run 1's price is kept", async () => {
  const base = extraction();
  const changed = extraction({ tables: [{ ...base.tables[0], rows: [{ ...base.tables[0].rows[0], prices: { ...base.tables[0].rows[0].prices, economy: 35000, business: 70000 } }] }], quotes: [{ page: 0, quote: "Business 75,000" }] });
  const { timeline: written, markdown } = await twoRuns(extraction(), changed);
  assert.equal((written?.initial.state as any).tables[0].rows[0].prices.business, 75000);
  assert.match(markdown, /- The two extractions disagree on 1 cell; the chart uses the first run\n  - tables\[partners, one-way, all seasons\]\.asia-1>north-america any\.business: run 1 75000, run 2 null\n/);
});

test("a zone only in run 2 is reported and not added", async () => {
  const second = extraction({ zones: [...extraction().zones, zone("Europe", ["DE"])] });
  const { timeline: written, markdown } = await twoRuns(extraction(), second);
  assert.equal(zonesOf(written).europe, undefined);
  assert.match(markdown, /- run 2 also found zone europe; not added/);
});

test("the union keeps each run airports, leaving an overlap to the validator", async () => {
  const withAirport = (airport: string[]) => ({ ...zone("Asia 1", ["JP"]), airports_include: airport });
  const first = extraction({ zones: [zone("North America", ["US", "CA"]), withAirport(["SFO"])] });
  const second = extraction({ zones: [{ ...zone("North America", ["US", "CA"]), airports_include: ["SFO"] }, zone("Asia 1", ["JP"])] });
  const { timeline: written } = await twoRuns(first, second);
  assert.equal(zonesOf(written)["north-america"].airports_include.includes("SFO"), true);
  assert.equal(zonesOf(written)["asia-1"].airports_include.includes("SFO"), true);
});

test("runs omitted extracts once", async () => {
  const ask = askSequence([extraction(), extraction()]);
  await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask, knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08" });
  assert.equal(ask.calls(), 1);
});

test("two runs extract twice", async () => {
  const ask = askSequence([extraction(), extraction()]);
  const { markdown } = await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask, knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2 });
  assert.equal(ask.calls(), 2);
  assert.doesNotMatch(markdown, /disagree/);
});

test("runs that differ on dynamic carriers are flagged", async () => {
  const { markdown } = await twoRuns(extraction(), extraction({ dynamic_carrier_codes: ["LH"] }));
  assert.match(markdown, /disagree on 1 cell;/);
  assert.match(markdown, /dynamic_carriers: run 1 \[\], run 2 \["global\/carriers\/lh"\]/);
});

test("runs that differ on the unit are flagged", async () => {
  const { markdown } = await twoRuns(extraction(), extraction({ unit_kind: "named", unit_name: "Airpoints Dollars" }));
  assert.match(markdown, /unit: run 1 \{"kind":"points"\}, run 2 \{"kind":"named","name":"Airpoints Dollars"\}/);
});

test("buildChart refuses a chart whose price unit is unclear, in either run", async () => {
  const unclear = extraction({ unit_kind: "currency", unit_currency: null });
  const input = { program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart" as const, pages, knownCarriers: new Set<string>(), existing: null, skipped: [], today: "2026-12-08" };
  await assert.rejects(buildChart({ ...input, ask: askReturning(unclear) }), /Aeroplan: the price unit is unclear \(currency, null\); check the pages/);
  await assert.rejects(buildChart({ ...input, ask: askSequence([extraction(), unclear]), runs: 2 }), /the price unit is unclear/);
});

test("hotel runs that differ on a category price are flagged", async () => {
  const hotel = (points: number) => ({ pricing: "chart", categories: [{ category: "1", prices: [{ season: "Standard", points }], page: 0 }], dynamic_floor: null, dynamic_cap: null, notes: { free_night: null, other: null }, effective: null, effective_future: null, quotes: [] });
  const ask = askSequence([hotel(35000), hotel(30000)]);
  const { markdown } = await buildChart({ program: "global/programs/hotel-points", programName: "Hotel Points", kind: "hotel-chart", pages, ask, knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2 });
  assert.match(markdown, /disagree on \d+ cell/);
});

test("a carrier dropped from the dynamic list is flagged against the existing chart", async () => {
  const existing = timeline("award-chart", "global/award-charts/aeroplan", awardChartState({ program: "global/programs/aeroplan", dynamic_carriers: ["global/carriers/lh"] })) as Timeline;
  const { markdown } = await awardRun(extraction(), { existing });
  assert.match(markdown, /- global\/carriers\/lh is no longer listed as priced dynamically; it will now be priced from the chart/);
});

test("a carrier still listed as dynamic is not flagged", async () => {
  const existing = timeline("award-chart", "global/award-charts/aeroplan", awardChartState({ program: "global/programs/aeroplan", dynamic_carriers: ["global/carriers/lh"] })) as Timeline;
  const { markdown } = await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(extraction({ dynamic_carrier_codes: ["LH"] })), knownCarriers: new Set(["global/carriers/lh"]), existing, skipped: [], today: "2026-12-08" });
  assert.doesNotMatch(markdown, /no longer listed/);
});

const curated = (over: Record<string, unknown> = {}) => ({ countries: [], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [], source: "https://air.example/zones", note: null, ...over });
const withCurated = (curatedZones: Record<string, ReturnType<typeof curated>>, output: unknown = extraction()) =>
  buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(output), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", curatedZones });

test("a curated zone replaces the extracted members and says so", async () => {
  const { timeline: written, markdown } = await withCurated({ "asia-1": curated({ countries: ["kr", "JP"], note: "from the PDF" }) });
  assert.deepEqual(zonesOf(written)["asia-1"].countries, ["JP", "KR"]);
  assert.match(markdown, /- Zone asia-1 uses curated members from https:\/\/air\.example\/zones: from the PDF/);
});

test("a curated zone without a note omits the colon", async () => {
  const { markdown } = await withCurated({ "asia-1": curated({ countries: ["JP"] }) });
  assert.match(markdown, /- Zone asia-1 uses curated members from https:\/\/air\.example\/zones\n/);
});

test("a curated zone the extraction did not produce is reported and ignored", async () => {
  const { timeline: written, markdown } = await withCurated({ europe: curated({ countries: ["DE"] }) });
  assert.equal(zonesOf(written).europe, undefined);
  assert.match(markdown, /- Curated zone europe is not in the extracted chart; ignored/);
});

test("curated members the page never names are kept", async () => {
  const { timeline: written } = await withCurated({ "asia-1": curated({ countries: ["JP", "NZ"] }) });
  assert.deepEqual(zonesOf(written)["asia-1"].countries, ["JP", "NZ"]);
});

test("a curated zone that overlaps another zone is left to validation", async () => {
  const { timeline: written } = await withCurated({ "asia-1": curated({ countries: ["CA"] }) });
  assert.deepEqual(zonesOf(written)["asia-1"].countries, ["CA"]);
  assert.deepEqual(zonesOf(written)["north-america"].countries, ["CA"]);
});

test("curated zones are applied after the two-run union", async () => {
  const second = extraction({ zones: [zone("North America", ["US", "CA"]), zone("Asia 1", ["JP", "KR"])] });
  const ask = askSequence([extraction(), second]);
  const { timeline: written } = await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask, knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2, curatedZones: { "asia-1": curated({ countries: ["TH"] }) } });
  assert.deepEqual(zonesOf(written)["asia-1"].countries, ["TH"]);
});

test("the union says which codes run 2 added to a zone", async () => {
  const first = extraction({ zones: [zone("North America", ["US", "CA"]), zone("Asia 1", ["JP"])] });
  const second = extraction({ zones: [zone("North America", ["US", "CA"]), zone("Asia 1", ["JP", "KR"])] });
  const page = [{ ...pages[0], text: `${pages[0].text} Japan Korea` }];
  const { markdown } = await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages: page, ask: askSequence([first, second]), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2 });
  assert.match(markdown, /- Zone asia-1: run 2 added countries KR\n/);
});

test("the union names each list that run 2 added to, on one line per zone", async () => {
  const withLists = (countries: string[], regionsExclude: string[]) => ({ ...zone("Asia 1", countries), regions_exclude: regionsExclude });
  const first = extraction({ zones: [zone("North America", ["US", "CA"]), withLists(["JP"], [])] });
  const second = extraction({ zones: [zone("North America", ["US", "CA"]), withLists(["JP", "KR"], ["US-AK"])] });
  const page = [{ ...pages[0], text: `${pages[0].text} Japan Korea` }];
  const { markdown } = await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages: page, ask: askSequence([first, second]), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2 });
  assert.match(markdown, /- Zone asia-1: run 2 added countries KR; regions_exclude US-AK\n/);
});

test("the union notice is not emitted for a zone a curated zone replaces", async () => {
  const second = extraction({ zones: [zone("North America", ["US", "CA"]), zone("Asia 1", ["JP", "KR"])] });
  const { markdown } = await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askSequence([extraction(), second]), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2, curatedZones: { "asia-1": curated({ countries: ["TH"] }) } });
  assert.doesNotMatch(markdown, /run 2 added/);
  assert.match(markdown, /Zone asia-1 uses curated members/);
});

test("the union says nothing when run 2 adds nothing", async () => {
  const { markdown } = await twoRuns(extraction(), extraction());
  assert.doesNotMatch(markdown, /run 2 added/);
});

test("a dropped dynamic carrier is not flagged when the new pricing is not chart", async () => {
  const existing = timeline("award-chart", "global/award-charts/aeroplan", awardChartState({ program: "global/programs/aeroplan", dynamic_carriers: ["global/carriers/lh"] })) as Timeline;
  const { markdown } = await awardRun(extraction({ pricing: "unknown" }), { existing });
  assert.doesNotMatch(markdown, /no longer listed/);
  assert.match(markdown, /replaces a fixed award chart/);
});

test("two page-supported prices that differ keep run 1's and show both values", async () => {
  const base = extraction();
  const run = (economy: number) => extraction({ tables: [{ ...base.tables[0], rows: [{ ...base.tables[0].rows[0], prices: { ...base.tables[0].rows[0].prices, economy } }] }] });
  const both = [{ ...pages[0], text: `${pages[0].text} Economy 75,000 on another route` }];
  const { timeline: written, markdown } = await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages: both, ask: askSequence([run(35000), run(75000)]), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2 });
  assert.equal((written?.initial.state as any).tables[0].rows[0].prices.economy, 35000);
  assert.match(markdown, /\.economy: run 1 35000, run 2 75000/);
});

const airportMap = (codes: string[]) => new Map(codes.map((iata) => [iata, { iata, name: iata, country: "JP", region: "JP-13", lat: 35, lon: 139 }]));

test("curated airports missing from the airports table are listed to check", async () => {
  const { markdown } = await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(extraction()), knownCarriers: new Set(), airports: airportMap(["HND"]), existing: null, skipped: [], today: "2026-12-08", curatedZones: { "asia-1": curated({ airports_include: ["HND", "xyz"], airports_exclude: ["QQQ"] }) } });
  assert.match(markdown, /- Curated zone asia-1 names unknown airport\(s\) XYZ, QQQ\n/);
});

test("no unknown-airport line without an airports table", async () => {
  const { markdown } = await withCurated({ "asia-1": curated({ airports_include: ["XYZ"] }) });
  assert.doesNotMatch(markdown, /unknown airport/);
});

test("a table only run 2 says connections change the price of is written with the flag and listed", async () => {
  const second = extraction();
  second.tables[0].connections_change_price = true;
  const { timeline: written, markdown } = await twoRuns(extraction(), second);
  assert.equal((written?.initial.state as any).tables[0].connections_change_price, true);
  assert.match(markdown, /- Run 2 also says connections change the price of table partners one-way regular; treated as such\n/);
});

test("a table neither run flags stays without connections_change_price", async () => {
  const { timeline: written } = await twoRuns(extraction(), extraction());
  assert.equal("connections_change_price" in (written?.initial.state as any).tables[0], false);
});

test("a carrier only run 2 marks dynamic is written as dynamic and flagged", async () => {
  const { timeline: written, markdown } = await twoRuns(extraction(), extraction({ dynamic_carrier_codes: ["LH"] }));
  assert.deepEqual((written?.initial.state as any).dynamic_carriers, ["global/carriers/lh"]);
  assert.match(markdown, /- Run 2 also marks global\/carriers\/lh as priced dynamically; treated as dynamic\n/);
  assert.match(markdown, /dynamic_carriers: run 1 \[\], run 2 \["global\/carriers\/lh"\]/);
});

test("dynamic carriers from both runs are written sorted and united", async () => {
  const known = new Set(["global/carriers/lh", "global/carriers/nh"]);
  const { timeline: written } = await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askSequence([extraction({ dynamic_carrier_codes: ["NH"] }), extraction({ dynamic_carrier_codes: ["LH"] })]), knownCarriers: known, existing: null, skipped: [], today: "2026-12-08", runs: 2 });
  assert.deepEqual((written?.initial.state as any).dynamic_carriers, ["global/carriers/lh", "global/carriers/nh"]);
});

test("a curated zone that overlaps another zone fails validation of the written chart", async () => {
  const { timeline: written } = await buildChart({ program: "global/programs/xa-miles", programName: "XA Miles", kind: "award-chart", pages, ask: askReturning(extraction()), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", curatedZones: { "asia-1": curated({ countries: ["US"] }), "north-america": curated({ countries: ["US"] }) } });
  assert.ok(written);
  const issues = validateWrites(writeData(chartWorld()), new Map([[written.id, written]]));
  assert.match(issues.map((i) => i.message).join("\n"), /zones "asia-1" and "north-america" both contain HNL, JFK, SFO/);
});

test("a carved zone is listed first under Check these", async () => {
  const x = extraction({ surcharges_by_carrier: [], zones: [
    { ...extraction().zones[0], slug: "mainland", countries: ["US"] },
    { ...extraction().zones[0], slug: "hawaii", countries: [], regions: ["US-HI"] },
  ] });
  x.tables[0].rows = [{ ...x.tables[0].rows[0], from: "mainland", to: "hawaii" }];
  const withUs = [{ ...pages[0], text: `${pages[0].text} United States` }];
  const { markdown } = await awardRun(x, { pages: withUs });
  assert.match(markdown, /### Check these\n\n(- .*\n)*- Zone mainland now excludes US-HI because zone hawaii lists it; confirm the chart prices US-HI from hawaii\n/);
});

test("a zone with no members is flagged with the rows that can never match", async () => {
  const { markdown } = await awardRun(extraction({ zones: [zone("North America", ["US", "CA"]), zone("Asia 1", [])] }));
  assert.match(markdown, /- Zone asia-1 has no members; 1 row naming it can never match\n/);
});

test("a zone filled by curation is not flagged as empty", async () => {
  const { markdown } = await withCurated({ "asia-1": curated({ countries: ["JP"] }) }, extraction({ zones: [zone("North America", ["US", "CA"]), zone("Asia 1", [])] }));
  assert.doesNotMatch(markdown, /has no members/);
});

const seasonal = (end: string) => {
  const base = extraction();
  return extraction({ seasons: [{ slug: "Peak", start: "2025-01-01", end, recurring: false }], tables: [{ ...base.tables[0], season: "Peak" }] });
};

test("a season whose ranges all ended before today is flagged as possibly out of date", async () => {
  const { markdown } = await awardRun(seasonal("2025-12-31"));
  assert.match(markdown, /- Season peak ends 2025-12-31, before today; the chart may be out of date\n/);
});

test("a season with a recurring range is never flagged as out of date", async () => {
  const base = extraction();
  const { markdown } = await awardRun(extraction({ seasons: [{ slug: "Peak", start: "2025-01-01", end: "2025-01-31", recurring: false }, { slug: "Peak", start: "01-10", end: "03-14", recurring: true }], tables: [{ ...base.tables[0], season: "Peak" }] }));
  assert.doesNotMatch(markdown, /before today/);
});

test("a season still running today is not flagged", async () => {
  const { markdown } = await awardRun(seasonal("2026-12-08"));
  assert.doesNotMatch(markdown, /before today/);
});

const seaPage = [{ ...pages[0], text: `${pages[0].text} Thailand Vietnam Singapore Malaysia Germany France Spain` }];
const seaRun = (first: string[], secondSlug: string, second: string[]) => {
  const base = extraction();
  const rowTo = (to: string) => ({ ...base.tables[0], rows: [{ ...base.tables[0].rows[0], from: "North America", to }] });
  const na = zone("North America", ["US", "CA"]);
  return buildChart({
    program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages: seaPage,
    ask: askSequence([extraction({ zones: [na, zone("southeast-asia", first)], tables: [rowTo("southeast-asia")] }), extraction({ zones: [na, zone(secondSlug, second)], tables: [rowTo(secondSlug)] })]),
    knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2,
  });
};

test("a run 2 zone with another name and the same members is matched to the run 1 zone", async () => {
  const { timeline: written, markdown } = await seaRun(["TH", "VN", "SG"], "sudeste-asiatico", ["TH", "VN", "SG", "MY"]);
  assert.deepEqual(zonesOf(written)["southeast-asia"].countries, ["MY", "SG", "TH", "VN"]);
  assert.equal(zonesOf(written)["sudeste-asiatico"], undefined);
  assert.match(markdown, /- run 2 zone sudeste-asiatico matched run 1 zone southeast-asia\n/);
  assert.doesNotMatch(markdown, /not added/);
  assert.doesNotMatch(markdown, /disagree/);
});

test("a run 2 zone overlapping a run 1 zone by less than half stays unmatched", async () => {
  const { timeline: written, markdown } = await seaRun(["TH", "VN", "SG"], "other", ["TH", "DE", "FR", "ES"]);
  assert.deepEqual(zonesOf(written)["southeast-asia"].countries, ["SG", "TH", "VN"]);
  assert.match(markdown, /- run 2 also found zone other; not added/);
  assert.doesNotMatch(markdown, /matched run 1 zone/);
});

test("a run 1 zone already matched by slug is not taken by another run 2 zone", async () => {
  const { markdown } = await seaRun(["TH", "VN", "SG"], "southeast-asia", ["TH", "VN", "SG"]);
  assert.doesNotMatch(markdown, /matched run 1 zone|not added|disagree/);
});

test("run 2 zone alignment renames the zone in every tier table, so the runs agree", async () => {
  const base = extraction();
  const tierTables = (to: string) => [["Saver", 35000, 75000], ["Standard", 50000, 110000]].map(([name, economy, business], i) => ({
    ...base.tables[0],
    tier_name: name as string,
    tier_rank: i + 1,
    rows: [{ ...base.tables[0].rows[0], from: "North America", to, prices: prices(economy as number, business as number) }],
  }));
  const na = zone("North America", ["US", "CA"]);
  const tierPage = [{ ...seaPage[0], text: `${seaPage[0].text} Standard: Economy 50,000. Business 110,000` }];
  const { timeline: written, markdown } = await buildChart({
    program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages: tierPage,
    ask: askSequence([extraction({ zones: [na, zone("southeast-asia", ["TH", "VN", "SG"])], tables: tierTables("southeast-asia") }), extraction({ zones: [na, zone("sudeste-asiatico", ["TH", "VN", "SG"])], tables: tierTables("sudeste-asiatico") })]),
    knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2,
  });
  assert.deepEqual((written?.initial.state as any).tables.map((t: any) => [t.tier.name, t.rows[0].to]), [["Saver", "southeast-asia"], ["Standard", "southeast-asia"]]);
  assert.doesNotMatch(markdown, /disagree/);
});

test("a zone with no members counts several rows in the plural", async () => {
  const base = extraction();
  const row = (to: string) => ({ ...base.tables[0].rows[0], from: "North America", to });
  const { markdown } = await awardRun(extraction({ zones: [zone("North America", ["US", "CA"]), zone("Asia 1", [])], tables: [{ ...base.tables[0], rows: [row("Asia 1"), { ...row("Asia 1"), distance_min: 0, distance_max: 5000 }] }] }));
  assert.match(markdown, /- Zone asia-1 has no members; 2 rows naming it can never match\n/);
});

type ZoneSpec = [string, string[], string[]?];
const zonesRun = (first: ZoneSpec[], second: ZoneSpec[]) => {
  const base = extraction();
  const na = zone("North America", ["US", "CA"]);
  const build = (specs: ZoneSpec[]) => extraction({
    zones: [na, ...specs.map(([slug, countries, airports = []]) => ({ ...zone(slug, countries), airports_include: airports }))],
    tables: [{ ...base.tables[0], rows: specs.map(([slug]) => ({ ...base.tables[0].rows[0], from: "North America", to: slug })) }],
  });
  const page = [{ ...pages[0], text: `${pages[0].text} Japan Korea Thailand Vietnam Singapore Malaysia` }];
  return buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages: page, ask: askSequence([build(first), build(second)]), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2 });
};

test("a run 2 zone that straddles two run 1 zones is not matched to either", async () => {
  const { timeline: written, markdown } = await zonesRun([["japan", ["JP"]], ["korea", ["KR"]]], [["north-asia", ["JP", "KR"]]]);
  assert.deepEqual(zonesOf(written).japan.countries, ["JP"]);
  assert.deepEqual(zonesOf(written).korea.countries, ["KR"]);
  assert.match(markdown, /- run 2 also found zone north-asia; not added/);
});

test("the best-scoring pair wins, not the first run 2 zone in order", async () => {
  const { timeline: written, markdown } = await zonesRun([["sea", ["TH", "VN", "SG"]]], [["mix", ["TH", "VN", "SG", "JP"]], ["sea2", ["TH", "VN", "SG"]]]);
  assert.deepEqual(zonesOf(written).sea.countries, ["SG", "TH", "VN"]);
  assert.match(markdown, /- run 2 zone sea2 matched run 1 zone sea\n/);
  assert.match(markdown, /- run 2 also found zone mix; not added/);
});

test("a run 2 zone of metropolitan codes is not matched to a zone of one city plus another", async () => {
  const { timeline: written, markdown } = await zonesRun([["tokyo", [], ["HND", "NRT"]], ["osaka", [], ["KIX"]]], [["tyo-osa", [], ["HND", "NRT", "KIX"]]]);
  assert.equal(zonesOf(written)["tyo-osa"], undefined);
  assert.doesNotMatch(markdown, /matched run 1 zone/);
});

test("a second run 2 zone with the members of an already matched zone is not added", async () => {
  const { timeline: written, markdown } = await zonesRun([["southeast-asia", ["TH", "VN", "SG"]]], [["southeast-asia", ["TH", "VN", "SG"]], ["sudeste", ["TH", "VN", "SG"]]]);
  assert.equal(zonesOf(written).sudeste, undefined);
  assert.match(markdown, /- run 2 also found zone sudeste; not added/);
  assert.doesNotMatch(markdown, /matched run 1 zone/);
});

test("a zone both runs name but fill with different members is flagged", async () => {
  const { markdown } = await zonesRun([["southeast-asia", ["TH"]]], [["southeast-asia", ["MY"]]]);
  assert.match(markdown, /- run 1 and run 2 both name zone southeast-asia but list different members; check it\n/);
});

test("kilometer bands add a conversion line to Check these", async () => {
  const x = extraction({ distance_unit: "km" });
  x.tables[0].rows = [{ ...x.tables[0].rows[0], distance_min: 0, distance_max: 800 }];
  const { markdown } = await awardRun(x);
  assert.match(markdown, /- Distance bands converted from kilometers to miles\n/);
});

test("mile bands add no conversion line", async () => {
  const { markdown } = await awardRun(extraction());
  assert.doesNotMatch(markdown, /converted from kilometers/);
});

const recurringRun = (start: string, end: string) => {
  const base = extraction();
  return awardRun(extraction({ seasons: [{ slug: "Peak", start, end, recurring: true }], tables: [{ ...base.tables[0], season: "Peak" }] }));
};

test("a recurring season that wraps the year is listed to confirm", async () => {
  const { markdown } = await recurringRun("12-15", "01-05");
  assert.match(markdown, /- Season peak wraps the year \(12-15 to 01-05\); confirm the page means that, not a swapped range\n/);
});

test("a recurring season inside one year is not flagged as wrapping", async () => {
  const { markdown } = await recurringRun("01-10", "03-14");
  assert.doesNotMatch(markdown, /wraps the year/);
});

const mapPage = [{ ...pages[0], text: `${pages[0].text} United States, United Kingdom, France, Korea` }];
const mapZone = (slug: string, countries: string[], airports: string[] = []) => ({ ...zone(slug, countries), airports_include: airports });
type MapSpec = { name: string; zones: ReturnType<typeof mapZone>[] };
const mapped = (maps: MapSpec[], tables: [carriers: "own" | "partners", map: string | null, from: string, to: string][], over: Record<string, unknown> = {}) => {
  const base = extraction();
  return extraction({
    surcharges_by_carrier: [],
    zone_maps: maps,
    tables: tables.map(([carriers, map, from, to]) => ({ ...base.tables[0], carriers, zone_map: map, rows: [{ ...base.tables[0].rows[0], from, to }] })),
    ...over,
  });
};
const starMap = (europe: string[] = ["GB"]): MapSpec => ({ name: "Star Partners", zones: [mapZone("Americas", ["US"]), mapZone("Europe", europe)] });
const oneworldMap = (london: string[] = ["LHR"]): MapSpec => ({ name: "Oneworld", zones: [mapZone("North America", ["US"]), mapZone("London", [], london)] });
const twoMaps = (over: Record<string, unknown> = {}, maps: MapSpec[] = [starMap(), oneworldMap()]) =>
  mapped(maps, [["own", "Star Partners", "Americas", "Europe"], ["partners", "Oneworld", "North America", "London"]], over);
const mapRun = (output: unknown, over: Record<string, unknown> = {}) =>
  buildChart({ program: "global/programs/xa-miles", programName: "XA Miles", kind: "award-chart", pages: mapPage, ask: askReturning(output), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", ...over });
const mapRuns = (first: unknown, second: unknown, over: Record<string, unknown> = {}) =>
  buildChart({ program: "global/programs/xa-miles", programName: "XA Miles", kind: "award-chart", pages: mapPage, ask: askSequence([first, second]), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2, ...over });
const tableZones = (written: Timeline | null, carriers: string) => (written?.initial.state as any).tables.find((t: any) => t.carriers === carriers)?.zones;
const issuesOf = (written: Timeline | null) => validateWrites(writeData(chartWorld()), new Map([[written!.id, written!]])).map((i) => i.message).join("\n");

test("a written chart whose two zone maps both list LHR validates; one map listing it twice does not", async () => {
  const { timeline: valid } = await mapRun(twoMaps());
  assert.deepEqual(tableZones(valid, "partners").london.airports_include, ["LHR"]);
  assert.deepEqual(tableZones(valid, "own").europe.countries, ["GB"]);
  assert.equal(issuesOf(valid), "");
  const { timeline: invalid } = await mapRun(twoMaps({}, [starMap(), { ...oneworldMap(), zones: [...oneworldMap().zones, mapZone("UK", ["GB"])] }]));
  assert.match(issuesOf(invalid), /tables\[1\] zones "london" and "uk" both contain LHR/);
});

test("a table naming an unknown zone map is dropped and listed to check", async () => {
  const { timeline: written, markdown } = await mapRun(mapped([starMap()], [["own", "Star Partners", "Americas", "Europe"], ["partners", "SkyTeam", "North America", "London"]]));
  assert.deepEqual((written?.initial.state as any).tables.map((t: any) => t.carriers), ["own"]);
  assert.match(markdown, /- a partners one-way table dropped: it names zone map "SkyTeam", which no zone map defines\n/);
});

test("a zone with no members is flagged within its own zone set, counting only that set's rows", async () => {
  const output = twoMaps({ zones: [zone("North America", ["US"]), zone("Europe", [])] }, [starMap([]), oneworldMap()]);
  const { markdown } = await mapRun(output);
  assert.match(markdown, /- Zone europe in the zone map of own one-way regular has no members; 1 row naming it can never match\n/);
  assert.match(markdown, /- Zone europe has no members; 0 rows naming it can never match\n/);
});

test("a table-level distance basis the conversion keeps is listed to confirm", async () => {
  const output = twoMaps({ distance_basis: "trip" });
  output.tables[0].distance_basis = "segment";
  const { markdown } = await mapRun(output);
  assert.match(markdown, /- Table own one-way regular prices per segment while the chart prices per trip; confirm\n/);
  assert.equal(markdown.match(/while the chart prices per/g)?.length, 1);
});

test("no basis line when every table follows the chart's basis", async () => {
  const output = twoMaps({ distance_basis: "segment" });
  output.tables[0].distance_basis = "segment";
  const { markdown } = await mapRun(output);
  assert.doesNotMatch(markdown, /while the chart prices per/);
});

test("a curated zone found only in a table's zone map is reported and ignored", async () => {
  const { timeline: written, markdown } = await mapRun(twoMaps(), { curatedZones: { london: curated({ airports_include: ["LHR", "LGW"] }) } });
  assert.deepEqual(tableZones(written, "partners").london.airports_include, ["LHR"]);
  assert.match(markdown, /- Curated zone london is only in a table's zone map; ignored\n/);
  assert.doesNotMatch(markdown, /uses curated members/);
});

test("a curated zone the chart defines is applied to the chart only, not to a table map with the same slug", async () => {
  const output = twoMaps({ zones: [zone("North America", ["US"]), zone("Europe", ["GB"])] });
  const { timeline: written, markdown } = await mapRun(output, { curatedZones: { europe: curated({ countries: ["FR", "GB"] }) } });
  assert.deepEqual(zonesOf(written).europe.countries, ["FR", "GB"]);
  assert.deepEqual(tableZones(written, "own").europe.countries, ["GB"]);
  assert.match(markdown, /- Zone europe uses curated members from https:\/\/air\.example\/zones\n/);
});

test("a curated zone found in two different table maps but not the chart is ignored and reported", async () => {
  const both = [starMap(), { ...oneworldMap(), zones: [...oneworldMap().zones, mapZone("Europe", ["FR"])] }];
  const { timeline: written, markdown } = await mapRun(twoMaps({}, both), { curatedZones: { europe: curated({ countries: ["DE"] }) } });
  assert.deepEqual(tableZones(written, "own").europe.countries, ["GB"]);
  assert.deepEqual(tableZones(written, "partners").europe.countries, ["FR"]);
  assert.match(markdown, /- Curated zone europe is only in a table's zone map; ignored\n/);
});

test("the two-run union adds run 2 members within the same-named zone map only", async () => {
  const first = twoMaps({ zones: [zone("North America", ["US"]), zone("Europe", ["GB"])] });
  const second = twoMaps({ zones: [zone("North America", ["US"]), zone("Europe", ["GB"])] }, [starMap(["GB", "FR"]), oneworldMap()]);
  const { timeline: written, markdown } = await mapRuns(first, second);
  assert.deepEqual(tableZones(written, "own").europe.countries, ["FR", "GB"]);
  assert.deepEqual(zonesOf(written).europe.countries, ["GB"]);
  assert.match(markdown, /- Zone europe in zone map star-partners: run 2 added countries FR\n/);
});

test("the union notice stays for a table map zone, since a curated zone never replaces it", async () => {
  const { markdown } = await mapRuns(twoMaps(), twoMaps({}, [starMap(), oneworldMap(["LHR", "LGW"])]), { curatedZones: { london: curated({ airports_include: ["LHR"] }) } });
  assert.match(markdown, /- Zone london in zone map oneworld: run 2 added airports_include LGW\n/);
  assert.match(markdown, /- Curated zone london is only in a table's zone map; ignored\n/);
});

test("the union notice is suppressed for a chart zone a curated zone replaces, not for a table map zone of the same slug", async () => {
  const first = twoMaps({ zones: [zone("North America", ["US"]), zone("Europe", ["GB"])] });
  const second = twoMaps({ zones: [zone("North America", ["US"]), zone("Europe", ["GB", "FR"])] }, [starMap(["GB", "FR"]), oneworldMap()]);
  const { markdown } = await mapRuns(first, second, { curatedZones: { europe: curated({ countries: ["GB"] }) } });
  assert.doesNotMatch(markdown, /- Zone europe: run 2 added/);
  assert.match(markdown, /- Zone europe in zone map star-partners: run 2 added countries FR\n/);
});

test("a curated zone map replaces the named zone in the zone set of the table using that map", async () => {
  const { timeline: written, markdown } = await mapRun(twoMaps(), { curatedZoneMaps: { oneworld: { london: curated({ airports_include: ["lhr", "LGW"], note: "from the PDF" }) } } });
  assert.deepEqual(tableZones(written, "partners").london.airports_include, ["LGW", "LHR"]);
  assert.match(markdown, /- Zone london in zone map oneworld uses curated members from https:\/\/air\.example\/zones: from the PDF\n/);
});

test("a curated zone map applies to every table using that map, and leaves other maps alone", async () => {
  const output = mapped([starMap(), oneworldMap()], [["own", "Star Partners", "Americas", "Europe"], ["partners", "Star Partners", "Europe", "Americas"], ["partners", "Oneworld", "North America", "London"]]);
  const { timeline: written } = await mapRun(output, { curatedZoneMaps: { "star-partners": { europe: curated({ countries: ["FR", "GB"] }) } } });
  const tables = (written?.initial.state as any).tables;
  const europes = tables.filter((t: any) => t.zones?.europe).map((t: any) => t.zones.europe.countries);
  assert.deepEqual(europes, [["FR", "GB"], ["FR", "GB"]]);
  assert.deepEqual(tables.find((t: any) => t.zones?.london).zones.london.airports_include, ["LHR"]);
});

test("a curated zone map the run did not produce is listed to check and changes nothing", async () => {
  const { timeline: plain } = await mapRun(twoMaps());
  const { timeline: written, markdown } = await mapRun(twoMaps(), { curatedZoneMaps: { skyteam: { london: curated({ airports_include: ["LGW"] }) } } });
  assert.deepEqual((written?.initial.state as any).tables, (plain?.initial.state as any).tables);
  assert.match(markdown, /- Curated zone map skyteam not found in this run\n/);
  assert.doesNotMatch(markdown, /uses curated members/);
});

test("a curated zone its zone map lacks is listed and ignored", async () => {
  const { timeline: written, markdown } = await mapRun(twoMaps(), { curatedZoneMaps: { oneworld: { paris: curated({ airports_include: ["CDG"] }) } } });
  assert.equal(tableZones(written, "partners").paris, undefined);
  assert.match(markdown, /- Curated zone paris is not in zone map oneworld; ignored\n/);
});

test("chart-level curated zones apply to the chart only while a curated zone map applies to its map", async () => {
  const output = twoMaps({ zones: [zone("North America", ["US"]), zone("Europe", ["GB"])] });
  const { timeline: written } = await mapRun(output, { curatedZones: { europe: curated({ countries: ["DE"] }) }, curatedZoneMaps: { "star-partners": { europe: curated({ countries: ["FR"] }) } } });
  assert.deepEqual(zonesOf(written).europe.countries, ["DE"]);
  assert.deepEqual(tableZones(written, "own").europe.countries, ["FR"]);
});

test("a curated zone map applies to a map the run found identical to the chart's zones", async () => {
  const output = mapped([starMap()], [["own", "Star Partners", "Americas", "Europe"], ["partners", null, "Americas", "Europe"]], { zones: [zone("Americas", ["US"]), zone("Europe", ["GB"])] });
  const { timeline: written } = await mapRun(output, { curatedZoneMaps: { "star-partners": { europe: curated({ countries: ["FR"] }) } } });
  assert.deepEqual(tableZones(written, "own").europe.countries, ["FR"]);
  assert.equal(tableZones(written, "partners"), undefined);
  assert.deepEqual(zonesOf(written).europe.countries, ["GB"]);
});

test("a curated zone map replaces a catch-all of that map", async () => {
  const rest = { ...mapZone("London", []), rest: true };
  const { timeline: written } = await mapRun(twoMaps({}, [starMap(), { ...oneworldMap(), zones: [mapZone("North America", ["US"]), rest] }]), { curatedZoneMaps: { oneworld: { london: curated({ airports_include: ["LHR"] }) } } });
  assert.deepEqual(tableZones(written, "partners").london, { countries: [], regions: [], regions_exclude: [], airports_include: ["LHR"], airports_exclude: [] });
});

test("curated airports of a zone map missing from the airports table are listed to check", async () => {
  const airports = new Map([["LHR", { iata: "LHR", name: "LHR", country: "GB", region: "GB-ENG", lat: 51, lon: 0 }]]);
  const { markdown } = await mapRun(twoMaps(), { airports, curatedZoneMaps: { oneworld: { london: curated({ airports_include: ["LHR", "XYZ"] }) } } });
  assert.match(markdown, /- Curated zone london in zone map oneworld names unknown airport\(s\) XYZ\n/);
});

test("a curated zone map is applied after the two-run union of the same-named map, which then says nothing for it", async () => {
  const { timeline: written, markdown } = await mapRuns(twoMaps(), twoMaps({}, [starMap(), oneworldMap(["LHR", "LGW"])]), { curatedZoneMaps: { oneworld: { london: curated({ airports_include: ["LCY"] }) } } });
  assert.deepEqual(tableZones(written, "partners").london.airports_include, ["LCY"]);
  assert.doesNotMatch(markdown, /- Zone london in zone map oneworld: run 2 added/);
  assert.match(markdown, /- Zone london in zone map oneworld uses curated members/);
});

const limitedRun = (within: Record<string, unknown>, over: Record<string, unknown> = {}) => {
  const output = twoMaps(over);
  output.tables.push({ ...output.tables[1], within: { zone: null, countries: [], regions: [], airports: [], ...within }, rows: [{ ...output.tables[1].rows[0], prices: { economy: 9000, premium: null, business: 18000, first: "none" } }] });
  return output;
};

test("a table limited to an area is written, validates and shows in the PR", async () => {
  const { timeline: written, markdown } = await mapRun(limitedRun({ countries: ["US", "GB"] }));
  const tables = (written?.initial.state as any).tables;
  assert.deepEqual(tables.map((t: any) => t.within), [undefined, undefined, { countries: ["GB", "US"], regions: [], airports: [] }]);
  assert.equal(issuesOf(written), "");
  assert.match(markdown, /### Partners, one-way, within GB, US\n/);
});

test("a run 2 zone renamed with the same members renames a table's within zone too", async () => {
  const first = limitedRun({ zone: "London" });
  const renamed = { ...oneworldMap(), zones: [mapZone("North America", ["US"]), mapZone("LON", [], ["LHR"])] };
  const second = limitedRun({ zone: "LON" });
  second.zone_maps = [starMap(), renamed];
  second.tables.forEach((t) => {
    if (t.zone_map === "Oneworld") t.rows = t.rows.map((r) => ({ ...r, to: "LON" }));
  });
  const { timeline: written, markdown } = await mapRuns(first, second);
  assert.equal((written?.initial.state as any).tables[2].within, "london");
  assert.match(markdown, /- run 2 zone lon matched run 1 zone london in zone map oneworld\n/);
  assert.doesNotMatch(markdown, /disagree/);
});

test("a run 2 zone map zone renamed with the same members is matched within its map and its rows renamed", async () => {
  const renamed = { ...starMap(), zones: [mapZone("Americas", ["US"]), mapZone("EU", ["GB"])] };
  const second = mapped([renamed, oneworldMap()], [["own", "Star Partners", "Americas", "EU"], ["partners", "Oneworld", "North America", "London"]]);
  const { timeline: written, markdown } = await mapRuns(twoMaps(), second);
  assert.deepEqual(Object.keys(tableZones(written, "own")), ["americas", "europe"]);
  assert.match(markdown, /- run 2 zone eu matched run 1 zone europe in zone map star-partners\n/);
  assert.doesNotMatch(markdown, /disagree|not added/);
});

test("run 2 zone maps and map zones that run 1 lacks are reported and not added", async () => {
  const extra = { ...oneworldMap(), zones: [...oneworldMap().zones, mapZone("Korea", ["KR"])] };
  const second = mapped([starMap(), extra, { name: "SkyTeam", zones: [mapZone("Asia", ["KR"])] }], [["own", "Star Partners", "Americas", "Europe"], ["partners", "Oneworld", "North America", "London"]]);
  const { timeline: written, markdown } = await mapRuns(twoMaps(), second);
  assert.equal(tableZones(written, "partners").korea, undefined);
  assert.match(markdown, /- run 2 also found zone korea in zone map oneworld; not added\n/);
  assert.match(markdown, /- run 2 also found zone map skyteam; not added\n/);
});

test("a run 2 map zone is never unioned into the chart zone of the same slug", async () => {
  const first = twoMaps({ zones: [zone("North America", ["US"]), zone("Europe", ["GB"])] });
  const second = twoMaps({ zones: [zone("North America", ["US"]), zone("Europe", ["GB"])] }, [starMap(["FR"]), oneworldMap()]);
  const { timeline: written } = await mapRuns(first, second);
  assert.deepEqual(zonesOf(written).europe.countries, ["GB"]);
});

test("a limited table dropped in conversion stops the run, naming the program", async () => {
  const output = limitedRun({ zone: "Asia" });
  await assert.rejects(mapRun(output), { message: 'XA Miles: the table limited to zone Asia was dropped (it is limited to zone "Asia", which its zones lack); trips inside it would be priced from the general table' });
});

test("a zone with no members counts the tables limited to it, and the written chart fails validation", async () => {
  const output = limitedRun({ zone: "London" });
  output.zone_maps[1].zones[1].airports_include = [];
  const { timeline: written, markdown } = await mapRun(output);
  assert.match(markdown, /- Zone london in the zone map of .* has no members; 2 rows naming it and 1 table limited to it can never match\n/);
  assert.match(issuesOf(written), /tables\[2\] is limited to zone "london", which has no members/);
});

const limitedToNorthAmerica = (countries: string[]) => {
  const x = extraction({ zones: [zone("North America", countries), zone("Asia 1", ["JP"])] });
  x.tables.push({ ...x.tables[0], within: { zone: "North America", countries: [], regions: [], airports: [] }, rows: [{ ...x.tables[0].rows[0], to: "North America" }] });
  return x;
};
const KEPT_US = "- Zone North America limits a table; no page names US; trips there take that table's price\n";

test("a country no page names stays in a zone that limits a table, listed to check", async () => {
  const { timeline: written, markdown } = await awardRun(limitedToNorthAmerica(["US", "CA"]));
  assert.deepEqual(zonesOf(written)["north-america"].countries, ["CA", "US"]);
  assert.ok(markdown.includes(KEPT_US), markdown);
});

test("a country run 2 adds to a zone that limits a table is kept and listed to check", async () => {
  const { timeline: written, markdown } = await twoRuns(limitedToNorthAmerica(["CA"]), limitedToNorthAmerica(["US", "CA"]));
  assert.deepEqual(zonesOf(written)["north-america"].countries, ["CA", "US"]);
  assert.ok(markdown.includes(KEPT_US), markdown);
});

test("an unknown code in an area stops the run, naming the program", async () => {
  const output = limitedToNorthAmerica(["US", "CA", "UK"]);
  const airports = new Map([["JFK", airport("JFK", "US", "US-NY", 40.6398, -73.7789)]]);
  await assert.rejects(buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(output), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", airports }), {
    message: "Aeroplan: the area of table partners one-way regular within zone north-america lists unknown code(s) UK; fix the chart's area before it can be priced",
  });
});

test("a real country with no airport stays in an area; unnamed, it gets the check line and the run goes on", async () => {
  const airports = new Map([["JFK", airport("JFK", "US", "US-NY", 40.6398, -73.7789)], ["YYZ", airport("YYZ", "CA", "CA-ON", 43.6777, -79.6248)]]);
  const { timeline: written, markdown } = await awardRun(limitedToNorthAmerica(["US", "CA", "MC"]), { airports });
  assert.deepEqual(zonesOf(written)["north-america"].countries, ["CA", "MC", "US"]);
  assert.ok(markdown.includes("- Zone North America limits a table; no page names US, MC; trips there take that table's price\n"), markdown);
});

const catchAllZone = (slug: string) => ({ ...zone(slug, []), rest: true });
const withCatchAll = (asia: string[], over: { limited?: boolean; areaLimited?: boolean } = {}) => {
  const x = extraction({ zones: [zone("North America", ["US", "CA", "MX"]), zone("Asia 1", asia), catchAllZone("Other Destinations")] });
  const base = x.tables[0];
  base.rows.push({ ...base.rows[0], to: "Other Destinations" });
  if (over.areaLimited) x.tables.push({ ...base, carriers: "all", within: { zone: null, countries: ["CA"], regions: [], airports: [] }, rows: [{ ...base.rows[0], from: "North America", to: "Other Destinations" }] });
  if (over.limited) x.tables.push({ ...base, carriers: "all", within: { zone: "Other Destinations", countries: [], regions: [], airports: [] }, rows: [{ ...base.rows[0], from: "Other Destinations", to: "Other Destinations" }] });
  return x;
};

test("a country no page names is excepted from the catch-all, so its trips are unknown rather than priced there", async () => {
  const { timeline: written, markdown } = await awardRun(withCatchAll(["JP"]), { pages: [{ ...pages[0], text: `${pages[0].text} United States` }] });
  assert.deepEqual(zonesOf(written)["other-destinations"], { rest: true, except: ["MX"] });
  assert.match(markdown, /- \*\*other-destinations\*\*: everywhere else, except MX\n/);
  assert.match(markdown, /- MX removed from zone North America: no page names it\n/);
});

test("a named zone with no members drops the catch-all and the rows naming it", async () => {
  const { timeline: written, markdown } = await buildChart({ program: "global/programs/xa-miles", programName: "XA Miles", kind: "award-chart", pages, ask: askReturning(withCatchAll([])), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08" });
  const state = written?.initial.state as any;
  assert.equal(state.zones["other-destinations"], undefined);
  assert.deepEqual(state.tables[0].rows.map((r: any) => [r.from, r.to]), [["asia-1", "north-america"]]);
  assert.match(markdown, /- Zone asia-1 has no members, so the catch-all zone other-destinations was dropped; trips there are unknown\n/);
  assert.deepEqual(validateWrites(writeData(chartWorld()), new Map([[written!.id, written!]])).map((i) => i.message), []);
});

test("a dropped catch-all that limits a table stops the run", async () => {
  await assert.rejects(awardRun(withCatchAll([], { limited: true })), /Aeroplan: zone asia-1 has no members, so the catch-all zone other-destinations cannot be kept, and table all one-way regular within zone other-destinations is limited to it; fix the chart's zones/);
});

test("a table limited to an area that the guard leaves with no rows stops the run", async () => {
  await assert.rejects(awardRun(withCatchAll([], { areaLimited: true })), /Aeroplan: zone asia-1 has no members, so the catch-all zone other-destinations was dropped, and table all one-way regular within CA priced only trips there; fix the chart's zones/);
});

test("a tier table the guard leaves with no rows stops the run while another tier of the same trips remains", async () => {
  const x = withCatchAll([]);
  const [base] = x.tables;
  x.tables = [{ ...base, tier_name: "Saver", tier_rank: 1, rows: [base.rows[1]] }, { ...base, tier_name: "Standard", tier_rank: 2 }];
  await assert.rejects(awardRun(x), { message: "Aeroplan: zone asia-1 has no members, so the catch-all zone other-destinations was dropped, and table partners one-way regular (Saver) priced only trips there while another tier of the same trips remains; fix the chart's zones" });
});

test("a table within one country adds a line to check territories with their own country code", async () => {
  const output = extraction();
  output.tables.push({ ...output.tables[0], within: { same_country: true }, rows: [{ ...output.tables[0].rows[0], from: null, to: null, distance_min: 0, prices: prices(7500, 15000) }] });
  const { timeline: written, markdown } = await awardRun(output);
  assert.deepEqual((written?.initial.state as any).tables.map((t: any) => t.within), [undefined, "same-country"]);
  assert.match(markdown, /- Table partners one-way regular within one country applies within one country; trips to territories with their own country code \(for example US–Puerto Rico\) take the general table; confirm against the source\n/);
});

test("a zone only run 2 found is excepted from run 1's catch-all in the written chart", async () => {
  const first = withCatchAll(["JP"]);
  const second = withCatchAll(["JP"]);
  second.zones.push(zone("India", ["IN"]));
  const namingIndia = [{ ...pages[0], text: `${pages[0].text} United States, India` }];
  const { timeline: written, markdown } = await buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages: namingIndia, ask: askSequence([first, second]), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", runs: 2 });
  assert.deepEqual(zonesOf(written)["other-destinations"].except, ["IN", "MX"]);
  assert.match(markdown, /- run 2 also found zone india; not added, so the catch-all zone other-destinations excepts IN and trips there are unknown\n/);
});
