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

test("a window longer than a year is flagged for the reviewer", () => {
  const wide = { ...CHANGE, window: { not_before: "2016-12-12", not_after: "2019-11-26" } };
  const row = evidenceMarkdown(TIMELINE, [wide], { snapshots: 1, spentUsd: 0 }).split("\n").find((l) => l.startsWith("| `/annual_fee`"));
  assert.match(row ?? "", /2016-12-12 → 2019-11-26 \(wide: 1079 days\)/);
  const narrow = evidenceMarkdown(TIMELINE, [CHANGE], { snapshots: 1, spentUsd: 0 });
  assert.doesNotMatch(narrow, /wide:/);
});

const UP_TO = new Map([
  ["/earn/hotels", "Earn up to 26 points total per $1 spent at IHG Hotels & Resorts"],
  ["/earn/dining", "5X points on dining"],
  ["/earn/flights", "Earn UP TO 5X miles, including 2X as a 25K member"],
]);

test("every final earn rate quoted with 'up to' is listed to check by hand", () => {
  const md = evidenceMarkdown(TIMELINE, [CHANGE], { snapshots: 1, spentUsd: 0 }, UP_TO);
  const section = md.split("## Check by hand")[1] ?? "";
  assert.match(section, /`\/earn\/hotels`: Earn up to 26 points total/);
  assert.match(section, /`\/earn\/flights`: Earn UP TO 5X miles/);
  assert.doesNotMatch(section, /dining/);
});

test("the check by hand list is there even when nothing changed", () => {
  assert.match(evidenceMarkdown(TIMELINE, [], { snapshots: 1, spentUsd: 0 }, UP_TO), /## Check by hand/);
});

test("no rate quoted with 'up to' means no check by hand list", () => {
  assert.doesNotMatch(evidenceMarkdown(TIMELINE, [CHANGE], { snapshots: 1, spentUsd: 0 }, new Map([["/earn/dining", "5X points on dining"]])), /Check by hand/);
});
