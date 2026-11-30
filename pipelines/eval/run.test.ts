import { test } from "node:test";
import assert from "node:assert/strict";
import { BudgetExceededError } from "../extract/budget.js";
import { scoreCase } from "./accuracy.js";
import { runCases } from "./run.js";

const CASES = [{ id: "a" }, { id: "b" }, { id: "c" }];
const ok = async () => ({ score: scoreCase({ x: 1 }, { x: 1 }), dropped: [] });

test("an error in one case is recorded and the next case still runs", async () => {
  const run = await runCases(CASES, async (c) => {
    if (c.id === "a") throw new Error("Extraction refused");
    return ok();
  });
  assert.deepEqual(
    run.outcomes.map((o) => [o.id, o.error ?? "ok"]),
    [["a", "Extraction refused"], ["b", "ok"], ["c", "ok"]],
  );
});

test("reaching the spending cap stops the remaining cases", async () => {
  const run = await runCases(CASES, async (c) => {
    if (c.id === "b") throw new BudgetExceededError("Spending cap reached");
    return ok();
  });
  assert.equal(run.stoppedByBudget, true);
  assert.deepEqual(run.outcomes.map((o) => o.id), ["a"]);
});
