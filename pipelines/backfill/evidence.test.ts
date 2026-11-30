import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import type { DatedChange } from "./assemble.js";
import { evidenceMarkdown } from "./evidence.js";
import { fee, snap } from "./fixtures.js";

const TIMELINE = {
  $schema: "x",
  id: "us/cards/chase/sapphire-reserve",
  initial: { effective: "2016-08-21", state: {}, sources: [] },
  events: [],
} as Timeline;

const CHANGE: DatedChange = {
  path: "/annual_fee",
  op: "set",
  from: fee(45000),
  to: fee(55000),
  before: 0,
  after: 1,
  window: { not_before: "2019-12-20", not_after: "2020-01-12" },
  lastOld: snap("20191220000000"),
  firstNew: snap("20200112000000"),
  quote: "$550 annual fee | per year",
};

test("each change is a table row with its window and both snapshots", () => {
  const md = evidenceMarkdown(TIMELINE, [CHANGE], { snapshots: 40, spentUsd: 3.2 });
  const row = md.split("\n").find((line) => line.startsWith("| `/annual_fee`"));
  assert.ok(row);
  assert.match(row, /2019-12-20 → 2020-01-12/);
  assert.match(row, /web\.archive\.org\/web\/20191220000000\//);
  assert.match(row, /web\.archive\.org\/web\/20200112000000\//);
  assert.match(row, /\$550 annual fee \\\| per year/);
});

test("a backfill without changes says so", () => {
  assert.match(evidenceMarkdown(TIMELINE, [], { snapshots: 3, spentUsd: 0 }), /No changes found\./);
});
