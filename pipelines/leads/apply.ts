import type { DateSpec } from "../../src/dates.js";
import type { Change } from "../../src/pointer.js";
import { canonicalize } from "../../src/canonical.js";
import { asOf, replay, type Audience, type Source, type Timeline } from "../../src/replay.js";
import type { SchemaValidator } from "../../src/schema.js";
import { checkTimeline, eventKey, windowStart } from "../backfill/assemble.js";
import { describeValue } from "./questions.js";
import { isPrimaryKind, type ConfirmedLead, type Lead, type LeadValue } from "./types.js";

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

type Offer = { tiers: { spend: { amount: number; currency: string }; months: number; up_to?: boolean; rewards: { type: string; points: number; program: string }[] }[]; eligibility_text: null; via: null };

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

export function toStateValue(base: unknown, value: LeadValue, path: string, program: string): unknown {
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
          ...(tier?.up_to ? { up_to: true } : {}),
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
    min_transaction: null,
    cap_group: null,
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

function covers(w: { start: string; end: string }, lead: Lead): boolean {
  return leadStart(lead.date) >= w.start && leadEnd(lead.date) <= w.end;
}

function widen(w: { start: string; end: string }, days: number): { start: string; end: string } {
  const shift = (date: string, by: number) => new Date(Date.parse(date) + by * DAY_MS).toISOString().slice(0, 10);
  return { start: shift(w.start, -days), end: shift(w.end, days) };
}

function groupKey(lead: Lead): string {
  const audience = lead.audience === "existing" ? "existing" : "new";
  return `${lead.path}|${audience}|${JSON.stringify(lead.from)}|${JSON.stringify(lead.to)}`;
}

function sameDay(a: string, b: string): boolean {
  return a === b || (a.length === 7 && b.startsWith(a)) || (b.length === 7 && a.startsWith(b));
}

function disagrees(lead: Lead, others: Lead[]): boolean {
  const at = Date.parse(leadStart(lead.date));
  return others.some((o) => !sameDay(o.date, lead.date) && Math.abs(Date.parse(leadStart(o.date)) - at) <= SAME_CHANGE_DAYS * DAY_MS);
}

function sameValue(a: LeadValue, b: LeadValue): boolean {
  return (Object.keys(a) as (keyof LeadValue)[]).every((k) => a[k] === null || b[k] === null || a[k] === b[k]);
}

interface Context {
  original: Timeline;
  pending: ConfirmedLead[];
}

function offerEnds(lead: ConfirmedLead, start: string, ctx: Context): boolean {
  const followed = ctx.pending.some(
    (l) => l !== lead && l.path === lead.path && l.audience !== "existing" && leadStart(l.date) > start && l.from !== null && sameValue(l.from, lead.to),
  );
  if (followed) return true;
  const later = ctx.original.events
    .filter((e) => e.audience !== "existing" && e.changes[0].path === lead.path && windowStart(e.effective) > start)
    .sort((a, b) => windowStart(a.effective).localeCompare(windowStart(b.effective)))[0];
  if (later) {
    const change = later.changes[0];
    return "from" in change && matches(change.from, lead.to, lead.path);
  }
  return matches(valueAt(replay(ctx.original, "new").state as Record<string, unknown>, lead.path), lead.to, lead.path);
}

function applyOne(timeline: Timeline, lead: ConfirmedLead, opts: Options, ctx: Context): { timeline: Timeline; outcome: LeadOutcome } {
  const next = structuredClone(timeline);
  const src = source(lead, opts.accessed);
  const audience: Audience = lead.audience === "existing" ? "existing" : "new";
  const start = leadStart(lead.date);
  const conflicting = (detail: string) => ({ timeline, outcome: { lead, result: "conflicting" as const, detail } });
  const sorted = () => next.events.sort((a, b) => windowStart(a.effective).localeCompare(windowStart(b.effective)));
  if (start <= windowOf(next.initial.effective).start) return conflicting("the date is before the card's first known state");

  const candidates = next.events.filter((e) => (audience === "existing" ? e.audience === "existing" : e.audience !== "existing") && sameChange(e.changes[0], lead));
  const match = candidates.find((e) => covers(windowOf(e.effective), lead));
  const nearby = candidates.find((e) => covers(widen(windowOf(e.effective), SAME_CHANGE_DAYS), lead));
  if (!match && nearby) {
    const w = windowOf(nearby.effective);
    return conflicting(`the date is outside the archive window ${w.start} – ${w.end}`);
  }
  if (match) {
    if (match.sources.some((s) => s.url === lead.source_url)) {
      return { timeline, outcome: { lead, result: "already-applied", detail: `${match.key} already cites ${lead.source_url}`, eventKey: match.key } };
    }
    const narrower = typeof match.effective !== "string" || match.effective.length < lead.date.length;
    match.sources.push(src);
    if (narrower) match.effective = lead.date;
    sorted();
    return { timeline: next, outcome: { lead, result: narrower ? "narrowed" : "sourced", detail: `${match.key} → ${lead.date}`, eventKey: match.key } };
  }

  if (lead.near === false) return conflicting("the page states the value and the date far apart, so it can't add an event on its own");
  const state = asOf(next, dayBefore(start), audience).state as Record<string, unknown> | null;
  if (!state) return conflicting("the card has no known state just before the date");
  const current = valueAt(state, lead.path);
  const held = current === undefined || current === null ? "nothing" : describeValue(lead.path, current);
  const who = audience === "existing" ? "existing cardholders" : "new applicants";
  if (lead.from === null) {
    if (!lead.path.startsWith("/earn/")) return conflicting("the lead doesn't give the old value");
    if (current !== undefined && current !== null) return conflicting(`the old value disagrees: the replayed state has ${held} for ${who}`);
  } else if (!matches(current, lead.from, lead.path)) {
    return conflicting(`the old value disagrees: the replayed state has ${held} for ${who} (an earlier change may be missing)`);
  }
  if (matches(current, lead.to, lead.path)) return conflicting("the card already has the new value at that date");
  if (lead.path === "/offers/public" && audience === "new" && !offerEnds(lead, start, ctx)) {
    return conflicting("this looks like a temporary offer and nothing ends it: no later lead or archived value follows it");
  }
  let to: unknown;
  if (audience === "existing" && (lead.path.startsWith("/earn/") || lead.path === "/offers/public")) {
    const twin = next.events.find((e) => {
      const change = e.changes[0];
      return e.audience !== "existing" && change.path === lead.path && "to" in change && matches(change.to, lead.to, lead.path);
    });
    if (!twin) return conflicting("there is no matching new-applicant change to copy for existing cardholders");
    to = structuredClone((twin.changes[0] as { to: unknown }).to);
  } else {
    to = toStateValue(current, lead.to, lead.path, opts.program);
  }
  const change: Change = current === undefined || current === null ? { op: "add", path: lead.path, to } : { op: "set", path: lead.path, from: current, to };
  const used = new Set(next.events.map((e) => e.key));
  const base = eventKey(lead.date, lead.path, new Set());
  let key = audience === "existing" ? `${base}-existing` : base;
  for (let n = 2; used.has(key); n += 1) key = `${audience === "existing" ? `${base}-existing` : base}-${n}`;
  next.events.push({
    key,
    announced: null,
    effective: lead.date,
    audience,
    changes: [change],
    sources: [src],
    note: src.type === "secondary" ? "From a lead; no primary source confirms it yet." : null,
  });
  sorted();
  return { timeline: next, outcome: { lead, result: "added", detail: key, eventKey: key } };
}

function finalValue(timeline: Timeline, path: string): string {
  return JSON.stringify(canonicalize(valueAt(replay(timeline, "new").state as Record<string, unknown>, path)) ?? null);
}

function applyInOrder(timeline: Timeline, leads: ConfirmedLead[], opts: Options, rejected: Map<Lead, string>): { timeline: Timeline; outcomes: LeadOutcome[] } {
  let current = timeline;
  const ctx: Context = { original: timeline, pending: leads.filter((l) => !rejected.has(l)) };
  const outcomes: LeadOutcome[] = [];
  const groups = new Map<string, Lead[]>();
  for (const lead of leads) groups.set(groupKey(lead), [...(groups.get(groupKey(lead)) ?? []), lead]);
  for (const lead of leads) {
    const reason = rejected.get(lead);
    if (reason) {
      outcomes.push({ lead, result: "conflicting", detail: reason });
      continue;
    }
    const group = groups.get(groupKey(lead)) ?? [lead];
    if (disagrees(lead, group)) {
      outcomes.push({ lead, result: "conflicting", detail: "sources disagree on the date" });
      continue;
    }
    const { timeline: candidate, outcome } = applyOne(current, lead, opts, ctx);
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

const CHANGES_CURRENT = "nothing that was applied ends it, so it would change the card's current terms from what the archive shows";

export function applyLeads(timeline: Timeline, leads: ConfirmedLead[], opts: Options): { timeline: Timeline; outcomes: LeadOutcome[] } {
  const ordered = [...leads].sort((a, b) => leadStart(a.date).localeCompare(leadStart(b.date)));
  const rejected = new Map<Lead, string>();
  for (;;) {
    const result = applyInOrder(timeline, ordered, opts, rejected);
    const changesCurrent = result.outcomes.filter(
      (o) => o.result === "added" && o.lead.audience !== "existing" && finalValue(result.timeline, o.lead.path) !== finalValue(timeline, o.lead.path),
    );
    const latest = changesCurrent.at(-1);
    if (!latest) return result;
    rejected.set(latest.lead, CHANGES_CURRENT);
  }
}
