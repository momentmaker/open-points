import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset, type Dataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { BASIC, event, PREMIER } from "./fixtures.js";
import { AIR, airline, BANK, HOTEL_PROGRAM, program, programDataset, SILENT_AIR, SOLO_AIR, transfer } from "./program-fixtures.js";
import { transferMatrix, type MatrixCell, type TransferMatrix } from "./matrix.js";

const TODAY = "2026-12-09";
const OTHER_BANK = "us/programs/other-points";
const QUIET_BANK = "us/programs/quiet-points";
const FEE = { amount: { amount: 600, currency: "USD" }, per_points: 10000, cap: { amount: 9900, currency: "USD" } };
const ended = () => event("2026-06-ended", "2026-06-01", [{ op: "set", path: "/status", from: "active", to: "ended" }], { audience: "all" });

function matrixDataset(replace = [] as Parameters<typeof programDataset>[0]): Dataset {
  return programDataset([
    program(OTHER_BANK),
    program(QUIET_BANK),
    transfer(OTHER_BANK, AIR, { fee: FEE }),
    transfer(OTHER_BANK, SOLO_AIR, { ratio: { from: 2, to: 1 } }),
    transfer(QUIET_BANK, AIR, {}, [ended()]),
    ...(replace ?? []),
  ]);
}

const matrix = (ds = matrixDataset()) => transferMatrix(ds, TODAY);

function cell(m: TransferMatrix, bank: string, to: string): MatrixCell | null {
  const row = m.rows.find((r) => r.bank.id === bank);
  const column = m.columns.findIndex((c) => c.id === to);
  if (!row || column < 0) throw new Error(`no cell ${bank} → ${to}`);
  return row.cells[column];
}

test("rows are the bank currencies with an open transfer, by name, each linked", () => {
  assert.deepEqual(matrix().rows.map((r) => r.bank), [
    { id: OTHER_BANK, name: "Other Points", path: "/programs/other-points/" },
    { id: BANK, name: "Test Points", path: "/programs/test-points/" },
  ]);
});

test("a bank currency whose only transfer ended isn't a row; it's listed as having none", () => {
  const m = matrix();
  assert.equal(m.rows.some((r) => r.bank.id === QUIET_BANK), false);
  assert.deepEqual(m.noTransfers.map((b) => b.id), [QUIET_BANK]);
});

test("a hotel program's own transfers out don't make it a row", () => {
  assert.equal(matrix().rows.some((r) => r.bank.id === HOTEL_PROGRAM), false);
});

test("columns are the programs bank currencies transfer to, airlines then hotels, by name, each linked", () => {
  const m = matrix();
  assert.deepEqual(m.groups.map((g) => [g.type, g.label, g.programs.map((p) => p.name)]), [
    ["airline", "Airline programs", ["Silent Air", "Solo Air", "Test Air"]],
    ["hotel", "Hotel programs", ["Test Hotel"]],
  ]);
  assert.deepEqual(m.columns.map((c) => c.path), ["/programs/silent-air/", "/programs/solo-air/", "/programs/test-air/", "/programs/test-hotel/"]);
});

test("a program only an ended transfer reaches isn't a column", () => {
  const ds = programDataset();
  assert.equal(transferMatrix(ds, TODAY).columns.some((c) => c.id === SOLO_AIR), false);
});

test("an ended transfer is an empty cell, never an open one", () => {
  assert.equal(cell(matrix(), BANK, SOLO_AIR), null);
  assert.deepEqual(cell(matrix(), OTHER_BANK, SOLO_AIR), { id: "us/transfers/other-points/solo-air", anchor: "cell-other-points_solo-air", text: "2:1", notes: [] });
});

test("a pair with no transfer is an empty cell", () => {
  assert.equal(cell(matrix(), OTHER_BANK, HOTEL_PROGRAM), null);
  assert.equal(cell(matrix(), OTHER_BANK, SILENT_AIR), null);
});

test("a transfer with no recorded ratio reads Not recorded, never 1:1", () => {
  assert.equal(cell(matrix(), BANK, SILENT_AIR)?.text, "Not recorded");
});

test("a transfer only some cards can make shows its ratio and a note naming those cards", () => {
  const m = matrix();
  const gated = cell(m, BANK, AIR)!;
  assert.equal(gated.text, "1:1");
  assert.equal(gated.notes.length, 1);
  const note = m.notes.find((n) => n.n === gated.notes[0]);
  assert.deepEqual(note, { n: gated.notes[0], firstCell: "cell-test-points_test-air", kind: "gate", cards: [{ id: PREMIER, name: "Test Bank Premier", path: "/cards/test-bank/premier/" }] });
});

test("a transfer some cards make at another ratio shows the default and a note with the other ratio and cards", () => {
  const m = matrix();
  const perCard = cell(m, BANK, HOTEL_PROGRAM)!;
  assert.equal(perCard.text, "1:1");
  assert.deepEqual(m.notes.find((n) => n.n === perCard.notes[0]), { n: perCard.notes[0], firstCell: "cell-test-points_test-hotel", kind: "ratio", ratio: "4:3", cards: [{ id: BASIC, name: "Test Bank Basic", path: "/cards/test-bank/basic/" }] });
});

test("a transfer that charges a fee carries a fee note; no fee or an unrecorded one carries none", () => {
  const m = matrix();
  const charged = cell(m, OTHER_BANK, AIR)!;
  assert.deepEqual(m.notes.find((n) => n.n === charged.notes[0]), { n: charged.notes[0], firstCell: "cell-other-points_test-air", kind: "fee", fee: "$6 per 10,000 points, up to $99" });
  const free = matrix(matrixDataset([transfer(OTHER_BANK, AIR, { fee: "none" })]));
  assert.deepEqual(cell(free, OTHER_BANK, AIR)?.notes, []);
  assert.deepEqual(cell(free, OTHER_BANK, SOLO_AIR)?.notes, []);
});

test("a transfer whose card rule isn't recorded carries a note saying so, and the summary counts it", () => {
  const m = matrix(matrixDataset([transfer(OTHER_BANK, SOLO_AIR, { ratio: { from: 2, to: 1 }, requires_any_card: null })]));
  const unknown = cell(m, OTHER_BANK, SOLO_AIR)!;
  assert.deepEqual(unknown.notes.map((n) => m.notes.find((x) => x.n === n)?.kind), ["unrecorded"]);
  assert.match(m.summary, /1 has no card rule recorded/);
});

test("notes are numbered in reading order, and the same note is shared, not repeated", () => {
  const ds = matrixDataset([transfer(OTHER_BANK, HOTEL_PROGRAM, { requires_any_card: [PREMIER] })]);
  const m = transferMatrix(ds, TODAY);
  assert.deepEqual(m.notes.map((n) => [n.n, n.kind]), [[1, "fee"], [2, "gate"], [3, "ratio"]]);
  assert.deepEqual(cell(m, OTHER_BANK, AIR)?.notes, [1]);
  assert.deepEqual(cell(m, OTHER_BANK, HOTEL_PROGRAM)?.notes, [2]);
  assert.deepEqual(cell(m, BANK, AIR)?.notes, [2]);
  assert.deepEqual(cell(m, BANK, HOTEL_PROGRAM)?.notes, [3]);
});

test("each note points back to the first cell that cites it, in reading order", () => {
  const ds = matrixDataset([transfer(OTHER_BANK, HOTEL_PROGRAM, { requires_any_card: [PREMIER] })]);
  const m = transferMatrix(ds, TODAY);
  assert.deepEqual(m.notes.map((n) => [n.n, n.firstCell]), [[1, "cell-other-points_test-air"], [2, "cell-other-points_test-hotel"], [3, "cell-test-points_test-hotel"]]);
});

test("cell anchors stay unique where bank and program slugs joined by a hyphen would collide", () => {
  const ds = matrixDataset([
    program("us/programs/test"),
    airline("global/programs/air", "global/carriers/ta", null),
    airline("global/programs/points-air", "global/carriers/ta", null),
    transfer(BANK, "global/programs/air"),
    transfer("us/programs/test", "global/programs/points-air"),
  ]);
  const anchors = transferMatrix(ds, TODAY).rows.flatMap((r) => r.cells).flatMap((c) => (c ? [c.anchor] : []));
  assert.ok(anchors.includes("cell-test-points_air") && anchors.includes("cell-test_points-air"));
  assert.equal(new Set(anchors).size, anchors.length);
});

test("every cell anchor in the real matrix is unique", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const anchors = transferMatrix(dataset, TODAY).rows.flatMap((r) => r.cells).flatMap((c) => (c ? [c.anchor] : []));
  assert.ok(anchors.length > 100);
  assert.equal(new Set(anchors).size, anchors.length);
});

test("a gated transfer with its own ratios carries both notes, gate first", () => {
  const ds = matrixDataset([transfer(BANK, HOTEL_PROGRAM, { requires_any_card: [PREMIER, BASIC], ratio_by_card: { [BASIC]: { from: 4, to: 3 } } })]);
  const m = transferMatrix(ds, TODAY);
  const both = cell(m, BANK, HOTEL_PROGRAM)!;
  assert.deepEqual(both.notes.map((n) => m.notes.find((x) => x.n === n)?.kind), ["gate", "ratio"]);
});

test("a row whose every transfer needs the same cards names that note once for the row", () => {
  const gate = { requires_any_card: [PREMIER] };
  const ds = programDataset([transfer(BANK, HOTEL_PROGRAM, gate), transfer(BANK, SILENT_AIR, { ...gate, ratio: null })]);
  const row = transferMatrix(ds, TODAY).rows.find((r) => r.bank.id === BANK)!;
  const shared = row.cells.find((c) => c !== null)!.notes[0];
  assert.deepEqual(row.sharedGate, { n: shared, cards: [{ id: PREMIER, name: "Test Bank Premier", path: "/cards/test-bank/premier/" }] });
  assert.equal(matrix().rows.find((r) => r.bank.id === BANK)?.sharedGate, null);
});

test("each row lists its partners by group for the stacked view, without empty cells", () => {
  const row = matrix().rows.find((r) => r.bank.id === BANK)!;
  assert.deepEqual(row.partners.map((g) => [g.label, g.items.map((i) => [i.program.name, i.cell.text])]), [
    ["Airline programs", [["Silent Air", "Not recorded"], ["Test Air", "1:1"]]],
    ["Hotel programs", [["Test Hotel", "1:1"]]],
  ]);
  assert.equal(row.transfers, 3);
});

test("the summary answers how many bank currencies reach how many programs, and what to watch for", () => {
  assert.equal(
    matrix().summary,
    "As of Dec 9, 2026, 2 bank currencies transfer to 3 airline programs and 1 hotel program, 5 transfers in all. Of these, 1 is open only to certain cards, 1 gives some cards a different ratio, 1 charges a fee and 1 has no ratio recorded. Test Air takes points from both bank currencies.",
  );
});

test("the summary names the most widely reached partners when none reaches every bank currency", () => {
  const ds = matrixDataset([program("us/programs/third-points"), transfer("us/programs/third-points", HOTEL_PROGRAM)]);
  assert.match(transferMatrix(ds, TODAY).summary, /Test Air and Test Hotel take points from 2 of the 3 bank currencies, the most of any partner\.$/);
});

test("the summary says so when no bank currency has a transfer", () => {
  const ds = programDataset([transfer(BANK, AIR, {}, [ended()]), transfer(BANK, HOTEL_PROGRAM, {}, [ended()]), transfer(BANK, SILENT_AIR, {}, [ended()])]);
  const m = transferMatrix(ds, TODAY);
  assert.deepEqual([m.rows, m.columns], [[], []]);
  assert.equal(m.summary, "As of Dec 9, 2026, we haven't recorded an open transfer from any bank currency.");
});

test("the matrix last changed when its newest transfer did, ended ones included", () => {
  assert.equal(matrix().lastChanged, "2026-06-01");
  assert.equal(transferMatrix(programDataset([transfer(BANK, SOLO_AIR)]), TODAY).lastChanged, "2019-01-01");
});
