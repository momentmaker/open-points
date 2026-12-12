import { test } from "node:test";
import assert from "node:assert/strict";
import { stateLines } from "./format.js";

const fee = { annual_fee: { amount: 79500, currency: "USD" } };

test("a money line is marked uncertain when its currency is uncertain", () => {
  assert.deepEqual(stateLines(fee, ["/annual_fee/currency"]), ["/annual_fee/amount: $795 (uncertain)"]);
});

test("a money line is marked uncertain when its amount is uncertain", () => {
  assert.deepEqual(stateLines(fee, ["/annual_fee/amount"]), ["/annual_fee/amount: $795 (uncertain)"]);
});

test("a money line isn't marked when only another field is uncertain", () => {
  assert.deepEqual(stateLines({ ...fee, fx_fee_bps: 0 }, ["/fx_fee_bps"]), ["/annual_fee/amount: $795", "/fx_fee_bps: 0 (uncertain)"]);
});
