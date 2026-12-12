import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { formatJson } from "../../src/canonical.js";
import type { Timeline } from "../../src/replay.js";
import { SCHEMA_BASE } from "../../src/schema.js";
import { validate } from "../../src/validate.js";
import { buildWrites, diskStore } from "./records.js";

const LONG_AFTER_ANY_RECORDED_DATE = "2999-01-01";

function copyOfShippedData(): string {
  const root = mkdtempSync(join(tmpdir(), "partners-e2e-"));
  cpSync(join(import.meta.dirname, "../../data"), join(root, "data"), { recursive: true });
  cpSync(join(import.meta.dirname, "../../redirects.json"), join(root, "redirects.json"));
  return join(root, "data");
}

function writeTimeline(dataDir: string, timeline: Timeline): void {
  const path = join(dataDir, `${timeline.id}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, formatJson(timeline));
}

function writeRoute(dataDir: string, from: string, to: string, state: Record<string, unknown>): void {
  const id = `us/transfers/${from.split("/").at(-1)}/${to.split("/").at(-1)}`;
  writeTimeline(dataDir, {
    $schema: `${SCHEMA_BASE}transfer.schema.json`,
    id,
    initial: {
      effective: "2026-01-01",
      sources: [{ url: "https://bank.example/partners", archive_url: null, type: "primary", kind: "official-page", accessed: "2026-01-01", quote: "1:1" }],
      state: { from, to, ratio: { from: 1, to: 1 }, block_bonus: "none", minimum: 1000, increment: 1000, fee: "none", annual_cap: "none", transfer_time: null, requires_any_card: null, ratio_by_card: null, status: "active", ...state },
    },
    events: [],
  });
}

test("records built from a partner page pass the dataset's validation", () => {
  const dataDir = copyOfShippedData();
  for (const id of ["global/programs/test-only-air-miles", "global/carriers/q0", "us/transfers/amex-mr/test-only-air-miles"]) rmSync(join(dataDir, `${id}.json`), { force: true });
  const store = diskStore(dataDir);
  const proposal = { name: "Test Only Air Miles", kind: "airline" as const, slug: "test-only-air-miles", programName: "Test Only Air Miles", iata: "Q0", carrierName: "Test Only Air" };
  const row = { partner: "Test Only Air Miles", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: { per_points: 10000, amount_minor: 600, currency: "USD", cap_minor: 9900 }, transfer_time: null, card_ratios: [], quote: "Test Only Air Miles 1:1" };
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row, to: "global/programs/test-only-air-miles", proposal, url: "https://x", sourceKind: "official-page", cardRatios: [] }], today: LONG_AFTER_ANY_RECORDED_DATE, store });
  assert.deepEqual([...writes.keys()].sort(), ["global/carriers/q0", "global/programs/test-only-air-miles", "us/transfers/amex-mr/test-only-air-miles"]);
  assert.equal(report.proposed.length, 1);
  for (const timeline of writes.values()) writeTimeline(dataDir, timeline);
  assert.deepEqual(validate(dataDir, { today: LONG_AFTER_ANY_RECORDED_DATE }), []);
});

test("a route with a filled value and a changed value on the shipped data passes validation", () => {
  const dataDir = copyOfShippedData();
  writeRoute(dataDir, "us/programs/chase-ur", "global/programs/united-mileageplus", { ratio: null, minimum: 1000 });
  const store = diskStore(dataDir);
  const row = { partner: "United MileagePlus", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: 2000, increment: null, fee: null, transfer_time: null, card_ratios: [], quote: "United MileagePlus 1:1" };
  const { writes, report } = buildWrites({ source: "us/programs/chase-ur", rows: [{ row, to: "global/programs/united-mileageplus", proposal: null, url: "https://x", sourceKind: "official-page", cardRatios: [] }], today: LONG_AFTER_ANY_RECORDED_DATE, store });
  assert.deepEqual(report.filled.map((f) => f.fields), [["ratio"]]);
  assert.deepEqual(report.changed.map((c) => c.changes.map((x) => x.field)), [["minimum"]]);
  for (const timeline of writes.values()) writeTimeline(dataDir, timeline);
  assert.deepEqual(validate(dataDir, { today: LONG_AFTER_ANY_RECORDED_DATE }), []);
});

test("a route with a card-specific ratio on the shipped data passes validation", () => {
  const dataDir = copyOfShippedData();
  writeRoute(dataDir, "us/programs/chase-ur", "global/programs/aeroplan", { ratio_by_card: null });
  const store = diskStore(dataDir);
  const row = { partner: "Aeroplan", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: null, increment: null, fee: null, transfer_time: null, card_ratios: [], quote: "Aeroplan 1:1" };
  const cardRatios = [{ card: "us/cards/chase/sapphire-reserve", ratio: { from: 2, to: 1 } }];
  const { writes, report } = buildWrites({ source: "us/programs/chase-ur", rows: [{ row, to: "global/programs/aeroplan", proposal: null, url: "https://x", sourceKind: "official-page", cardRatios }], today: LONG_AFTER_ANY_RECORDED_DATE, store });
  assert.deepEqual(report.filled.map((f) => f.fields), [["ratio_by_card"]]);
  for (const timeline of writes.values()) writeTimeline(dataDir, timeline);
  assert.deepEqual(validate(dataDir, { today: LONG_AFTER_ANY_RECORDED_DATE }), []);
});

test("a carrier given its program by a partner run passes validation", () => {
  const dataDir = copyOfShippedData();
  for (const id of ["global/programs/test-only-air-miles", "us/transfers/amex-mr/test-only-air-miles"]) rmSync(join(dataDir, `${id}.json`), { force: true });
  writeTimeline(dataDir, {
    $schema: `${SCHEMA_BASE}carrier.schema.json`,
    id: "global/carriers/q0",
    initial: { effective: "2026-01-01", sources: [{ url: "https://alliance.example/members", archive_url: null, type: "primary", kind: "official-page", accessed: "2026-01-01", quote: "Test Only Air" }], state: { iata: "Q0", name: { en: "Test Only Air" }, program: null } },
    events: [],
  });
  const proposal = { name: "Test Only Air Miles", kind: "airline" as const, slug: "test-only-air-miles", programName: "Test Only Air Miles", iata: "Q0", carrierName: "Test Only Air" };
  const row = { partner: "Test Only Air Miles", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: null, transfer_time: null, card_ratios: [], quote: "Test Only Air Miles 1:1" };
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row, to: "global/programs/test-only-air-miles", proposal, url: "https://x", sourceKind: "official-page", cardRatios: [] }], today: LONG_AFTER_ANY_RECORDED_DATE, store: diskStore(dataDir) });
  assert.deepEqual(report.carriersFilled, [{ carrier: "global/carriers/q0", program: "global/programs/test-only-air-miles" }]);
  for (const timeline of writes.values()) writeTimeline(dataDir, timeline);
  assert.deepEqual(validate(dataDir, { today: LONG_AFTER_ANY_RECORDED_DATE }), []);
});
