import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendCostLog, averageCallUsd, DEFAULT_CALL_USD, estimateText, formatCost, readCostLog, recordRun, summarizeLog, type CostEntry } from "./cost.js";

const entry = (subject: string, command: string, calls: number, usd: number): CostEntry => ({
  date: "2026-12-01",
  command,
  subject,
  calls,
  storeHits: 0,
  inputTokens: calls * 15_000,
  outputTokens: calls * 2_000,
  usd,
});

test("a cost line shows calls, store hits, tokens, dollars and the per-call average", () => {
  const line = formatCost({ calls: 40, storeHits: 12, inputTokens: 600_000, outputTokens: 80_000, usd: 4 });
  assert.equal(line, "API calls 40 (12 served from the store), 600k input and 80k output tokens, $4.00 ($0.100 per call)");
});

test("the cost log round-trips and averages per call", () => {
  const file = join(mkdtempSync(join(tmpdir(), "op-cost-")), "costs.jsonl");
  assert.equal(averageCallUsd(readCostLog(file)), DEFAULT_CALL_USD);
  appendCostLog(file, entry("accuracy-set", "eval", 20, 1.4));
  appendCostLog(file, entry("us/cards/chase/sapphire-reserve", "backfill", 60, 4.6));
  assert.equal(readCostLog(file).length, 2);
  assert.equal(averageCallUsd(readCostLog(file)), 0.075);
});

test("an estimate separates reading the samples from bisecting changes", () => {
  assert.equal(
    estimateText({ sampleReads: 40, storedReads: 10, perCallUsd: 0.075, maxProbesPerChange: 4 }),
    "40 quarterly reads, 10 already stored: about $2.25 to read them, plus up to $0.30 for each change found.",
  );
});

test("the summary totals each card and averages backfill cost per card", () => {
  const lines = summarizeLog([
    entry("us/cards/chase/sapphire-reserve", "backfill", 50, 4),
    entry("us/cards/chase/sapphire-reserve", "backfill", 10, 0.5),
    entry("us/cards/chase/sapphire-preferred", "backfill", 30, 2.5),
    entry("accuracy-set", "eval", 20, 1.4),
  ]);
  assert.ok(lines.includes("backfill us/cards/chase/sapphire-reserve: 2 runs, 60 calls, $4.50"));
  assert.ok(lines.includes("Average backfill cost per card: $3.50 over 2 cards"));
  assert.ok(lines.includes("Total: 110 calls, $8.40 ($0.076 per call)"));
});

test("a run is logged when it made calls or used the store, and skipped when it did nothing", () => {
  const file = join(mkdtempSync(join(tmpdir(), "op-cost-")), "costs.jsonl");
  assert.equal(recordRun(file, { ...entry("x", "backfill", 0, 0), storeHits: 0 }), false);
  assert.equal(recordRun(file, { ...entry("x", "backfill", 0, 0), storeHits: 3 }), true);
  assert.equal(recordRun(file, entry("x", "backfill", 2, 0.15)), true);
  assert.equal(readCostLog(file).length, 2);
});
