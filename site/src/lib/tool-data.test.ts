import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { awardOptions } from "../../../src/awards.js";
import { fromRaw, toRaw, toolToday } from "./tool-data.js";
import { REPO_ROOT } from "./data.js";

const { dataset } = loadDataset(join(REPO_ROOT, "data"));
const request = { from: "JFK", to: "NRT", cabin: "business" as const, carrier: "global/carriers/jl" };

test("a dataset rebuilt from its raw form prices a route the same way", () => {
  const rebuilt = fromRaw(toRaw(dataset, () => true));
  const expected = awardOptions(dataset, request, { asOf: "2026-12-10" });
  assert.ok(expected.some((q) => q.status === "priced"), "the route should price somewhere");
  assert.deepEqual(awardOptions(rebuilt, request, { asOf: "2026-12-10" }), expected);
});

test("raw entities are sorted by id and filtered", () => {
  const raw = toRaw(dataset, (e) => e.kind === "program");
  assert.ok(raw.length > 0);
  assert.deepEqual(raw.map((r) => r.id), raw.map((r) => r.id).sort());
});

test("an id whose kind is unknown throws and names the id", () => {
  assert.throws(() => fromRaw([{ id: "nowhere/odd/thing", json: {} }]), /nowhere\/odd\/thing/);
});

test("the tool date is the build date when the visitor's day is earlier", () => {
  assert.equal(toolToday("2026-12-10", new Date(2026, 11, 9, 23, 59)), "2026-12-10");
});

test("the tool date is the visitor's local day when it is later", () => {
  assert.equal(toolToday("2026-12-10", new Date(2026, 11, 12, 0, 5)), "2026-12-12");
});
