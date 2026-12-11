import { test } from "node:test";
import assert from "node:assert/strict";
import type { DatasetFile } from "../dataset-file.js";
import { smallWorld } from "../test-fixtures.js";
import { boundView } from "./bound.js";

const world: DatasetFile = { version: "0.0.0-test", today: "2026-12-01", entities: smallWorld(), redirects: {} };

function setup() {
  let day = "2026-12-10";
  let loads = 0;
  const view = boundView(() => { loads += 1; return world; }, () => day);
  return { view, loads: () => loads, setDay: (next: string) => { day = next; } };
}

test("the view answers for the clock's date on each call", () => {
  const { view, setDay } = setup();
  assert.equal(view().asOfDate, "2026-12-10");
  setDay("2026-12-11");
  assert.equal(view().asOfDate, "2026-12-11");
});

test("the dataset loads once across days", () => {
  const { view, loads, setDay } = setup();
  view();
  setDay("2026-12-11");
  view();
  assert.equal(loads(), 1);
});

test("two calls on the same day return the same view", () => {
  const { view } = setup();
  assert.equal(view(), view());
});
