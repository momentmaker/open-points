import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SCHEMA_BASE } from "./schema.js";
import { airportsFile, awardChartState, chartWorld, event, hotelChartState, ruleState, smallWorld, source, TEST_AIRPORTS, tieredChartState, timeline, tl, writeData } from "./test-fixtures.js";
import { validate } from "./validate.js";

const CARD = "us/cards/test-bank/test-card";

function messages(world: Record<string, unknown>, raw: Record<string, string> = {}): string {
  return validate(writeData(world, raw))
    .map((i) => `${i.file}: ${i.message}`)
    .join("\n");
}

test("the small world validates cleanly", () => {
  assert.deepEqual(validate(writeData(smallWorld())), []);
});

test("a file that is not in canonical format is reported", () => {
  const world = smallWorld();
  const text = JSON.stringify(world["global/carriers/xb"]);
  delete world["global/carriers/xb"];
  assert.match(messages(world, { "global/carriers/xb.json": text }), /xb\.json: not in canonical format/);
});

test("a schema problem is reported with its location", () => {
  const world = smallWorld();
  delete tl(world, CARD).initial.state.network;
  assert.match(messages(world), /schema: \/initial\/state must have required property 'network'/);
});

test("a missing history event is reported with the event key", () => {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("fee-up", "2021-01-01", [{ op: "set", path: "/annual_fee/amount", from: 55000, to: 79500 }]),
  ];
  assert.match(messages(world), /replay \(new\): event "fee-up": .*an earlier event may be missing/);
});

test("a state that becomes invalid after replay is reported", () => {
  const world = smallWorld();
  tl(world, CARD).events = [event("bad", "2021-01-01", [{ op: "set", path: "/network", from: "visa", to: "unknown-network" }])];
  assert.match(messages(world), /state after event "bad" \(new\): \/network/);
});

test("integrity problems are included", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.issuer = "us/issuers/nobody";
  assert.match(messages(world), /no such issuer/);
});

test("a US card's money in a currency other than USD is reported", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.annual_fee.currency = "IHG";
  assert.match(messages(world), /annual_fee currency "IHG" is not USD/);
});

test("a schema-invalid file is reported without crashing later checks", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.earn = "oops";
  const issues = validate(writeData(world));
  assert.ok(issues.some((i) => i.file === "data/us/cards/test-bank/test-card.json" && i.message.startsWith("schema:")));
});

test("a missing data directory is reported", () => {
  assert.deepEqual(validate("/nonexistent/open-points/data"), [
    { file: "/nonexistent/open-points/data", message: "data directory not found" },
  ]);
});

test("impossible dates outside effective are reported", () => {
  const world = smallWorld();
  tl(world, CARD).initial.sources = [source({ accessed: "2023-02-30" })];
  tl(world, CARD).events = [
    event("fx", "2021-01-01", [{ op: "set", path: "/fx_fee_bps", from: 0, to: 300 }], { announced: "2020-13" }),
  ];
  const text = messages(world);
  assert.match(text, /accessed "2023-02-30" is not a real date/);
  assert.match(text, /announced "2020-13" is not a real date/);
});

test("a transfer bonus that ends before it starts is reported", () => {
  const world = smallWorld();
  world["us/transfer-bonuses/2026-test"] = {
    $schema: `${SCHEMA_BASE}transfer-bonus.schema.json`,
    id: "us/transfer-bonuses/2026-test",
    transfer: "us/transfers/test-points/xa-miles",
    percent: 30,
    start: "2026-03-01",
    end: "2026-02-01",
    targeted: false,
    sources: [source()],
  };
  assert.match(messages(world), /ends before it starts/);
});

test("one broken file does not make references to it look missing", () => {
  const world = smallWorld();
  tl(world, "us/programs/test-points").initial.state.pooling = "everyone";
  const files = new Set(validate(writeData(world)).map((i) => i.file));
  assert.deepEqual([...files], ["data/us/programs/test-points.json"]);
});

test("an invalid state in the middle of a history is reported even if a later event repairs it", () => {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("drop", "2021-01-01", [{ op: "remove", path: "/network", from: "visa" }]),
    event("restore", "2022-01-01", [{ op: "add", path: "/network", to: "visa" }]),
  ];
  assert.match(messages(world), /state after event "drop" \(new\): .*must have required property 'network'/);
});

test("a missing reference in the middle of a history is reported", () => {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("moved", "2021-01-01", [{ op: "set", path: "/program", from: "us/programs/test-points", to: "us/programs/gone" }]),
    event("back", "2022-01-01", [{ op: "set", path: "/program", from: "us/programs/gone", to: "us/programs/test-points" }]),
  ];
  assert.match(messages(world), /no such program/);
});

test("a coarse window that can still be pending after a later event on the same field is reported", () => {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("year", "2021", [{ op: "set", path: "/annual_fee/amount", from: 9500, to: 15000 }]),
    event("march", "2021-03-01", [{ op: "set", path: "/annual_fee/amount", from: 15000, to: 20000 }]),
  ];
  assert.match(messages(world), /event "year" .*event "march" .*\/annual_fee\/amount/);
});

test("a rule file in data/us/rules/ is loaded and validated like other timelines", () => {
  const world = smallWorld();
  world["us/rules/test-bank/five-24"] = timeline("rule", "us/rules/test-bank/five-24", ruleState());
  assert.deepEqual(validate(writeData(world)), []);
  world["us/rules/test-bank/five-24"] = timeline("rule", "us/rules/test-bank/five-24", ruleState({ effect: "maybe" }));
  assert.match(validate(writeData(world)).map((i) => i.message).join("\n"), /effect/);
});

test("the airports table must be sorted by code with each code once", () => {
  const world = smallWorld();
  world["global/geo/airports"] = airportsFile();
  assert.deepEqual(validate(writeData(world)), []);
  world["global/geo/airports"] = airportsFile([TEST_AIRPORTS[1], TEST_AIRPORTS[0]]);
  assert.match(validate(writeData(world)).map((i) => i.message).join("\n"), /sorted/);
  world["global/geo/airports"] = airportsFile([TEST_AIRPORTS[0], TEST_AIRPORTS[0]]);
  assert.match(validate(writeData(world)).map((i) => i.message).join("\n"), /more than once/);
});

test("chart files in data/global/award-charts and hotel-charts load and validate", () => {
  assert.deepEqual(validate(writeData(chartWorld())), []);
  const world = chartWorld();
  world["global/award-charts/xa-miles"] = timeline("award-chart", "global/award-charts/xa-miles", awardChartState({ pricing: "maybe" }));
  assert.match(validate(writeData(world)).map((i) => i.message).join("\n"), /pricing/);
});

const AWARD = "global/award-charts/xa-miles";
const messagesFor = (world: Record<string, unknown>) => validate(writeData(world)).map((i) => i.message).join("\n");
const withChart = (state: Record<string, unknown>) => {
  const world = chartWorld();
  world[AWARD] = timeline("award-chart", AWARD, state);
  return world;
};
const chartRows = () => structuredClone(awardChartState().tables) as any[];

test("a chart's program must match its id and have the right type", () => {
  assert.match(messagesFor(withChart(awardChartState({ program: "global/programs/xc-miles" }))), /does not match/);
  const world = chartWorld();
  world["global/hotel-charts/xa-miles"] = timeline("hotel-chart", "global/hotel-charts/xa-miles", hotelChartState({ program: "global/programs/xa-miles" }));
  assert.match(messagesFor(world), /needs a hotel program/);
});

test("carrier ids in tables and surcharges must exist", () => {
  const tables = chartRows();
  tables[1].carriers = { carriers: ["global/carriers/zz"] };
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[1\]\.carriers\[0\] → "global\/carriers\/zz": no such carrier/);
  assert.match(messagesFor(withChart(awardChartState({ surcharges: { default: null, by_carrier: { "global/carriers/zz": { level: "high", typical_usd: null } } } }))), /no such carrier/);
});

test("dynamic carrier ids must exist", () => {
  assert.match(messagesFor(withChart(awardChartState({ dynamic_carriers: ["global/carriers/zz"] }))), /dynamic_carriers\[0\] → "global\/carriers\/zz": no such carrier/);
  assert.equal(messagesFor(withChart(awardChartState({ dynamic_carriers: ["global/carriers/xb"] }))), "");
});

test("rows must name zones the chart defines, and seasons it lists", () => {
  const tables = chartRows();
  tables[0].rows[2].to = "europe";
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /names zone "europe", which is not in zones/);
  const seasonal = chartRows();
  seasonal[0].season = "peak";
  assert.match(messagesFor(withChart(awardChartState({ tables: seasonal }))), /season "peak", which is not in seasons/);
});

test("overlapping distance bands for the same pair fail; reverse one-way rows don't", () => {
  const tables = chartRows();
  tables[0].rows[1].distance = { min: 5000, max: null };
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /same distances/);
  const reversed = chartRows();
  reversed[0].rows.push({ ...reversed[0].rows[2], from: "hawaii", to: "home", symmetric: false });
  assert.match(messagesFor(withChart(awardChartState({ tables: reversed }))), /same distances/);
  const oneWays = chartRows();
  oneWays[1].rows = [
    { ...oneWays[1].rows[0], symmetric: false },
    { ...oneWays[1].rows[0], from: "asia", to: "home", symmetric: false },
  ];
  assert.deepEqual(validate(writeData(withChart(awardChartState({ tables: oneWays })))), []);
});

const distanceOnlyTable = () => ({
  carriers: "all",
  trip: "one-way",
  season: null,
  rows: [
    { from: null, to: null, symmetric: true, distance: { min: 0, max: 2000 }, prices: { economy: 10000, premium: null, business: 20000, first: "none" } },
    { from: null, to: null, symmetric: true, distance: { min: 2000, max: null }, prices: { economy: 20000, premium: null, business: 40000, first: "none" } },
  ],
});

test("a zoned chart may carry a separate distance-only table", () => {
  const tables = chartRows();
  tables[0].carriers = "own";
  tables[1].carriers = { carriers: ["global/carriers/xa"] };
  tables.push({ ...distanceOnlyTable(), carriers: "partners" });
  assert.equal(messagesFor(withChart(awardChartState({ tables }))), "");
});

test("a table mixing distance-only and zone rows fails", () => {
  const tables = chartRows();
  tables[0].rows.push(distanceOnlyTable().rows[0]);
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[0\] mixes zone rows and distance-only rows; split them/);
});

test("a row with exactly one null zone fails in a zoned chart", () => {
  const tables = chartRows();
  tables[0].rows[2].to = null;
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /names zone "null"/);
});

test("overlapping distance-only bands fail", () => {
  const tables = chartRows();
  const extra = distanceOnlyTable();
  extra.rows[1].distance = { min: 1500, max: null };
  tables.push({ ...extra, carriers: "partners" });
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /same distances/);
});

test("a zone table and a distance-only table for the same carriers fail", () => {
  const clash = /tables\[(\d)\] and tables\[(\d)\] price the same carriers by zone and by distance; keep one/;
  const partners = chartRows();
  partners.push({ ...distanceOnlyTable(), carriers: "all" });
  assert.match(messagesFor(withChart(awardChartState({ tables: partners }))), clash);
  const own = chartRows();
  own.splice(0, 1);
  own.push({ ...distanceOnlyTable(), carriers: "all" });
  assert.match(messagesFor(withChart(awardChartState({ tables: own }))), clash);
  const listed = chartRows();
  listed.push({ ...distanceOnlyTable(), carriers: { carriers: ["global/carriers/xb"] } });
  assert.match(messagesFor(withChart(awardChartState({ tables: listed }))), clash);
});

test("a partners distance-only table beside an own zone table is valid", () => {
  const tables = chartRows();
  tables.splice(0, 1);
  tables.push({ ...distanceOnlyTable(), carriers: "partners" });
  assert.equal(messagesFor(withChart(awardChartState({ tables }))), "");
});

test("a null/null row with no band is not reported as a mix", () => {
  const tables = chartRows();
  tables[0].rows = [distanceOnlyTable().rows[0], { ...distanceOnlyTable().rows[1], distance: null }];
  const messages = messagesFor(withChart(awardChartState({ tables })));
  assert.match(messages, /names zone "null"/);
  assert.doesNotMatch(messages, /mixes/);
});

test("an airport in two zones of one chart fails, naming the zones and the airport", () => {
  const state = awardChartState();
  (state.zones as any).home.regions_exclude = [];
  assert.match(messagesFor(withChart(state)), /zones "hawaii" and "home" both contain HNL/);
});

test("a season that ends before it starts fails", () => {
  const tables = chartRows();
  tables[0].season = "peak";
  assert.match(messagesFor(withChart(awardChartState({ tables, seasons: { peak: [{ start: "2027-04-06", end: "2027-03-14" }] } }))), /ends before it starts/);
});

test("a recurring season may wrap the year end; an impossible month and day fails", () => {
  const tables = chartRows();
  tables[0].season = "winter";
  assert.equal(messagesFor(withChart(awardChartState({ tables, seasons: { winter: [{ start: "12-15", end: "01-05", recurring: true }] } }))), "");
  assert.match(messagesFor(withChart(awardChartState({ tables, seasons: { winter: [{ start: "02-30", end: "03-14", recurring: true }] } }))), /02-30/);
});

test("a recurring range with full dates, or a full range with month and day, fails the schema", () => {
  const tables = chartRows();
  tables[0].season = "winter";
  assert.notEqual(messagesFor(withChart(awardChartState({ tables, seasons: { winter: [{ start: "2027-01-10", end: "2027-03-14", recurring: true }] } }))), "");
  assert.notEqual(messagesFor(withChart(awardChartState({ tables, seasons: { winter: [{ start: "01-10", end: "03-14" }] } }))), "");
  assert.notEqual(messagesFor(withChart(awardChartState({ tables, seasons: { winter: [{ start: "13-10", end: "03-14", recurring: true }] } }))), "");
});

test("two tables with the same carriers, trip and season fail", () => {
  const tables = chartRows();
  tables.push({ ...tables[0], rows: [tables[0].rows[3]] });
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[0\] and tables\[2\] have the same carriers, trip and season; merge them/);
});

test("tables differing only by distance basis are not told to merge", () => {
  const tables = chartRows();
  tables.push({ ...tables[0], distance_basis: "segment", rows: [tables[0].rows[3]] } as (typeof tables)[number]);
  assert.doesNotMatch(messagesFor(withChart(awardChartState({ tables, distance_basis: "trip" }))), /merge them/);
});

test("a table stating the chart's own distance basis still merges with one that inherits it", () => {
  const tables = chartRows();
  tables.push({ ...tables[0], distance_basis: "trip", rows: [tables[0].rows[3]] } as (typeof tables)[number]);
  assert.match(messagesFor(withChart(awardChartState({ tables, distance_basis: "trip" }))), /tables\[0\] and tables\[2\] have the same carriers, trip and season; merge them/);
});

test("a zoned chart whose program is not in the dataset is reported, not thrown", () => {
  const tables = chartRows();
  tables.push({ ...distanceOnlyTable(), carriers: "partners" });
  const world = withChart(awardChartState({ program: "global/programs/xa-miles", tables }));
  delete world["global/programs/xa-miles"];
  let messages = "";
  assert.doesNotThrow(() => { messages = messagesFor(world); });
  assert.match(messages, /no such program/);
});

test("a listed distance-only table clashes with an own zone table only when it lists the operator", () => {
  const clash = /price the same carriers by zone and by distance/;
  const withListed = (carriers: string[]) => {
    const tables = chartRows();
    tables.splice(1, 1);
    tables[0].carriers = "own";
    tables.push({ ...distanceOnlyTable(), carriers: { carriers } });
    return messagesFor(withChart(awardChartState({ tables })));
  };
  assert.match(withListed(["global/carriers/xa"]), clash);
  assert.doesNotMatch(withListed(["global/carriers/xb"]), clash);
});

const zoneOf = (countries: string[], airports: string[] = []) => ({ countries, regions: [], regions_exclude: [], airports_include: airports, airports_exclude: [] });
const zoneRow = (from: string, to: string) => ({ from, to, symmetric: true, distance: null, prices: { economy: 10000, premium: null, business: 20000, first: "none" } });
const twoZoneMaps = () => [
  { carriers: "own", trip: "one-way", season: null, zones: { home: zoneOf(["US"]), europe: zoneOf(["GB", "ES"]) }, rows: [zoneRow("home", "europe")] },
  { carriers: "partners", trip: "one-way", season: null, zones: { americas: zoneOf(["US"]), london: zoneOf([], ["LHR"]) }, rows: [zoneRow("americas", "london")] },
];

test("two tables whose own zone maps both list LHR validate", () => {
  assert.equal(messagesFor(withChart(awardChartState({ tables: twoZoneMaps() }))), "");
  assert.equal(messagesFor(withChart(awardChartState({ zones: null, tables: twoZoneMaps() }))), "");
});

test("a table zone map listing LHR in two of its zones fails, naming the table", () => {
  const tables = twoZoneMaps();
  (tables[0].zones as any).london = zoneOf([], ["LHR"]);
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[0\] zones "europe" and "london" both contain LHR/);
});

test("tables sharing one zone map report its overlap once", () => {
  const tables = twoZoneMaps();
  (tables[0].zones as any).london = zoneOf([], ["LHR"]);
  tables[1] = { ...structuredClone(tables[0]), carriers: "partners" };
  const messages = messagesFor(withChart(awardChartState({ tables })));
  assert.match(messages, /tables\[0\], tables\[1\] zones "europe" and "london" both contain LHR/);
  assert.equal(messages.split("\n").filter((m) => m.includes("both contain")).length, 1);
});

test("a row in a table with its own zones must name one of them, not a chart zone", () => {
  const tables = twoZoneMaps();
  tables[1].rows.push(zoneRow("home", "asia"));
  const messages = messagesFor(withChart(awardChartState({ tables })));
  assert.match(messages, /tables\[1\]\.rows\[1\] names zone "home", which is not in the table's zones/);
  assert.match(messages, /tables\[1\]\.rows\[1\] names zone "asia", which is not in the table's zones/);
});

test("a table with its own zones may not mix distance-only and zone rows", () => {
  const tables = twoZoneMaps();
  (tables[1].rows as any[]).push(distanceOnlyTable().rows[0]);
  assert.match(messagesFor(withChart(awardChartState({ zones: null, tables }))), /tables\[1\] mixes zone rows and distance-only rows; split them/);
});

test("a distance-only table clashes with a zone table that uses its own zones, even on a chart without zones", () => {
  const tables = [twoZoneMaps()[1], { ...distanceOnlyTable(), carriers: "partners" }];
  assert.match(messagesFor(withChart(awardChartState({ zones: null, tables }))), /tables\[0\] and tables\[1\] price the same carriers by zone and by distance; keep one/);
});

const NORTH_AMERICA = { countries: ["CA", "US"], regions: [], airports: [] };

test("a limited table beside a general one for the same carriers, trip and season is valid", () => {
  const tables = chartRows();
  tables.push({ ...structuredClone(tables[0]), within: NORTH_AMERICA, rows: [tables[0].rows[2]] });
  tables.push({ ...structuredClone(tables[0]), within: "home", rows: [tables[0].rows[2]] });
  assert.equal(messagesFor(withChart(awardChartState({ tables }))), "");
});

test("two tables limited to the same area with the same carriers, trip and season fail", () => {
  const tables = chartRows();
  tables.push({ ...structuredClone(tables[0]), within: NORTH_AMERICA, rows: [tables[0].rows[2]] });
  tables.push({ ...structuredClone(tables[0]), within: { airports: [], regions: [], countries: ["CA", "US"] }, rows: [tables[0].rows[3]] });
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[2\] and tables\[3\] have the same carriers, trip and season; merge them/);
});

test("tables with the same carriers, trip and season on different zone maps say so", () => {
  const tables = twoZoneMaps();
  tables[1].carriers = "own";
  const messages = messagesFor(withChart(awardChartState({ tables })));
  assert.match(messages, /tables\[0\] and tables\[1\] use different zone maps; one carrier set can use one zone map per trip and season/);
  assert.doesNotMatch(messages, /merge them/);
});

test("a table limited to a zone must name a zone of its own zone set", () => {
  const tables = twoZoneMaps();
  (tables[1] as any).within = "home";
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[1\] is limited to zone "home", which is not in the table's zones/);
  (tables[1] as any).within = "americas";
  assert.equal(messagesFor(withChart(awardChartState({ tables }))), "");
  const chartTables = chartRows();
  chartTables[0].within = "europe";
  assert.match(messagesFor(withChart(awardChartState({ tables: chartTables }))), /tables\[0\] is limited to zone "europe", which is not in zones/);
  const noZones = [{ ...distanceOnlyTable(), within: "home" }];
  assert.match(messagesFor(withChart(awardChartState({ zones: null, tables: noZones }))), /tables\[0\] is limited to zone "home" but the chart has no zones/);
});

test("a limited distance table clashes only with a zone table limited to the same area", () => {
  const clash = /price the same carriers by zone and by distance; keep one/;
  const tables = chartRows();
  tables.push({ ...distanceOnlyTable(), carriers: "partners", within: NORTH_AMERICA });
  assert.doesNotMatch(messagesFor(withChart(awardChartState({ tables }))), clash);
  const same = chartRows();
  same[0].within = NORTH_AMERICA;
  same.push({ ...distanceOnlyTable(), carriers: "partners", within: { ...NORTH_AMERICA } });
  assert.match(messagesFor(withChart(awardChartState({ tables: same }))), clash);
});

test("a table limited to a zone with no members fails", () => {
  const tables = twoZoneMaps();
  (tables[1].zones as any).americas = zoneOf([]);
  (tables[1] as any).within = "americas";
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[1\] is limited to zone "americas", which has no members/);
});

test("areas listing the same codes in another order are the same area", () => {
  const clash = /price the same carriers by zone and by distance; keep one/;
  const tables = chartRows();
  tables[0].within = { countries: ["US", "CA"], regions: [], airports: [] };
  tables.push({ ...distanceOnlyTable(), carriers: "partners", within: NORTH_AMERICA });
  assert.match(messagesFor(withChart(awardChartState({ tables }))), clash);
  const twice = chartRows();
  twice.push({ ...structuredClone(twice[0]), within: { countries: ["US", "CA"], regions: [], airports: [] }, rows: [twice[0].rows[2]] });
  twice.push({ ...structuredClone(twice[0]), within: NORTH_AMERICA, rows: [twice[0].rows[3]] });
  assert.match(messagesFor(withChart(awardChartState({ tables: twice }))), /tables\[2\] and tables\[3\] have the same carriers, trip and season; merge them/);
});

const tieredTables = () => structuredClone(tieredChartState().tables) as any[];

test("promotion and standard tier tables pricing the same routes validate", () => {
  assert.equal(messagesFor(withChart(tieredChartState())), "");
});

test("a tiered and an untiered table for the same trips fail", () => {
  const tables = tieredTables();
  delete tables[1].tier;
  const messages = messagesFor(withChart(awardChartState({ tables })));
  assert.match(messages, /tables\[0\] and tables\[1\] match the same trips; give both a tier or neither/);
  assert.doesNotMatch(messages, /merge them/);
});

test("two tier tables for the same trips with the same rank fail", () => {
  const tables = tieredTables();
  tables[0].tier.rank = 1;
  const messages = messagesFor(withChart(awardChartState({ tables })));
  assert.match(messages, /tables\[0\] and tables\[1\] match the same trips and both have tier rank 1/);
  assert.doesNotMatch(messages, /merge them/);
});

test("tier tables for the same trips must share one zone map", () => {
  const tables = twoZoneMaps().map((table, rank) => ({ ...table, carriers: "own", tier: { name: `Tier ${rank + 1}`, rank: rank + 1 } }));
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[0\] and tables\[1\] use different zone maps/);
});

test("a distance-only tier table clashes only with a zone table of the same tier rank", () => {
  const clash = /price the same carriers by zone and by distance; keep one/;
  const tables = tieredTables();
  tables.push({ ...distanceOnlyTable(), carriers: "partners", tier: { name: "Award Ticket", rank: 2 } });
  assert.match(messagesFor(withChart(awardChartState({ tables }))), clash);
  const otherRank = tieredTables();
  otherRank.splice(0, 1);
  otherRank.push({ ...distanceOnlyTable(), carriers: "partners", tier: { name: "Award Ticket", rank: 2 } });
  assert.doesNotMatch(messagesFor(withChart(awardChartState({ tables: otherRank }))), clash);
});

const catchAll = (except: string[] = []) => ({ rest: true, except });

test("a chart with one catch-all zone validates; its airports do not count as overlapping", () => {
  const state = awardChartState();
  (state.zones as any).elsewhere = catchAll(["CU"]);
  (state.tables as any)[0].rows.push(zoneRow("home", "elsewhere"));
  assert.equal(messagesFor(withChart(state)), "");
});

test("a zone set with two catch-all zones fails", () => {
  const state = awardChartState();
  Object.assign(state.zones as any, { elsewhere: catchAll(), others: catchAll() });
  assert.match(messagesFor(withChart(state)), /zones "elsewhere" and "others" are both catch-all zones; keep one/);
  const tables = twoZoneMaps();
  Object.assign(tables[1].zones as any, { elsewhere: catchAll(), others: catchAll() });
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[1\] zones "elsewhere" and "others" are both catch-all zones; keep one/);
});

test("a catch-all zone with members fails", () => {
  const state = awardChartState();
  (state.zones as any).elsewhere = { ...catchAll(), countries: ["GB"] };
  assert.notEqual(messagesFor(withChart(state)), "");
});

test("a catch-all zone excepting a code that is not an ISO country fails", () => {
  const state = awardChartState();
  (state.zones as any).elsewhere = catchAll(["UK"]);
  assert.match(messagesFor(withChart(state)), /catch-all zone "elsewhere" excepts UK, which is not an ISO 3166-1 country code; if a named zone listed it, fix the code there, since the country meant falls to the catch-all/);
});

test("a named zone listing a code that is not an ISO country fails when its set has a catch-all", () => {
  const state = awardChartState();
  Object.assign(state.zones as any, { elsewhere: catchAll(), europe: { ...zoneOf(["ES", "UK"]), regions: ["XX-01"] } });
  assert.match(messagesFor(withChart(state)), /zone "europe" lists UK, XX-01, which name no ISO 3166-1 country; the country meant would be priced from catch-all zone "elsewhere"/);
});

test("a named zone listing a region no airport has fails when its set has a catch-all", () => {
  const state = awardChartState();
  Object.assign(state.zones as any, { elsewhere: catchAll(), europe: { ...zoneOf(["ES"]), regions: ["GB-LND"] } });
  assert.match(messagesFor(withChart(state)), /zone "europe" lists GB-LND, which no airport in the airports table has; its airports would be priced from catch-all zone "elsewhere"/);
  (state.zones as any).europe.regions = ["GB-ENG"];
  assert.equal(messagesFor(withChart(state)), "");
});

test("a named zone listing a code that is not an ISO country passes when its set has no catch-all", () => {
  const state = awardChartState();
  (state.zones as any).europe = zoneOf(["ES", "UK"]);
  assert.equal(messagesFor(withChart(state)), "");
});

test("a table may be limited to the catch-all zone, which has members implicitly", () => {
  const state = awardChartState();
  (state.zones as any).elsewhere = catchAll();
  (state.tables as any).push({ carriers: "partners", trip: "one-way", season: null, within: "elsewhere", rows: [zoneRow("elsewhere", "elsewhere")] });
  assert.equal(messagesFor(withChart(state)), "");
});

const sameCountryTable = (over: Record<string, unknown> = {}) => ({ ...distanceOnlyTable(), carriers: "partners", within: "same-country", ...over });

test("a same-country table beside a zone table for the same carriers validates", () => {
  const tables = chartRows();
  tables.push(sameCountryTable());
  assert.equal(messagesFor(withChart(awardChartState({ tables }))), "");
  assert.equal(messagesFor(withChart(awardChartState({ zones: null, tables: [distanceOnlyTable(), sameCountryTable()] }))), "");
});

test("a same-country table may carry its own zones, a catch-all among them", () => {
  const zones = { "group-1": zoneOf(["CN"]), "group-2": catchAll() };
  const tables = chartRows();
  tables.push(sameCountryTable({ zones, rows: [zoneRow("group-1", "group-1"), zoneRow("group-2", "group-2")] }));
  assert.equal(messagesFor(withChart(awardChartState({ tables }))), "");
});

test("a same-country distance table clashes only with a same-country zone table", () => {
  const clash = /tables\[0\] and tables\[2\] price the same carriers by zone and by distance; keep one/;
  const tables = chartRows();
  tables.push(sameCountryTable());
  tables[0].within = "same-country";
  assert.match(messagesFor(withChart(awardChartState({ tables }))), clash);
});

test("a zone named same-country fails, in the chart's zones or a table's", () => {
  const state = awardChartState();
  (state.zones as any)["same-country"] = zoneOf(["GB"]);
  assert.match(messagesFor(withChart(state)), /zone "same-country" has the name same-country tables use; rename it/);
  const tables = twoZoneMaps();
  (tables[1].zones as any)["same-country"] = zoneOf(["GB"]);
  assert.match(messagesFor(withChart(awardChartState({ tables }))), /tables\[1\] zone "same-country" has the name same-country tables use; rename it/);
});

test("a redirect to a missing entity is reported against redirects.json", () => {
  const dataDir = writeData(smallWorld());
  writeFileSync(join(dirname(dataDir), "redirects.json"), '{\n  "global/carriers/old": "global/carriers/nowhere"\n}\n');
  const found = validate(dataDir).map((i) => `${i.file}: ${i.message}`);
  assert.match(found.join("\n"), /redirects\.json: .*"global\/carriers\/nowhere" is not an existing entity id/);
});

test("a missing redirects.json is reported", () => {
  const dataDir = writeData(smallWorld());
  rmSync(join(dirname(dataDir), "redirects.json"));
  assert.deepEqual(validate(dataDir), [{ file: "redirects.json", message: "redirects.json is missing" }]);
});

test("a redirects.json with invalid JSON is reported", () => {
  const dataDir = writeData(smallWorld());
  writeFileSync(join(dirname(dataDir), "redirects.json"), "{");
  assert.match(messages0(dataDir), /^redirects\.json: (?!redirects\.json)\S/);
});

function messages0(dataDir: string): string {
  return validate(dataDir).map((i) => `${i.file}: ${i.message}`).join("\n");
}

test("an announced transfer recorded before it starts is valid, with the event that makes it active dated ahead", () => {
  const world = smallWorld();
  const transfer = tl(world, "us/transfers/test-points/xa-miles");
  transfer.initial.effective = "2026-12-10";
  transfer.initial.state.status = "announced";
  transfer.events = [event("2027-01-starts", "2027-01-15", [{ op: "set", path: "/status", from: "announced", to: "active" }])];
  assert.deepEqual(validate(writeData(world), { today: "2026-12-12" }), []);
});

test("an initial state that starts after the run's today is reported, and the same file passes once that day comes", () => {
  const world = smallWorld();
  tl(world, "global/programs/xa-miles").initial.effective = "2026-12-13";
  const dir = writeData(world);
  assert.match(validate(dir, { today: "2026-12-12" }).map((i) => i.message).join("\n"), /initial: effective "2026-12-13" ends after today \(2026-12-12\)/);
  assert.deepEqual(validate(dir, { today: "2026-12-13" }), []);
});
