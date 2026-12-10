import { test } from "node:test";
import assert from "node:assert/strict";
import { CI_BUDGETS, STRICT_BUDGETS, budgetProblems, loadProblem, median } from "./lighthouse-lib.js";

test("the median of an odd count is the middle score", () => {
  assert.equal(median([0.9, 0.5, 0.7]), 0.7);
});

test("the median of an even count is the mean of the middle two", () => {
  assert.equal(median([0.8, 0.9, 0.5, 0.6]), 0.7);
});

test("the median of nothing is an error", () => {
  assert.throws(() => median([]));
});

const budget = [{ page: "/", minimum: { performance: 90, accessibility: 95, "best-practices": 95, seo: 95 } }];
const scores = (performance: number[], accessibility: number[]) => ({
  "/": { performance, accessibility, "best-practices": [100, 100, 100], seo: [100, 100, 100] },
});

test("scores at or above every minimum have no problems", () => {
  assert.deepEqual(budgetProblems(scores([90, 90, 90], [95, 95, 95]), budget), []);
});

test("one bad run among three does not fail; the median decides", () => {
  assert.deepEqual(budgetProblems(scores([60, 92, 93], [100, 100, 40]), budget), []);
});

test("a median below the minimum names the page, category and numbers", () => {
  assert.deepEqual(budgetProblems(scores([89, 89, 95], [100, 100, 100]), budget), ["/ performance: median 89 is below 90"]);
});

test("a page or category with no results is a problem", () => {
  assert.deepEqual(budgetProblems({}, budget), ["/: no results"]);
  const partial = { "/": { performance: [100], accessibility: [100], seo: [100] } };
  assert.deepEqual(budgetProblems(partial, budget), ["/ best-practices: no results"]);
});

test("CI budgets cover three pages; strict raises only performance to 95", () => {
  assert.equal(CI_BUDGETS.length, 3);
  assert.ok(CI_BUDGETS.every((b) => b.minimum.performance === 90 && b.minimum.seo === 95 && b.minimum.accessibility === 95 && b.minimum["best-practices"] === 95));
  assert.ok(STRICT_BUDGETS.every((b, i) => b.page === CI_BUDGETS[i]!.page && b.minimum.performance === 95 && b.minimum.seo === 95));
});

test("a page that loaded as requested with status 200 has no load problem", () => {
  assert.equal(loadProblem("/cards/", "http://127.0.0.1:5000/cards/", 200), null);
  const query = "/tools/award-price/?from=JFK&to=HND";
  assert.equal(loadProblem(query, `http://127.0.0.1:5000${query}`, 200), null);
});

test("a redirect to another page is a load problem", () => {
  assert.equal(loadProblem("/cards/", "http://127.0.0.1:5000/404/", 200), "/cards/: loaded http://127.0.0.1:5000/404/ instead");
});

test("a non-200 status is a load problem", () => {
  assert.equal(loadProblem("/cards/", "http://127.0.0.1:5000/cards/", 404), "/cards/: status 404, not 200");
  assert.equal(loadProblem("/cards/", "http://127.0.0.1:5000/cards/", undefined), "/cards/: status unknown, not 200");
});
