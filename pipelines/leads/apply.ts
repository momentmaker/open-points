import type { DateSpec } from "../../src/dates.js";
import type { Change } from "../../src/pointer.js";
import { asOf, type Audience, type Source, type Timeline, type TimelineEvent } from "../../src/replay.js";
import type { SchemaValidator } from "../../src/schema.js";
import { checkTimeline, eventKey, windowStart } from "../backfill/assemble.js";
import { describeValue } from "./questions.js";
import { isPrimaryKind, type Lead, type LeadValue } from "./types.js";

export interface LeadOutcome {
  lead: Lead;
  result: "narrowed" | "sourced" | "added" | "already-applied" | "conflicting";
  detail: string;
  eventKey?: string;
}

interface Options {
  validator: SchemaValidator;
  accessed: string;
  program: string;
}

type Offer = { tiers: { spend: { amount: number; currency: string }; months: number; rewards: { type: string; points: number; program: string }[] }[]; eligibility_text: null; via: null };

const DAY_MS = 86_400_000;

function leadStart(date: string): string {
  return date.length === 7 ? `${date}-01` : date;
}

function leadEnd(date: string): string {
  if (date.length !== 7) return date;
  const [y, m] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function dayBefore(date: string): string {
  return new Date(Date.parse(date) - DAY_MS).toISOString().slice(0, 10);
}

function valueAt(state: Record<string, unknown> | null, path: string): unknown {
  if (!state) return undefined;
  if (path === "/offers/public") return (state.offers as { public?: unknown } | null)?.public;
  if (path.startsWith("/earn/")) return (state.earn as Record<string, unknown> | null)?.[path.slice("/earn/".length)];
  return state[path.slice(1)];
}

function matches(stateValue: unknown, value: LeadValue | null, path: string): boolean {
  if (value === null) return stateValue === undefined || stateValue === null;
  if (stateValue === undefined || stateValue === null) return false;
  if (path === "/annual_fee") return (stateValue as { amount: number }).amount === value.amount_minor;
  if (path === "/fx_fee_bps") return stateValue === value.bps;
  if (path === "/offers/public") {
    const tier = (stateValue as Offer).tiers[0];
    return (
      tier.rewards[0].points === value.points &&
      (value.spend_minor === null || tier.spend.amount === value.spend_minor) &&
      (value.months === null || tier.months === value.months)
    );
  }
  return (stateValue as { points: number }).points === value.points;
}

function toStateValue(base: unknown, value: LeadValue, path: string, program: string): unknown {
  if (path === "/annual_fee") {
    const fee = (base as Record<string, unknown> | undefined) ?? { currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null };
    return { ...fee, amount: value.amount_minor };
  }
  if (path === "/fx_fee_bps") return value.bps;
  if (path === "/offers/public") {
    const tier = (base as Offer | undefined)?.tiers[0];
    return {
      tiers: [
        {
          spend: { amount: value.spend_minor ?? tier?.spend.amount ?? 0, currency: "USD" },
          months: value.months ?? tier?.months ?? 3,
          rewards: [{ type: "points", points: value.points, program }],
        },
      ],
      eligibility_text: null,
      via: null,
    };
  }
  const key = path.slice("/earn/".length);
  const portal = key.endsWith("-portal");
  const rate = (base as Record<string, unknown> | undefined) ?? {
    label: `${value.points}x`,
    category: portal ? key.slice(0, -"-portal".length) : key,
    per: { amount: 100, currency: "USD" },
    rounding: null,
    cap: null,
    channel: portal ? "portal" : "any",
    rotating: false,
    auto_top_category: false,
  };
  return { ...rate, points: value.points };
}

function source(lead: Lead, accessed: string): Source {
  const primary = isPrimaryKind(lead.source_kind);
  return {
    url: lead.source_url,
    archive_url: null,
    type: primary ? "primary" : "secondary",
    kind: primary ? lead.source_kind : lead.source_kind === "forum" ? "forum" : "blog",
    accessed,
    quote: primary ? lead.quote : null,
  };
}

function windowOf(effective: DateSpec): { start: string; end: string } {
  if (typeof effective === "string") return { start: leadStart(effective), end: leadEnd(effective) };
  return { start: effective.not_before, end: effective.not_after };
}

function sameChange(change: Change, lead: Lead): boolean {
  const from = "from" in change ? change.from : undefined;
  const to = "to" in change ? change.to : undefined;
  return change.path === lead.path && (lead.from === null || matches(from, lead.from, lead.path)) && matches(to, lead.to, lead.path);
}

const SAME_CHANGE_DAYS = 90;

function groupKey(lead: Lead): string {
  const audience = lead.audience === "existing" ? "existing" : "new";
  return `${lead.path}|${audience}|${JSON.stringify(lead.from)}|${JSON.stringify(lead.to)}`;
}

function disagrees(lead: Lead, others: Lead[]): boolean {
  const at = Date.parse(leadStart(lead.date));
  return others.some((o) => o.date !== lead.date && Math.abs(Date.parse(leadStart(o.date)) - at) <= SAME_CHANGE_DAYS * DAY_MS);
}

function applyOne(timeline: Timeline, lead: Lead, opts: Options): { timeline: Timeline; outcome: LeadOutcome } {
  const next = structuredClone(timeline);
  const src = source(lead, opts.accessed);
  const audience: Audience = lead.audience === "existing" ? "existing" : "new";
  const start = leadStart(lead.date);
  const conflicting = (detail: string) => ({ timeline, outcome: { lead, result: "conflicting" as const, detail } });
  if (start <= windowOf(next.initial.effective).start) return conflicting("the date is before the card's first known state");

  const match = next.events.find((e) => (audience === "existing" ? e.audience === "existing" : e.audience !== "existing") && sameChange(e.changes[0], lead));
  if (match) {
    if (match.sources.some((s) => s.url === lead.source_url)) {
      return { timeline, outcome: { lead, result: "already-applied", detail: `${match.key} already cites ${lead.source_url}`, eventKey: match.key } };
    }
    const w = windowOf(match.effective);
    if (start < w.start || leadEnd(lead.date) > w.end) return conflicting(`the date is outside the archive window ${w.start} – ${w.end}`);
    const narrower = typeof match.effective !== "string" || match.effective.length > lead.date.length;
    match.sources.push(src);
    if (narrower) match.effective = lead.date;
    return { timeline: next, outcome: { lead, result: narrower ? "narrowed" : "sourced", detail: `${match.key} → ${lead.date}`, eventKey: match.key } };
  }

  const cited = next.events.find(
    (e) => (audience === "existing" ? e.audience === "existing" : e.audience !== "existing") && e.changes[0].path === lead.path && e.sources.some((s) => s.url === lead.source_url),
  );
  if (cited) return { timeline, outcome: { lead, result: "already-applied", detail: `${cited.key} already cites ${lead.source_url}`, eventKey: cited.key } };
  const state = asOf(next, dayBefore(start), audience).state as Record<string, unknown> | null;
  if (!state) return conflicting("the card has no known state just before the date");
  const current = valueAt(state, lead.path);
  if (lead.from !== null && !matches(current, lead.from, lead.path)) {
    const held = current === undefined ? "nothing" : describeValue(lead.path, current);
    return conflicting(`the old value disagrees: the replayed state has ${held} for ${audience === "existing" ? "existing cardholders" : "new applicants"} (an earlier change may be missing)`);
  }
  if (matches(current, lead.to, lead.path)) return conflicting("the card already has the new value at that date");
  const to = toStateValue(current, lead.to, lead.path, opts.program);
  const change: Change = current === undefined ? { op: "add", path: lead.path, to } : { op: "set", path: lead.path, from: current, to };
  const used = new Set(next.events.map((e) => e.key));
  const base = eventKey(lead.date, lead.path, new Set());
  let key = audience === "existing" ? `${base}-existing` : base;
  for (let n = 2; used.has(key); n += 1) key = `${audience === "existing" ? `${base}-existing` : base}-${n}`;
  const event: TimelineEvent = {
    key,
    announced: null,
    effective: lead.date,
    audience,
    changes: [change],
    sources: [src],
    note: src.type === "secondary" ? "From a lead; no primary source confirms it yet." : null,
  };
  next.events.push(event);
  next.events.sort((a, b) => windowStart(a.effective).localeCompare(windowStart(b.effective)));
  return { timeline: next, outcome: { lead, result: "added", detail: key, eventKey: key } };
}

export function applyLeads(timeline: Timeline, leads: Lead[], opts: Options): { timeline: Timeline; outcomes: LeadOutcome[] } {
  let current = timeline;
  const outcomes: LeadOutcome[] = [];
  const groups = new Map<string, Lead[]>();
  for (const lead of leads) groups.set(groupKey(lead), [...(groups.get(groupKey(lead)) ?? []), lead]);
  for (const lead of leads) {
    const group = groups.get(groupKey(lead)) ?? [lead];
    if (disagrees(lead, group)) {
      outcomes.push({ lead, result: "conflicting", detail: "sources disagree on the date" });
      continue;
    }
    const { timeline: candidate, outcome } = applyOne(current, lead, opts);
    if (outcome.result === "conflicting" || outcome.result === "already-applied") {
      outcomes.push(outcome);
      continue;
    }
    const issues = checkTimeline(opts.validator, candidate);
    if (issues.length > 0) {
      outcomes.push({ lead, result: "conflicting", detail: `would break the timeline: ${issues[0]}` });
      continue;
    }
    current = candidate;
    outcomes.push(outcome);
  }
  return { timeline: current, outcomes };
}
