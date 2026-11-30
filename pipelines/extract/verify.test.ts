import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleExtraction } from "./fixtures.js";
import { verifyQuotes } from "./verify.js";

const PAGE = [
  "Chase Sapphire Reserve",
  "Visa   Infinite card",
  "$550\nANNUAL FEE",
  "There are no foreign transaction fees.",
  "Earn 3X points on dining",
  "Earn 50,000 bonus points after you spend $4,000",
].join("\n");

test("values whose quotes are on the page are kept", () => {
  const { extracted, dropped } = verifyQuotes(sampleExtraction(), PAGE);
  assert.deepEqual(dropped, []);
  assert.equal(extracted.annual_fee.value?.amount_minor, 55000);
});

test("a quote that differs only in whitespace, line breaks or case still matches", () => {
  const { dropped } = verifyQuotes(sampleExtraction(), PAGE);
  assert.equal(dropped.includes("annual_fee"), false);
  assert.equal(dropped.includes("network"), false);
});

test("a value whose quote is not on the page is dropped to unknown", () => {
  const extraction = sampleExtraction();
  extraction.annual_fee.quote = "$450 Annual Fee";
  const { extracted, dropped } = verifyQuotes(extraction, PAGE);
  assert.equal(extracted.annual_fee.value, null);
  assert.deepEqual(dropped, ["annual_fee"]);
});

test("a value with no quote is dropped to unknown", () => {
  const extraction = sampleExtraction();
  extraction.fx_fee_bps.quote = null;
  assert.equal(verifyQuotes(extraction, PAGE).extracted.fx_fee_bps.value, null);
});

test("an earn rate whose quote is missing is removed", () => {
  const extraction = sampleExtraction();
  extraction.earn[0].quote = "5X points on dining";
  const { extracted, dropped } = verifyQuotes(extraction, PAGE);
  assert.deepEqual(extracted.earn, []);
  assert.deepEqual(dropped, ["earn:3X points on dining"]);
});
