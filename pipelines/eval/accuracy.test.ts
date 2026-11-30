import { test } from "node:test";
import assert from "node:assert/strict";
import { meetsThreshold, scoreCase, summarize } from "./accuracy.js";

test("matching values are correct", () => {
  const s = scoreCase({ "annual_fee.amount": 45000, network: "visa" }, { "annual_fee.amount": 45000, network: "visa" });
  assert.deepEqual([s.correct, s.wrong, s.missed, s.expectedValues], [2, 0, 0, 2]);
});

test("a different value is wrong and explained", () => {
  const s = scoreCase({ "annual_fee.amount": 45000 }, { "annual_fee.amount": 55000 });
  assert.equal(s.wrong, 1);
  assert.match(s.mistakes[0], /annual_fee\.amount: expected 45000, extracted 55000/);
});

test("a value the page doesn't state counts as wrong if extracted", () => {
  const s = scoreCase({ fx_fee_bps: null }, { fx_fee_bps: 0 });
  assert.equal(s.wrong, 1);
  assert.equal(s.expectedValues, 0);
});

test("a stated value left unextracted is missed", () => {
  const s = scoreCase({ "earn.dining": 3 }, {});
  assert.equal(s.missed, 1);
});

test("an extracted value not in the expected set is wrong", () => {
  const s = scoreCase({}, { "earn.groceries": 2 });
  assert.equal(s.wrong, 1);
});

test("precision and recall sum over cases and gate the run", () => {
  const scores = [scoreCase({ a: 1, b: 2 }, { a: 1, b: 2 }), scoreCase({ c: 3 }, {})];
  const summary = summarize(scores);
  assert.equal(summary.precision, 1);
  assert.equal(Number(summary.recall.toFixed(4)), 0.6667);
  assert.equal(meetsThreshold(summary), false);
  assert.equal(meetsThreshold({ precision: 0.98, recall: 0.8 }), true);
});

test("names match despite trademark marks, case and a trailing 'card'", () => {
  const s = scoreCase({ name: "Citi Strata Premier Card" }, { name: "Citi Strata Premier ℠" });
  assert.equal(s.correct, 1);
  assert.equal(scoreCase({ name: "Chase Sapphire Reserve" }, { name: "chase sapphire reserve® credit card" }).correct, 1);
});

test("different names still differ", () => {
  assert.equal(scoreCase({ name: "Chase Sapphire Reserve" }, { name: "Chase Sapphire Preferred" }).wrong, 1);
});

test("a service mark written as text is ignored in names", () => {
  assert.equal(scoreCase({ name: "Ink Business Preferred" }, { name: "Ink Business Preferred SM credit card" }).correct, 1);
});
