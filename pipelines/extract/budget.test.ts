import { test } from "node:test";
import assert from "node:assert/strict";
import { Budget, BudgetExceededError } from "./budget.js";

test("cost follows token usage at the model's price", () => {
  const budget = new Budget(10);
  const cost = budget.charge("claude-opus-5-5", { input_tokens: 1_000_000, output_tokens: 100_000 });
  assert.equal(cost, 4 + 2);
  assert.equal(budget.spent, 6);
});

test("cache reads and writes are priced at their multiples", () => {
  const budget = new Budget(10);
  const cost = budget.charge("claude-opus-5-5", {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 1_000_000,
    cache_read_input_tokens: 1_000_000,
  });
  assert.equal(Number(cost.toFixed(6)), 5.4);
});

test("a fallback model missing from the price table is charged at Opus 5.5 prices", () => {
  const budget = new Budget(10);
  assert.equal(budget.charge("claude-some-fallback", { input_tokens: 1_000_000, output_tokens: 0 }), 4);
});

test("ensureRoom stops work once the cap is reached", () => {
  const budget = new Budget(1);
  budget.ensureRoom();
  budget.charge("claude-opus-5-5", { input_tokens: 250_000, output_tokens: 0 });
  assert.throws(() => budget.ensureRoom(), BudgetExceededError);
});

test("the report counts calls, tokens and dollars", () => {
  const budget = new Budget(10);
  budget.charge("claude-opus-5-5", { input_tokens: 10_000, output_tokens: 2_000, cache_read_input_tokens: 5_000 });
  budget.charge("claude-opus-5-5", { input_tokens: 20_000, output_tokens: 1_000 });
  const report = budget.report();
  assert.deepEqual([report.calls, report.inputTokens, report.outputTokens], [2, 35_000, 3_000]);
  assert.equal(report.usd, budget.spent);
});

test("Haiku 5.5 is charged at its own price", () => {
  const budget = new Budget(1);
  const cost = budget.charge("claude-haiku-5-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 });
  assert.equal(Math.round(cost * 100) / 100, 0.6);
});
