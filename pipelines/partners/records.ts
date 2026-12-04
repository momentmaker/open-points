import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { toWindow } from "../../src/dates.js";
import { deepEqual } from "../../src/pointer.js";
import { asOf, isVerified, replay, type Source, type Timeline } from "../../src/replay.js";
import { SCHEMA_BASE } from "../../src/schema.js";
import { eventKey, shortQuote } from "../backfill/assemble.js";
import { normalizeName, type AliasTable, type Proposal } from "./aliases.js";
import type { PartnerRow } from "./extract.js";

export interface RecordStore {
  read(id: string): Timeline | null;
  idsUnder(prefix: string): string[];
}

export function diskStore(dataDir: string): RecordStore {
  return {
    read: (id) => {
      const path = join(dataDir, `${id}.json`);
      return existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as Timeline) : null;
    },
    idsUnder: (prefix) => {
      const dir = join(dataDir, prefix);
      if (!existsSync(dir)) return [];
      return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => `${prefix}${f.slice(0, -5)}`).sort();
    },
  };
}

export type SourceKind = "official-page" | "blog";

export interface CardRatio {
  card: string;
  ratio: { from: number; to: number };
}

export interface ResolvedRow {
  row: PartnerRow;
  to: string;
  proposal: Proposal | null;
  url: string;
  sourceKind: SourceKind;
  cardRatios: CardRatio[];
}

export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface PartnerReport {
  added: { to: string; row: PartnerRow; sourceKind: SourceKind; cardRatios: CardRatio[] }[];
  changed: { to: string; changes: FieldChange[]; row: PartnerRow; sourceKind: SourceKind }[];
  filled: { to: string; fields: string[]; row: PartnerRow }[];
  carriersFilled: { carrier: string; program: string }[];
  reverified: string[];
  unchanged: string[];
  missing: string[];
  proposed: Proposal[];
  aliasesMatched: { name: string; to: string }[];
  conflicts: string[];
}

const slugOf = (id: string): string => id.split("/").at(-1) as string;
const countryOf = (id: string): string => id.split("/")[0];

export function transferId(source: string, to: string): string {
  return `${countryOf(source)}/transfers/${slugOf(source)}/${slugOf(to)}`;
}

function record(kind: string, id: string, state: Record<string, unknown>, sources: Source[], today: string): Timeline {
  return { $schema: `${SCHEMA_BASE}${kind}.schema.json`, id, initial: { effective: today, state, sources }, events: [] };
}

function ratioByCard(cardRatios: CardRatio[]): Record<string, { from: number; to: number }> | null {
  if (cardRatios.length === 0) return null;
  return Object.fromEntries([...cardRatios].sort((a, b) => (a.card < b.card ? -1 : a.card > b.card ? 1 : 0)).map((c) => [c.card, c.ratio]));
}

function transferState(source: string, to: string, row: PartnerRow, cardRatios: CardRatio[]): Record<string, unknown> {
  return {
    from: source,
    to,
    ratio: { from: row.ratio_from, to: row.ratio_to },
    block_bonus: null,
    minimum: row.minimum,
    increment: row.increment,
    fee: row.fee
      ? {
          per_points: row.fee.per_points,
          amount: { amount: row.fee.amount_minor, currency: row.fee.currency },
          cap: row.fee.cap_minor === null ? null : { amount: row.fee.cap_minor, currency: row.fee.currency },
        }
      : null,
    annual_cap: null,
    transfer_time: row.transfer_time,
    requires_any_card: null,
    ratio_by_card: ratioByCard(cardRatios),
    status: "active",
  };
}

function withUnmentionedCards(stated: CardRatio[], stored: unknown, report: (card: string) => void): Record<string, CardRatio["ratio"]> | null {
  const unmentioned = Object.entries((stored ?? {}) as Record<string, CardRatio["ratio"]>).filter(([card]) => !stated.some((c) => c.card === card));
  for (const [card] of unmentioned) report(card);
  return ratioByCard([...stated, ...unmentioned.map(([card, ratio]) => ({ card, ratio }))]);
}

const STATED_WHEN_GIVEN = ["ratio_by_card", "minimum", "increment", "fee", "transfer_time"];

function statedFields(state: Record<string, unknown>): string[] {
  return ["ratio", ...STATED_WHEN_GIVEN.filter((field) => state[field] !== null)];
}

function statesEveryKnownValue(current: Record<string, unknown>, stated: Record<string, unknown>): boolean {
  return ["ratio", ...STATED_WHEN_GIVEN].every((field) => (current[field] ?? null) === null || deepEqual(current[field], stated[field]));
}

function touchedByEvent(t: Timeline, field: string): boolean {
  return t.events.some((e) => e.changes.some((c) => c.path === `/${field}` || c.path.startsWith(`/${field}/`)));
}

function laterChange(t: Timeline, field: string, today: string): string | null {
  const starts = t.events
    .filter((e) => e.changes.some((c) => c.path === `/${field}` || c.path.startsWith(`/${field}/`)))
    .map((e) => toWindow(e.effective).start)
    .filter((start) => start > today)
    .sort();
  return starts[0] ?? null;
}

function lastRead(t: Timeline, today: string): string {
  const windows = [t.initial.effective, ...t.events.map((e) => e.effective)].map(toWindow).filter((w) => w.start <= today);
  return windows.map((w) => w.end).sort().at(-1) as string;
}

function currentState(id: string, t: Timeline, today: string): Record<string, unknown> | null {
  const { state, errors } = asOf(t, today, "new");
  if (errors.length > 0) throw new Error(`${id}: stored record doesn't replay: ${errors[0].message}`);
  return state as Record<string, unknown> | null;
}

const carrierIdOf = (iata: string): string => `global/carriers/${iata.toLowerCase()}`;

function programRunBy(iata: string | null, store: RecordStore, today: string): string | null {
  if (!iata) return null;
  const id = carrierIdOf(iata);
  const carrier = store.read(id);
  if (!carrier) return null;
  const program = currentState(id, carrier, today)?.program;
  return typeof program === "string" && program !== "none" ? program : null;
}

export function buildWrites(input: { source: string; rows: ResolvedRow[]; today: string; store: RecordStore }): {
  writes: Map<string, Timeline>;
  aliases: AliasTable;
  report: PartnerReport;
} {
  const { source, today, store } = input;
  const writes = new Map<string, Timeline>();
  const aliases: AliasTable = {};
  const report: PartnerReport = { added: [], changed: [], filled: [], carriersFilled: [], reverified: [], unchanged: [], missing: [], proposed: [], aliasesMatched: [], conflicts: [] };
  const seen = new Map<string, string>();
  const cite = ({ row, url, sourceKind }: ResolvedRow): Source =>
    sourceKind === "blog"
      ? { url, archive_url: null, type: "secondary", kind: "blog", accessed: today, quote: null }
      : { url, archive_url: null, type: "primary", kind: "official-page", accessed: today, quote: shortQuote(row.quote) };
  const citeAsSecondary = ({ url, sourceKind }: ResolvedRow): Source => ({ url, archive_url: null, type: "secondary", kind: sourceKind === "blog" ? "blog" : "official-page", accessed: today, quote: null });

  for (const resolved of input.rows) {
    const { row, proposal, sourceKind, cardRatios } = resolved;
    const carrierProgram = proposal ? programRunBy(proposal.iata, store, today) : null;
    const to = carrierProgram ?? resolved.to;
    if (proposal?.kind === "airline" && !proposal.iata && !store.read(to)) {
      report.conflicts.push(`"${proposal.name}": proposed as an airline program with no operating airline; write the program by hand (retail for a coalition program) and add an alias`);
      continue;
    }
    const id = transferId(source, to);
    const earlier = seen.get(id);
    if (earlier !== undefined) {
      report.conflicts.push(`"${row.partner}" and "${earlier}" both resolve to ${to}; kept the first and skipped "${row.partner}"`);
      continue;
    }
    seen.set(id, row.partner);

    if (proposal && (carrierProgram || store.read(to))) {
      aliases[normalizeName(proposal.name)] = to;
      report.aliasesMatched.push({ name: proposal.name, to });
    } else if (proposal) {
      report.proposed.push(proposal);
      aliases[normalizeName(proposal.name)] = to;
      const carrierId = proposal.iata ? carrierIdOf(proposal.iata) : null;
      writes.set(
        to,
        record(
          "program",
          to,
          {
            name: { en: proposal.programName },
            type: proposal.kind,
            operator: carrierId ?? "none",
            pooling: null,
            bookable: proposal.kind === "airline" ? { default: "alliance", include: null, exclude: null } : "none",
            links: { official: null },
          },
          [citeAsSecondary(resolved)],
          today,
        ),
      );
      if (carrierId) {
        const carrier = store.read(carrierId);
        if (writes.has(carrierId)) {
          report.conflicts.push(`carrier ${proposal.iata} is already proposed in this run for ${writes.get(carrierId)?.initial.state.program}; did not point it at ${to}`);
        } else if (!carrier) {
          writes.set(carrierId, record("carrier", carrierId, { iata: proposal.iata, name: { en: proposal.carrierName ?? proposal.programName }, program: to }, [citeAsSecondary(resolved)], today));
        } else if (currentState(carrierId, carrier, today)?.program !== null) {
          report.conflicts.push(`carrier ${proposal.iata} already exists; kept it and did not point it at ${to}`);
        } else if (touchedByEvent(carrier, "program")) {
          report.conflicts.push(`${carrierId}: program is unknown in an earlier state; fill it by hand`);
        } else {
          const filled = structuredClone(carrier);
          filled.initial.state.program = to;
          filled.initial.sources.push(citeAsSecondary(resolved));
          writes.set(carrierId, filled);
          report.carriersFilled.push({ carrier: carrierId, program: to });
        }
      }
    }

    const stated = transferState(source, to, row, cardRatios);
    const existing = store.read(id);
    if (!existing) {
      writes.set(id, record("transfer", id, stated, [cite(resolved)], today));
      report.added.push({ to, row, sourceKind, cardRatios });
      continue;
    }
    const current = currentState(id, existing, today);
    const read = lastRead(existing, today);
    if (!current || read > today) {
      report.conflicts.push(`${to}: stored history is dated after today; left unchanged`);
      continue;
    }
    const state = { ...stated };
    if (state.ratio_by_card !== null) {
      state.ratio_by_card = withUnmentionedCards(cardRatios, current.ratio_by_card, (card) => report.conflicts.push(`${to}: card ${card} isn't on the page; its ratio was kept`));
    }
    const verified = isVerified(existing.initial.sources);
    const blogIntoVerified = sourceKind === "blog" && verified;
    const fills: string[] = [];
    const changes: FieldChange[] = [];
    for (const field of statedFields(state)) {
      const stored = current[field] ?? null;
      if (deepEqual(stored, state[field])) continue;
      const later = laterChange(existing, field, today);
      if (later) report.conflicts.push(`${to}: ${field} already has a change recorded for ${later}; left unchanged`);
      else if (stored !== null) changes.push({ field, from: stored, to: state[field] });
      else if (touchedByEvent(existing, field)) report.conflicts.push(`${to}: ${field} is unknown in an earlier state; fill it by hand`);
      else if (blogIntoVerified) report.conflicts.push(`${to}: ${field} is known only from a blog; fill it by hand`);
      else fills.push(field);
    }
    const reverifies = sourceKind === "official-page" && !verified && existing.events.length === 0 && changes.length === 0 && statesEveryKnownValue(current, stated);
    if (fills.length === 0 && changes.length === 0 && !reverifies) {
      report.unchanged.push(to);
      continue;
    }
    const next = structuredClone(existing);
    if (fills.length > 0) {
      for (const field of fills) next.initial.state[field] = state[field];
      report.filled.push({ to, fields: fills, row });
    }
    if (reverifies) {
      next.initial.sources.push(cite(resolved));
      report.reverified.push(to);
    } else if (fills.length > 0) {
      next.initial.sources.push(verified ? cite(resolved) : citeAsSecondary(resolved));
    }
    if (changes.length > 0) {
      const effective = { not_before: read, not_after: today };
      next.events.push({
        key: eventKey(effective, `/${changes[0].field}`, new Set(existing.events.map((e) => e.key))),
        announced: null,
        effective,
        audience: "all",
        changes: changes.map((c) => ({ op: "set" as const, path: `/${c.field}`, from: c.from, to: c.to })),
        sources: [cite(resolved)],
        note: `Read from the partner page on ${today}; unchanged when last read on ${effective.not_before}.`,
      });
      report.changed.push({ to, changes, row, sourceKind });
    }
    writes.set(id, next);
  }

  const prefix = `${countryOf(source)}/transfers/${slugOf(source)}/`;
  for (const id of store.idsUnder(prefix)) {
    if (!seen.has(id)) report.missing.push((replay(store.read(id) as Timeline, "new").state as { to: string }).to);
  }
  return { writes, aliases, report };
}
