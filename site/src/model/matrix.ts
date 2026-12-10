import type { Dataset } from "../../../src/dataset.js";
import { date, listText, plural } from "../lib/format.js";
import { entityBasics, named, type Named } from "./entity.js";
import { byName, PROGRAM_GROUPS, slugOf, statesOf, type ProgramType } from "./program.js";
import { cardsKey, NO_FEE, programType, ratioGroups, sharedGate, transferLines, type TransferLine } from "./transfers.js";

type NoteBody = { kind: "gate"; cards: Named[] } | { kind: "unrecorded" } | { kind: "ratio"; ratio: string; cards: Named[] } | { kind: "fee"; fee: string };

export type MatrixNote = NoteBody & { n: number; firstCell: string };

export interface MatrixCell {
  id: string;
  anchor: string;
  text: string;
  notes: number[];
}

export interface MatrixGroup {
  type: ProgramType;
  label: string;
  programs: Named[];
}

export interface MatrixRow {
  bank: Named;
  cells: (MatrixCell | null)[];
  sharedGate: { n: number; cards: Named[] } | null;
  transfers: number;
  partners: { type: ProgramType; label: string; items: { program: Named; cell: MatrixCell }[] }[];
}

export interface TransferMatrix {
  groups: MatrixGroup[];
  columns: Named[];
  rows: MatrixRow[];
  notes: MatrixNote[];
  noTransfers: Named[];
  transfers: number;
  summary: string;
  lastChanged: string | null;
}

const NOUN: Record<ProgramType, string> = { bank: "bank program", airline: "airline program", hotel: "hotel program", retail: "other program" };

export const groupCount = (g: MatrixGroup) => plural(g.programs.length, NOUN[g.type]);

function noteKey(note: NoteBody): string {
  if (note.kind === "gate") return `gate ${cardsKey(note.cards)}`;
  if (note.kind === "unrecorded") return "unrecorded";
  if (note.kind === "ratio") return `ratio ${note.ratio} ${cardsKey(note.cards)}`;
  return `fee ${note.fee}`;
}

function notesOf(line: TransferLine): NoteBody[] {
  const gate: NoteBody[] = line.requiresAnyCard ? [{ kind: "gate", cards: line.requiresAnyCard }] : line.cardRuleRecorded ? [] : [{ kind: "unrecorded" }];
  const ratios: NoteBody[] = ratioGroups(line).map((g) => ({ kind: "ratio", ratio: g.ratio, cards: g.cards }));
  const fee: NoteBody[] = line.fee !== null && line.fee !== NO_FEE ? [{ kind: "fee", fee: line.fee }] : [];
  return [...gate, ...ratios, ...fee];
}

class Notes {
  readonly list: MatrixNote[] = [];
  private readonly numbers = new Map<string, number>();

  number(note: NoteBody, cell: string): number {
    const key = noteKey(note);
    const found = this.numbers.get(key);
    if (found !== undefined) return found;
    const n = this.list.length + 1;
    this.numbers.set(key, n);
    this.list.push({ ...note, n, firstCell: cell });
    return n;
  }
}

function columnGroups(dataset: Dataset, lines: TransferLine[], today: string): MatrixGroup[] {
  const programs = new Map(lines.map((l) => [l.to.id, l.to]));
  const typed = [...programs.values()].map((p) => ({ program: p, type: programType(dataset, p.id, today) as ProgramType }));
  return PROGRAM_GROUPS.map((g) => ({ ...g, programs: typed.filter((t) => t.type === g.type).map((t) => t.program).sort(byName) })).filter((g) => g.programs.length > 0);
}

function rowOf(bank: Named, lines: TransferLine[], groups: MatrixGroup[], notes: Notes): MatrixRow {
  const byTo = new Map<string, TransferLine>();
  for (const line of lines) {
    if (byTo.has(line.to.id)) throw new Error(`${bank.id} has two open transfers to ${line.to.id}`);
    byTo.set(line.to.id, line);
  }
  const cellOf = (program: Named): MatrixCell | null => {
    const line = byTo.get(program.id);
    if (!line) return null;
    const anchor = `cell-${slugOf(bank.id)}_${slugOf(program.id)}`;
    return { id: line.id, anchor, text: line.ratio ?? "Not recorded", notes: notesOf(line).map((note) => notes.number(note, anchor)) };
  };
  const cells = new Map(groups.flatMap((g) => g.programs).map((program) => [program.id, cellOf(program)]));
  const partners = groups.map((g) => ({
    type: g.type,
    label: g.label,
    items: g.programs.flatMap((program) => {
      const cell = cells.get(program.id);
      return cell ? [{ program, cell }] : [];
    }),
  }));
  const shared = sharedGate(lines);
  const sharedCell = [...cells.values()].find((c) => c !== null);
  return {
    bank,
    cells: [...cells.values()],
    sharedGate: shared && sharedCell ? { n: notes.number({ kind: "gate", cards: shared }, sharedCell.anchor), cards: shared } : null,
    transfers: lines.length,
    partners: partners.filter((p) => p.items.length > 0),
  };
}

const everyOf = (n: number) => (n === 2 ? "both" : `all ${n}`);

function widestText(rows: MatrixRow[], columns: Named[]): string {
  const reach = columns.map((program, i) => ({ program, banks: rows.filter((r) => r.cells[i] !== null).length }));
  const most = Math.max(...reach.map((r) => r.banks));
  const names = listText(reach.filter((r) => r.banks === most).map((r) => r.program.name));
  const verb = reach.filter((r) => r.banks === most).length === 1 ? "takes" : "take";
  if (most === rows.length) return `${names} ${verb} points from ${everyOf(rows.length)} bank currencies.`;
  return `${names} ${verb} points from ${most} of the ${rows.length} bank currencies, the most of any partner.`;
}

function cautionText(lines: TransferLine[]): string {
  const count = (test: (l: TransferLine) => boolean) => lines.filter(test).length;
  const parts = [
    [count((l) => l.requiresAnyCard !== null), "is open only to certain cards", "are open only to certain cards"],
    [count((l) => !l.cardRuleRecorded), "has no card rule recorded", "have no card rule recorded"],
    [count((l) => ratioGroups(l).length > 0), "gives some cards a different ratio", "give some cards a different ratio"],
    [count((l) => l.fee !== null && l.fee !== NO_FEE), "charges a fee", "charge a fee"],
    [count((l) => l.ratio === null), "has no ratio recorded", "have no ratio recorded"],
  ] as const;
  const said = parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  return said.length > 0 ? `Of these, ${listText(said)}.` : "";
}

function summarize(groups: MatrixGroup[], rows: MatrixRow[], columns: Named[], lines: TransferLine[], today: string): string {
  const asOf = `As of ${date(today)}`;
  if (rows.length === 0) return `${asOf}, we haven't recorded an open transfer from any bank currency.`;
  const reached = listText(groups.map(groupCount));
  const head = `${asOf}, ${plural(rows.length, "bank currency", "bank currencies")} transfer to ${reached}, ${plural(lines.length, "transfer")} in all.`;
  return [head, cautionText(lines), widestText(rows, columns)].filter(Boolean).join(" ");
}

function lastChangedOf(dataset: Dataset, lines: TransferLine[], today: string): string | null {
  const dates = lines.map((l) => entityBasics(dataset, l.id, today)?.lastChanged).filter((d): d is string => d !== undefined);
  return dates.length > 0 ? dates.reduce((a, b) => (a > b ? a : b)) : null;
}

export function transferMatrix(dataset: Dataset, today: string): TransferMatrix {
  const fromBanks = transferLines(dataset, today).filter((l) => l.fromType === "bank");
  const open = fromBanks.filter((l) => l.status === "active");
  const groups = columnGroups(dataset, open, today);
  const columns = groups.flatMap((g) => g.programs);
  const banks = statesOf(dataset, "program", today)
    .filter(([, state]) => state.type === "bank")
    .map(([id]) => named(dataset, id, today))
    .sort(byName);
  const notes = new Notes();
  const rows = banks
    .map((bank) => ({ bank, lines: open.filter((l) => l.from.id === bank.id) }))
    .filter(({ lines }) => lines.length > 0)
    .map(({ bank, lines }) => rowOf(bank, lines, groups, notes));
  const withRow = new Set(rows.map((r) => r.bank.id));
  return {
    groups,
    columns,
    rows,
    notes: notes.list,
    noTransfers: banks.filter((b) => !withRow.has(b.id)),
    transfers: open.length,
    summary: summarize(groups, rows, columns, open, today),
    lastChanged: lastChangedOf(dataset, fromBanks, today),
  };
}
