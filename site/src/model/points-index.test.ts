import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { BASIC, PREMIER } from "./fixtures.js";
import { AIR, BANK, HOTEL_PROGRAM, programDataset, SILENT_AIR, SOLO_AIR, transfer } from "./program-fixtures.js";
import { reachIndex, transferRecord } from "./points-index.js";
import { transferLines } from "./transfers.js";

const TODAY = "2026-12-10";
const bankEntry = { bank: BANK, name: "Test Points", path: "/programs/test-points/" };

test("reachIndex lists each airline program's bank currencies with the transfer's ratio and gate", () => {
  const reach = reachIndex(programDataset(), TODAY);
  assert.deepEqual(reach[AIR], [{ ...bankEntry, ratio: "1:1", onlyCards: ["test-bank/premier"], cardRuleRecorded: true, otherRatios: [] }]);
  assert.deepEqual(reach[SILENT_AIR], [{ ...bankEntry, ratio: null, onlyCards: null, cardRuleRecorded: true, otherRatios: [] }]);
});

test("reachIndex leaves out ended transfers, non-bank sources and non-airline programs", () => {
  const reach = reachIndex(programDataset(), TODAY);
  assert.equal(Object.hasOwn(reach, SOLO_AIR), false);
  assert.equal(Object.hasOwn(reach, HOTEL_PROGRAM), false);
  assert.ok(reach[AIR]!.every((entry) => entry.bank === BANK));
});

test("reachIndex marks an unrecorded card rule", () => {
  const reach = reachIndex(programDataset([transfer(BANK, AIR, { requires_any_card: null })]), TODAY);
  assert.deepEqual(reach[AIR], [{ ...bankEntry, ratio: "1:1", onlyCards: null, cardRuleRecorded: false, otherRatios: [] }]);
});

test("reachIndex lists the other ratios some cards get, with the cards' names", () => {
  const reach = reachIndex(programDataset([transfer(BANK, AIR, { ratio_by_card: { [BASIC]: { from: 4, to: 3 }, [PREMIER]: { from: 1, to: 1 } } })]), TODAY);
  assert.deepEqual(reach[AIR]?.[0]?.otherRatios, [{ ratio: "4:3", cards: ["Test Bank Basic"] }]);
});

test("real data: reachIndex agrees with the transfer reader for every active bank transfer", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const reach = reachIndex(dataset, TODAY);
  let checked = 0;
  for (const line of transferLines(dataset, TODAY)) {
    if (line.status !== "active" || line.fromType !== "bank" || !Object.hasOwn(reach, line.to.id)) continue;
    const entry = reach[line.to.id]!.find((e) => e.bank === line.from.id);
    const record = transferRecord(line);
    assert.deepEqual(entry && [entry.ratio, entry.onlyCards, entry.cardRuleRecorded], [record.ratio, record.onlyCards, record.cardRuleRecorded], line.id);
    checked += 1;
  }
  assert.ok(checked > 20, `checked ${checked}`);
});
