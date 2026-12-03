import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRows, NotAPartnerPageError, readPartnerPage, wholeRatio, type PartnerExtractor, type PartnerRow } from "./extract.js";

const PAGE = `${"Transfer your points to our airline partners. ".repeat(12)}
Air Canada Aeroplan 1:1 Minimum transfer 1,000 points
Avios (British Airways Executive Club) 5:4
Delta SkyMiles 1:1, fee of $0.0006 per point up to $99`;

const row = (over: Partial<PartnerRow>): PartnerRow => ({
  partner: "Air Canada Aeroplan", kind: "airline", ratio_from: 1, ratio_to: 1, minimum: 1000, increment: null, fee: null, transfer_time: null,
  quote: "Air Canada Aeroplan 1:1 Minimum transfer 1,000 points", ...over,
});

test("rows whose quote is on the page are kept", () => {
  const { kept, dropped } = checkRows([row({})], PAGE);
  assert.equal(kept.length, 1);
  assert.equal(dropped.length, 0);
});

test("a row whose quote isn't on the page is dropped with a reason", () => {
  const { kept, dropped } = checkRows([row({ quote: "Air Canada Aeroplan 2:1" })], PAGE);
  assert.equal(kept.length, 0);
  assert.match(dropped[0].reason, /quote not found/);
});

test("fractional ratios become the smallest whole-number ratio", () => {
  assert.deepEqual(wholeRatio(1, 0.8), { from: 5, to: 4 });
  assert.deepEqual(wholeRatio(2.5, 1), { from: 5, to: 2 });
  assert.deepEqual(wholeRatio(1000, 800), { from: 5, to: 4 });
  assert.equal(wholeRatio(1, 0), null);
});

test("a row with a ratio that can't be made whole is dropped", () => {
  const { dropped } = checkRows([row({ ratio_from: 1, ratio_to: 0 })], PAGE);
  assert.match(dropped[0].reason, /ratio/);
});

const extractor = (answer: { is_partner_page: boolean; rows: PartnerRow[] }): PartnerExtractor => ({ extract: async () => answer });

test("a page that isn't a partner list stops the run", async () => {
  await assert.rejects(readPartnerPage(extractor({ is_partner_page: false, rows: [] }), PAGE, { programName: "X", url: "u" }), NotAPartnerPageError);
});

test("a blank page stops the run before any model call", async () => {
  let called = false;
  const spy: PartnerExtractor = { extract: async () => { called = true; return { is_partner_page: true, rows: [] }; } };
  await assert.rejects(readPartnerPage(spy, "Sign in", { programName: "X", url: "u" }), NotAPartnerPageError);
  assert.equal(called, false);
});
