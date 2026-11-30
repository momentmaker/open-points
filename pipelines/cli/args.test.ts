import { test } from "node:test";
import assert from "node:assert/strict";
import { numberFlag } from "./args.js";

test("a number flag reads both --name 3 and --name=3", () => {
  assert.equal(numberFlag(["--max-usd", "3"], "max-usd", 5), 3);
  assert.equal(numberFlag(["--max-usd=2.5"], "max-usd", 5), 2.5);
});

test("a missing flag uses the fallback and a flag without a value is not a number", () => {
  assert.equal(numberFlag([], "max-usd", 5), 5);
  assert.ok(Number.isNaN(numberFlag(["--max-usd"], "max-usd", 5)));
});
