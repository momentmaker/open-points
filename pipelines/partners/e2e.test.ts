import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { formatJson } from "../../src/canonical.js";
import { validate } from "../../src/validate.js";
import { buildWrites, diskStore } from "./records.js";

function forgetRatio(path: string): void {
  const route = JSON.parse(readFileSync(path, "utf-8"));
  route.events = [];
  route.initial.state.ratio = null;
  writeFileSync(path, formatJson(route));
}

test("records built from a partner page pass the dataset's validation", () => {
  const root = mkdtempSync(join(tmpdir(), "partners-e2e-"));
  cpSync(join(import.meta.dirname, "../../data"), join(root, "data"), { recursive: true });
  const store = diskStore(join(root, "data"));
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const row = { partner: "Delta SkyMiles", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: { per_points: 10000, amount_minor: 600, currency: "USD", cap_minor: 9900 }, transfer_time: null, card_ratios: [], quote: "Delta SkyMiles 1:1" };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row, to: "global/programs/delta-skymiles", proposal, url: "https://x", sourceKind: "official-page", cardRatios: [] }], today: "2026-12-05", store });
  for (const [id, timeline] of writes) {
    const path = join(root, "data", `${id}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, formatJson(timeline));
  }
  assert.deepEqual(validate(join(root, "data")), []);
});

test("a route with a filled value and a changed value on the shipped data passes validation", () => {
  const root = mkdtempSync(join(tmpdir(), "partners-e2e-"));
  cpSync(join(import.meta.dirname, "../../data"), join(root, "data"), { recursive: true });
  forgetRatio(join(root, "data/us/transfers/chase-ur/united-mileageplus.json"));
  const store = diskStore(join(root, "data"));
  const row = { partner: "United MileagePlus", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: 2000, increment: null, fee: null, transfer_time: null, card_ratios: [], quote: "United MileagePlus 1:1" };
  const { writes, report } = buildWrites({ source: "us/programs/chase-ur", rows: [{ row, to: "global/programs/united-mileageplus", proposal: null, url: "https://x", sourceKind: "official-page", cardRatios: [] }], today: "2026-12-05", store });
  assert.deepEqual(report.filled.map((f) => f.fields), [["ratio"]]);
  assert.deepEqual(report.changed.map((c) => c.changes.map((x) => x.field)), [["minimum"]]);
  for (const [id, timeline] of writes) writeFileSync(join(root, "data", `${id}.json`), formatJson(timeline));
  assert.deepEqual(validate(join(root, "data")), []);
});

test("a route with a card-specific ratio on the shipped data passes validation", () => {
  const root = mkdtempSync(join(tmpdir(), "partners-e2e-"));
  cpSync(join(import.meta.dirname, "../../data"), join(root, "data"), { recursive: true });
  const store = diskStore(join(root, "data"));
  const row = { partner: "Aeroplan", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: null, increment: null, fee: null, transfer_time: null, card_ratios: [], quote: "Aeroplan 1:1" };
  const cardRatios = [{ card: "us/cards/chase/sapphire-reserve", ratio: { from: 2, to: 1 } }];
  const { writes, report } = buildWrites({ source: "us/programs/chase-ur", rows: [{ row, to: "global/programs/aeroplan", proposal: null, url: "https://x", sourceKind: "official-page", cardRatios }], today: "2026-12-05", store });
  assert.deepEqual(report.filled.map((f) => f.fields), [["ratio_by_card"]]);
  for (const [id, timeline] of writes) writeFileSync(join(root, "data", `${id}.json`), formatJson(timeline));
  assert.deepEqual(validate(join(root, "data")), []);
});
