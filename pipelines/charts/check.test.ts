import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAwardPrices, checkDisagreements, checkHotelPrices, checkZones, chartSources, countryNames, statesPrice } from "./check.js";
import { extraction } from "./fixtures.js";

test("a price is found in its common written forms, not inside a bigger number", () => {
  assert.equal(statesPrice("Business: 75,000 miles", 75000), true);
  assert.equal(statesPrice("Business 75000", 75000), true);
  assert.equal(statesPrice("from 75k points", 75000), true);
  assert.equal(statesPrice("only 7.5K each way", 7500), true);
  assert.equal(statesPrice("costs 175,000 miles", 75000), false);
  assert.equal(statesPrice("costs 75,0001", 75000), false);
});

test("prices not stated on their page become null and are listed", () => {
  const { extraction: checked, unfound } = checkAwardPrices(extraction(), ["Economy 35,000 only"]);
  assert.equal(checked.tables[0].rows[0].prices.business, null);
  assert.equal(checked.tables[0].rows[0].prices.economy, 35000);
  assert.deepEqual(unfound, [{ where: "tables[0] North America → Asia 1", cell: { table: 0, row: 0 }, cabin: "business", price: 75000, page: 0 }]);
});

test("hotel prices are checked the same way", () => {
  const x = { pricing: "chart" as const, categories: [{ category: "1", prices: [{ season: "standard", points: 5000 }, { season: "peak", points: 6500 }], page: 0 }], dynamic_floor: null, dynamic_cap: null, notes: { free_night: null, other: null }, effective: null, effective_future: null, quotes: [] };
  const { extraction: checked, unfound } = checkHotelPrices(x, ["Category 1: 5,000 points"]);
  assert.deepEqual(checked.categories[0].prices, [{ season: "standard", points: 5000 }, { season: "peak", points: null }]);
  assert.equal(unfound.length, 1);
});

test("a country is kept only if a page names it, by English name or common alias", () => {
  assert.ok(countryNames("US").includes("United States"));
  assert.ok(countryNames("GB").includes("UK"));
  const { extraction: checked, removed } = checkZones(extraction(), ["Flights from the USA to Japan"]);
  assert.deepEqual(checked.zones[0].countries, ["us"]);
  assert.deepEqual(removed, [{ zone: "North America", country: "CA" }]);
});

test("disagreements are kept only when both prices appear on their pages", () => {
  const x = extraction({
    disagreements: [
      { from: "North America", to: "Asia 1", cabin: "business", official: 75000, official_page: 0, other: 70000, other_page: 1 },
      { from: "North America", to: "Asia 1", cabin: "economy", official: 35000, official_page: 0, other: 30000, other_page: 1 },
    ],
  });
  assert.deepEqual(checkDisagreements(x, ["75,000 and 35,000", "70,000"]).map((d) => d.cabin), ["business"]);
});

test("official pages with a verified quote are primary; blogs are secondary without quotes", () => {
  const pages = [
    { url: "https://air.example/chart", kind: "official-page" as const, render: false, text: "Business class 75,000 miles" },
    { url: "https://blog.example/aeroplan", kind: "blog" as const, render: false, text: "Aeroplan business is 75,000" },
    { url: "https://air.example/other", kind: "official-page" as const, render: false, text: "Something else" },
  ];
  const sources = chartSources([0, 1, 2], [{ page: 0, quote: "Business class 75,000 miles" }, { page: 2, quote: "not on the page" }], pages, "2026-12-08");
  assert.deepEqual(sources.map((s) => [s.url, s.type, s.kind, s.quote]), [
    ["https://air.example/chart", "primary", "official-page", "Business class 75,000 miles"],
    ["https://blog.example/aeroplan", "secondary", "blog", null],
    ["https://air.example/other", "secondary", "official-page", null],
  ]);
});

test("a quote over 200 characters is cut at the last whitespace and stays a verified prefix", () => {
  const long = Array.from({ length: 50 }, (_, i) => `word${i}`).join(" ").slice(0, 300);
  const pages = [{ url: "https://air.example/chart", kind: "official-page" as const, render: false, text: `intro ${long} outro` }];
  const [source] = chartSources([0], [{ page: 0, quote: `  ${long}  ` }], pages, "2026-12-08");
  assert.equal(source.type, "primary");
  assert.ok(source.quote !== null && source.quote.length <= 200 && source.quote.length > 150);
  assert.ok(long.startsWith(source.quote ?? ""));
  assert.ok(!/\s$/.test(source.quote ?? ""));
});

test("an empty or tiny quote never makes an official page primary", () => {
  const pages = [
    { url: "https://air.example/a", kind: "official-page" as const, render: false, text: "Business class 75,000 miles" },
    { url: "https://air.example/b", kind: "official-page" as const, render: false, text: "Business class 75,000 miles" },
  ];
  const sources = chartSources([0, 1], [{ page: 0, quote: "" }, { page: 1, quote: "e" }], pages, "2026-12-08");
  assert.deepEqual(sources.map((s) => [s.type, s.quote]), [["secondary", null], ["secondary", null]]);
});

test("country names match across '&'/'and', 'St.'/'Saint', accents and parenthesised parts", () => {
  const cases: [string, string][] = [
    ["BA", "Bosnia and Herzegovina"],
    ["TT", "Trinidad and Tobago"],
    ["LC", "Saint Lucia"],
    ["CW", "Curacao"],
    ["MM", "Myanmar"],
    ["KN", "St Kitts and Nevis"],
  ];
  for (const [code, text] of cases) {
    const x = extraction({ zones: [{ ...extraction().zones[0], countries: [code] }] });
    const { extraction: checked, removed } = checkZones(x, [`Caribbean and Asia: ${text}.`]);
    assert.deepEqual([code, checked.zones[0].countries, removed], [code, [code], []]);
  }
});

test("a parenthesised list on the page still names its countries", () => {
  const x = extraction({ zones: [{ ...extraction().zones[0], countries: ["JP", "KR"] }] });
  assert.deepEqual(checkZones(x, ["Asia 1 (Japan, Korea)"]).removed, []);
});

test("countries no page names are removed from table zone maps too, naming the map", () => {
  const x = extraction({ zone_maps: [{ name: "Oneworld", zones: [{ ...extraction().zones[0], slug: "Europe", countries: ["GB", "FR"] }] }] });
  const { extraction: checked, removed } = checkZones(x, ["North America: United States, Canada. Asia: Japan. Europe: United Kingdom"]);
  assert.deepEqual(checked.zone_maps[0].zones[0].countries, ["GB"]);
  assert.deepEqual(removed, [{ zone: "Europe in zone map Oneworld", country: "FR" }]);
});

const withinTable = (within: Partial<NonNullable<ReturnType<typeof extraction>["tables"][number]["within"]>>, over: Record<string, unknown> = {}) => {
  const x = extraction({ zones: [{ ...extraction().zones[0], countries: ["US", "CA", "MX"] }, extraction().zones[1]] });
  x.tables.push({ ...x.tables[0], within: { zone: null, countries: [], regions: [], airports: [], ...within }, ...over });
  return x;
};
const NORTH_AMERICA_TEXT = ["Flights within North America (United States and Canada). Asia 1: Japan"];

test("a zone that limits a table keeps countries no page names, with a line to check them", () => {
  const { extraction: checked, removed, notices } = checkZones(withinTable({ zone: "North America" }), NORTH_AMERICA_TEXT);
  assert.deepEqual(checked.zones[0].countries, ["US", "CA", "MX"]);
  assert.deepEqual(removed, []);
  assert.deepEqual(notices, ["Zone North America limits a table; no page names MX; trips there take that table's price"]);
});

test("a zone limiting a table on another zone map is still checked as before", () => {
  const { extraction: checked, removed, notices } = checkZones(withinTable({ zone: "North America" }, { zone_map: "Oneworld" }), NORTH_AMERICA_TEXT);
  assert.deepEqual(checked.zones[0].countries, ["US", "CA"]);
  assert.deepEqual(removed, [{ zone: "North America", country: "MX" }]);
  assert.deepEqual(notices, []);
});

test("an area given as codes keeps countries no page names, with a line to check them", () => {
  const { extraction: checked, notices } = checkZones(withinTable({ countries: ["us", "CA", "MX"] }), NORTH_AMERICA_TEXT);
  assert.deepEqual(checked.tables[1].within?.countries, ["us", "CA", "MX"]);
  assert.deepEqual(notices, ["Area CA, MX, US limits a table; no page names MX; trips there take that table's price"]);
});
