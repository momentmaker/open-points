import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAwardPrices, checkDisagreements, checkHotelPrices, checkZones, chartSources, countryNames, priceStatement, statesPrice } from "./check.js";
import { extraction } from "./fixtures.js";

test("a price is found in its common written forms, not inside a bigger number", () => {
  assert.equal(statesPrice("Business: 75,000 miles", 75000), true);
  assert.equal(statesPrice("Business 75000", 75000), true);
  assert.equal(statesPrice("from 75k points", 75000), true);
  assert.equal(statesPrice("only 7.5K each way", 7500), true);
  assert.equal(statesPrice("costs 175,000 miles", 75000), false);
  assert.equal(statesPrice("costs 75,0001", 75000), false);
});

test("a price written with a space or dot thousands separator is found", () => {
  assert.equal(statesPrice("Mainland Portugal 1 990\n29 000", 29000), true);
  assert.equal(statesPrice("Europe 1 5 990", 5990), true);
  assert.equal(statesPrice("twenty thousand (20.000) miles", 20000), true);
  assert.equal(statesPrice("129 000", 29000), false);
});

test("a price in thousands is found only on a page that says its values are in thousands", () => {
  const eva = "The award chart below applies to economy class (values expressed in thousands of miles):\nTaiwan 40 40 105 115 81 90.5 100";
  assert.equal(statesPrice(eva, 115000), true);
  assert.equal(statesPrice(eva, 90500), true);
  assert.equal(statesPrice(eva, 120000), false);
  assert.equal(statesPrice("Taiwan 40 40 105 115 81 90.5 100", 115000), false);
  assert.equal(statesPrice("Mileage required for a round-trip flight (in 1000km)\nZone F Europe 90 180 260", 180000), true);
  assert.equal(statesPrice("Mileage required (in 1,000 miles)\nZone F 90 180 260", 90000), true);
});

test("a Chinese unit label in thousands of points counts as a thousands label", () => {
  const own = "东航中国大陆航线兑奖标准（单位：千点，单程）\n| 1-600公里 | 6 | 8 | 11";
  assert.equal(statesPrice(own, 6000), true);
  assert.equal(statesPrice(own, 11000), true);
  assert.equal(statesPrice("合作伙伴航班之国内航线单程兑奖标准表（单位：千点）\n| 1-1200KM | 15 | 25 | 30", 25000), true);
  assert.equal(statesPrice("| 1-600公里 | 6 | 8 | 11", 6000), false);
});

test("a price in thousands is found in a table extracted one cell per line", () => {
  const page = "东航中国大陆航线兑奖标准（单位：千点，单程）\n航程距离\n经济舱（X舱）\n公务舱（O舱）\n头等舱（A舱）\n1-600公里\n6\n8\n11\n601-1200公里\n12\n18\n25";
  assert.equal(statesPrice(page, 6000), true);
  assert.equal(statesPrice(page, 25000), true);
  assert.equal(statesPrice(page, 7000), false);
});

test("a lone number line in a thousands block counts only among other cell lines", () => {
  const page = "Values in thousands of miles.\nSee the notes below.\n12\nTerms apply to every award.\nPage";
  assert.equal(statesPrice(page, 12000), false);
});

test("a price in thousands far below the page's thousands label is not found", () => {
  const page = `Values in thousands of miles.\nTaiwan 60 75 90\n${"Terms and conditions apply. ".repeat(300)}\nEurope 105 115 125`;
  assert.equal(statesPrice(page, 60000), true);
  assert.equal(statesPrice(page, 115000), false);
});

test("a number next to a percent sign or a word never counts as a price in thousands", () => {
  const page = "Values in thousands of miles.\nSave 40% on the 115th flight\nTaiwan 60 75 90\nPage 12";
  assert.equal(statesPrice(page, 40000), false);
  assert.equal(statesPrice(page, 115000), false);
  assert.equal(statesPrice(page, 60000), true);
  assert.equal(statesPrice(page, 12000), false);
});

test("a price printed only as one end of a range is a range end", () => {
  assert.equal(priceStatement("Domestic economy 5,900 – 12,900 points", 5900), "range-end");
  assert.equal(priceStatement("Domestic economy 5,900 – 12,900 points", 12900), "range-end");
  assert.equal(priceStatement("economy 5,900-12,900", 5900), "range-end");
  assert.equal(priceStatement("from 5,900 to 12,900 points", 5900), "range-end");
});

test("a price printed alone anywhere on the page counts, even if it also ends a range", () => {
  assert.equal(priceStatement("Saver 5,900. Varies 5,900 – 12,900", 5900), "alone");
  assert.equal(priceStatement("(A3) 1,201-2,000 15,000 26,000", 15000), "alone");
  assert.equal(priceStatement("Economy 10,000 - Business 20,000", 10000), "alone");
  assert.equal(priceStatement("Economy 10,000", 20000), "absent");
});

test("a dash on its own line or in a row that uses dashes for empty cells is not a range", () => {
  assert.equal(priceStatement("Peak\n140,000\n–\n255,000\n315,000", 255000), "alone");
  assert.equal(priceStatement("Japan domestic flights 8,500 - 14,500 -", 14500), "alone");
  assert.equal(priceStatement("North America–Mexico 12,500 - 49,500", 49500), "range-end");
});

test("a price printed only as a range end becomes null and says so", () => {
  const { extraction: checked, unfound } = checkAwardPrices(extraction(), ["Economy 35,000 – 45,000; Business 75,000"]);
  assert.equal(checked.tables[0].rows[0].prices.economy, null);
  assert.equal(checked.tables[0].rows[0].prices.business, 75000);
  assert.deepEqual(unfound, [{ where: "tables[0] North America → Asia 1", cell: { table: 0, row: 0 }, cabin: "economy", price: 35000, page: 0, reason: "range-end" }]);
});

test("a dynamic floor may be the low end of a range", () => {
  const x = extraction({ pricing: "dynamic", dynamic_floor: { economy: 35000, premium: null, business: null, first: null } });
  const { extraction: checked } = checkAwardPrices(x, ["Economy 35,000 – 45,000; Business 75,000"]);
  assert.equal(checked.dynamic_floor?.economy, 35000);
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
  assert.deepEqual(checked.tables[1].within, { zone: null, countries: ["us", "CA", "MX"], regions: [], airports: [] });
  assert.deepEqual(notices, ["Area CA, MX, US limits a table; no page names MX; trips there take that table's price"]);
});

const catchAll = (slug: string) => ({ ...extraction().zones[0], slug, name: slug, rest: true, countries: [] });

test("a country removed from a named zone is excepted from the catch-all of the same zone set", () => {
  const x = extraction({
    zones: [{ ...extraction().zones[0], countries: ["US", "CA", "MX"] }, extraction().zones[1], catchAll("Other Destinations")],
    zone_maps: [{ name: "Oneworld", zones: [{ ...extraction().zones[0], slug: "Europe", countries: ["GB", "FR"] }] }],
  });
  const { extraction: checked, removed } = checkZones(x, ["North America: United States, Canada. Asia 1: Japan. Europe: United Kingdom"]);
  assert.deepEqual(removed, [{ zone: "North America", country: "MX" }, { zone: "Europe in zone map Oneworld", country: "FR" }]);
  assert.deepEqual(checked.zones[2].except, ["MX"]);
  assert.equal(checked.zone_maps[0].zones.some((z) => z.rest), false);
});

test("the catch-all's own listed countries are left to the converter, not checked", () => {
  const x = extraction({ zones: [...extraction().zones, { ...catchAll("Other Destinations"), countries: ["FR"] }] });
  const { extraction: checked, removed } = checkZones(x, ["North America: United States, Canada. Asia 1: Japan"]);
  assert.deepEqual(removed, []);
  assert.deepEqual(checked.zones[2].countries, ["FR"]);
});

test("a table within one country limits no zone and adds no area line", () => {
  const x = extraction({ zones: [{ ...extraction().zones[0], countries: ["US", "CA", "MX"] }, extraction().zones[1]] });
  x.tables.push({ ...x.tables[0], within: { same_country: true } });
  const { extraction: checked, removed, notices } = checkZones(x, NORTH_AMERICA_TEXT);
  assert.deepEqual(checked.zones[0].countries, ["US", "CA"]);
  assert.deepEqual(removed, [{ zone: "North America", country: "MX" }]);
  assert.deepEqual(notices, []);
});
