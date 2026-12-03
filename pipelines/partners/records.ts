import { deepEqual } from "../../src/pointer.js";
import { replay, type Source, type Timeline } from "../../src/replay.js";
import { SCHEMA_BASE } from "../../src/schema.js";
import { eventKey, shortQuote } from "../backfill/assemble.js";
import { normalizeName, type AliasTable, type Proposal } from "./aliases.js";
import type { PartnerRow } from "./extract.js";

export interface RecordStore {
  read(id: string): Timeline | null;
  idsUnder(prefix: string): string[];
}

export interface ResolvedRow {
  row: PartnerRow;
  to: string;
  proposal: Proposal | null;
}

export interface PartnerReport {
  added: { to: string; row: PartnerRow }[];
  changed: { to: string; fields: string[]; row: PartnerRow }[];
  unchanged: string[];
  missing: string[];
  proposed: Proposal[];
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

function transferState(source: string, to: string, row: PartnerRow): Record<string, unknown> {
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
    status: "active",
  };
}

function lastRead(t: Timeline): string {
  const ends = [t.initial.effective, ...t.events.map((e) => e.effective)].map((e) => (typeof e === "string" ? e : e.not_after));
  return ends.sort().at(-1) as string;
}

export function buildWrites(input: { source: string; rows: ResolvedRow[]; pageUrl: string; today: string; store: RecordStore }): {
  writes: Map<string, Timeline>;
  aliases: AliasTable;
  report: PartnerReport;
} {
  const { source, pageUrl, today, store } = input;
  const writes = new Map<string, Timeline>();
  const aliases: AliasTable = {};
  const report: PartnerReport = { added: [], changed: [], unchanged: [], missing: [], proposed: [], conflicts: [] };
  const seen = new Map<string, string>();
  const cite = (row: PartnerRow): Source => ({ url: pageUrl, archive_url: null, type: "primary", kind: "official-page", accessed: today, quote: shortQuote(row.quote) });

  for (const { row, to, proposal } of input.rows) {
    const id = transferId(source, to);
    const earlier = seen.get(id);
    if (earlier !== undefined) {
      report.conflicts.push(`"${row.partner}" and "${earlier}" both resolve to ${to}; kept the first and skipped "${row.partner}"`);
      continue;
    }
    seen.set(id, row.partner);

    if (proposal && !store.read(to) && !writes.has(to)) {
      report.proposed.push(proposal);
      aliases[normalizeName(proposal.name)] = to;
      const carrierId = proposal.iata ? `global/carriers/${proposal.iata.toLowerCase()}` : null;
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
          [cite(row)],
          today,
        ),
      );
      if (carrierId) {
        if (store.read(carrierId)) {
          report.conflicts.push(`carrier ${proposal.iata} already exists; kept it and did not point it at ${to}`);
        } else {
          writes.set(carrierId, record("carrier", carrierId, { iata: proposal.iata, name: { en: proposal.carrierName ?? proposal.programName }, program: to }, [cite(row)], today));
        }
      }
    }

    const state = transferState(source, to, row);
    const existing = store.read(id);
    if (!existing) {
      writes.set(id, record("transfer", id, state, [cite(row)], today));
      report.added.push({ to, row });
      continue;
    }
    const current = replay(existing, "new").state as Record<string, unknown>;
    const fields = Object.keys(state).filter((k) => !deepEqual(current[k], state[k]));
    if (fields.length === 0) {
      report.unchanged.push(to);
      continue;
    }
    const next = structuredClone(existing);
    const effective = { not_before: lastRead(existing), not_after: today };
    next.events.push({
      key: eventKey(effective, `/${fields[0]}`, new Set(existing.events.map((e) => e.key))),
      announced: null,
      effective,
      audience: "all",
      changes: fields.map((k) => ({ op: "set" as const, path: `/${k}`, from: current[k], to: state[k] })),
      sources: [cite(row)],
      note: `Read from the partner page on ${today}; unchanged when last read on ${effective.not_before}.`,
    });
    writes.set(id, next);
    report.changed.push({ to, fields, row });
  }

  const prefix = `${countryOf(source)}/transfers/${slugOf(source)}/`;
  for (const id of store.idsUnder(prefix)) {
    if (!seen.has(id)) report.missing.push((replay(store.read(id) as Timeline, "new").state as { to: string }).to);
  }
  return { writes, aliases, report };
}
