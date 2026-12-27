import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { entity, premierCard, type FixtureOptions } from "./fixtures.js";
import { llmsFull, llmsIndex } from "./llms.js";
import { entityPages } from "./pages.js";
import { SITE_URL } from "./paths.js";
import { AIR, HOTEL_PROGRAM, programDataset, SILENT_AIR } from "./program-fixtures.js";

const TODAY = "2026-12-09";
const listed = (countries: string[]) => ({ countries, regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] });
const awardState = (program: string, pricing: string) => ({
  program,
  pricing,
  unit: { kind: "points" },
  one_way: "allowed",
  zones: { asia: listed(["KR", "JP"]), "north-america": listed(["US", "CA"]) },
  tables: pricing === "chart" ? [{ carriers: "partners", trip: "one-way", season: null, rows: [{ from: "north-america", to: "asia", symmetric: true, distance: null, prices: { economy: 35000, premium: null, business: 75000, first: "none" } }] }] : null,
  distance_basis: "trip",
  seasons: null,
  surcharges: { default: null, by_carrier: {} },
  dynamic: null,
  dynamic_carriers: [],
  notes: { stopovers: null, open_jaw: null, mixed_cabin: null },
});
const charts = [
  entity("global/award-charts/test-air", awardState(AIR, "chart")),
  entity("global/award-charts/silent-air", awardState(SILENT_AIR, "dynamic")),
  entity("global/hotel-charts/test-hotel", { program: HOTEL_PROGRAM, pricing: "dynamic", categories: null, dynamic: null, notes: { free_night: null, other: null } }),
];
const withPremier = (opts: FixtureOptions = {}) => programDataset([premierCard(opts), ...charts]);
const BROKEN = /undefined|NaN|\[object Object\]|\bnull\b/;

function blocks(text: string): string[] {
  return text.split(/^## /m).slice(1);
}

test("llms-full has one block per page, sorted by path, with the absolute URL on the second line", () => {
  const ds = withPremier();
  const pages = entityPages(ds, TODAY);
  const urls = blocks(llmsFull(ds, TODAY)).map((b) => b.split("\n")[1]);
  assert.deepEqual(urls, pages.map((p) => `${SITE_URL}${p.path}`).sort());
});

test("the output is stable between runs", () => {
  const ds = withPremier();
  assert.equal(llmsFull(ds, TODAY), llmsFull(ds, TODAY));
  assert.equal(llmsIndex(ds, TODAY, entityPages(ds, TODAY)), llmsIndex(ds, TODAY, entityPages(ds, TODAY)));
});

test("neither file has a broken placeholder", () => {
  const ds = withPremier();
  assert.doesNotMatch(llmsFull(ds, TODAY), BROKEN);
  assert.doesNotMatch(llmsIndex(ds, TODAY, entityPages(ds, TODAY)), BROKEN);
});

test("a block is dated, short, and carries the page's own summary", () => {
  const text = llmsFull(withPremier(), TODAY);
  const card = blocks(text).find((b) => b.startsWith("Test Bank Premier"))!;
  assert.match(card, /^Test Bank Premier\n/);
  assert.match(card, /As of Dec 9, 2026, the Test Bank Premier has a \$795 annual fee/);
  assert.ok(card.trim().split("\n").length <= 7);
});

test("an up-to offer reads Up to and claims no highest", () => {
  const text = llmsFull(withPremier({ latestUpTo: true }), TODAY);
  const card = blocks(text).find((b) => b.startsWith("Test Bank Premier"))!;
  assert.match(card, /Welcome offer: Up to 125,000 points \(varies by applicant\)\n/);
  assert.doesNotMatch(card, /highest/i);
});

test("a plain offer reads its amount and unit without parentheses", () => {
  const card = blocks(llmsFull(withPremier(), TODAY)).find((b) => b.startsWith("Test Bank Premier"))!;
  assert.match(card, /Welcome offer: 125,000 points\n/);
});

test("a card with no offer says None recorded", () => {
  const card = blocks(llmsFull(withPremier({ offers: null }), TODAY)).find((b) => b.startsWith("Test Bank Premier"))!;
  assert.match(card, /Welcome offer: None recorded/);
  assert.match(card, /no public welcome offer recorded/);
});

test("an ended offer is not current", () => {
  const card = blocks(llmsFull(withPremier({ ends: "2026-12-01" }), TODAY)).find((b) => b.startsWith("Test Bank Premier"))!;
  assert.match(card, /Welcome offer: Ended Dec 1, 2026/);
});

test("the index follows the llms.txt shape and links every section and the full file", () => {
  const ds = withPremier();
  const text = llmsIndex(ds, TODAY, entityPages(ds, TODAY));
  assert.match(text, /^# open-points\n\n> .+\n/);
  const headings = text.match(/^## .+$/gm);
  assert.deepEqual(headings, ["## Sections", "## Optional"]);
  for (const path of ["/cards/", "/programs/", "/airlines/", "/alliances/", "/issuers/", "/charts/", "/transfers/", "/changes/", "/tools/"]) {
    assert.ok(text.includes(`](${SITE_URL}${path}):`), path);
  }
  assert.ok(text.includes(`[llms-full.txt](${SITE_URL}/llms-full.txt)`));
  for (const line of text.split("\n").filter((l) => l.startsWith("- "))) assert.match(line, /^- \[[^\]]+\]\(https?:\/\/[^)\s]+\): .+/);
});

test("the index links the Data page on this site, not the repository folder", () => {
  const ds = withPremier();
  const text = llmsIndex(ds, TODAY, entityPages(ds, TODAY));
  assert.match(text, new RegExp(`^- \\[Data\\]\\(${SITE_URL}/data/\\): `, "m"));
  assert.doesNotMatch(text, /github\.com\/[^)]*\/data\//);
});

test("the index counts cards as of the cards we track", () => {
  const ds = withPremier();
  const text = llmsIndex(ds, TODAY, entityPages(ds, TODAY));
  assert.match(text, /\[Cards\]\([^)]*\): 3 of the cards we track/);
});

test("the real dataset: every page once, no placeholders, under 2 MB", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const today = new Date().toISOString().slice(0, 10);
  const pages = entityPages(dataset, today);
  const full = llmsFull(dataset, today);
  assert.deepEqual(blocks(full).map((b) => b.split("\n")[1]), pages.map((p) => `${SITE_URL}${p.path}`).sort());
  assert.doesNotMatch(full, BROKEN);
  assert.ok(Buffer.byteLength(full) < 2 * 1024 * 1024);
  const upTo = blocks(full).filter((b) => /Welcome offer: Up to .*\(varies by applicant\)/.test(b));
  assert.ok(upTo.length > 0);
  assert.ok(upTo.every((b) => !/highest/i.test(b)));
});
