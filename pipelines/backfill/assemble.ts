import type { DateSpec } from "../../src/dates.js";
import { deepEqual, type Change } from "../../src/pointer.js";
import { findOverlaps, replaySteps, type Source, type Timeline, type TimelineEvent } from "../../src/replay.js";
import type { SchemaValidator } from "../../src/schema.js";
import { archiveUrl, snapshotDate, type Snapshot } from "../wayback/wayback.js";
import { observedWindow } from "./bisect.js";
import { finalReading, firstEstablished, type DetectedChange } from "./changes.js";
import type { Observation } from "./observe.js";

export const CARD_SCHEMA = "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/card.schema.json";
export const QUOTE_LIMIT = 200;

export interface BackfillTarget {
  card: string;
  urls: string[];
  static: Record<string, unknown>;
  render?: boolean;
}

export interface DatedChange extends DetectedChange {
  window: DateSpec;
  lastOld: Snapshot;
  firstNew: Snapshot;
  quote: string | null;
  live?: true;
}

const EARN = "/earn/";
const TRACKED_PATHS = ["/network", "/annual_fee", "/fx_fee_bps", "/offers/public"];

export function baseState(target: BackfillTarget): Record<string, unknown> {
  return {
    card_type: null,
    annual_fee: null,
    fx_fee_bps: null,
    earn: null,
    credits: null,
    benefits: null,
    offers: null,
    ...target.static,
  };
}

export function windowStart(spec: DateSpec): string {
  return typeof spec === "string" ? spec : spec.not_before;
}

function windowEnd(spec: DateSpec): string {
  return typeof spec === "string" ? spec : spec.not_after;
}

export function shortQuote(quote: string): string {
  const flat = quote.replace(/\s+/g, " ").trim();
  if (flat.length <= QUOTE_LIMIT) return flat;
  const cut = flat.slice(0, QUOTE_LIMIT);
  const space = cut.lastIndexOf(" ");
  return space > 0 ? cut.slice(0, space) : cut;
}

export function eventKey(window: DateSpec, path: string, used: Set<string>): string {
  const base = `${windowEnd(window).slice(0, 7)}-${path.slice(1).replace(/[^a-z0-9]+/g, "-")}`;
  let key = base;
  for (let n = 2; used.has(key); n += 1) key = `${base}-${n}`;
  used.add(key);
  return key;
}

type Fields = Record<string, unknown>;
type Tier = Fields & { rewards: Fields[] };

function withCoreOf(path: string, archived: unknown, live: unknown): unknown {
  const a = archived as Fields;
  const l = live as Fields;
  if (path === "/annual_fee") return { ...a, amount: l.amount };
  if (path.startsWith(EARN)) return { ...a, points: l.points, per: l.per };
  if (path !== "/offers/public") return undefined;
  const tiers = a.tiers as Tier[];
  const liveTiers = l.tiers as Tier[];
  const fits = tiers.length === liveTiers.length && tiers.every((t, i) => t.rewards.length === liveTiers[i].rewards.length);
  if (!fits) return undefined;
  return {
    ...a,
    tiers: tiers.map((t, i) => {
      const { up_to: _archivedCeiling, ...rest } = t;
      return {
        ...rest,
        spend: liveTiers[i].spend,
        months: liveTiers[i].months,
        ...(liveTiers[i].up_to ? { up_to: true } : {}),
        rewards: t.rewards.map((r, j) => (r.type === "points" && liveTiers[i].rewards[j].type === "points" ? { ...r, points: liveTiers[i].rewards[j].points } : r)),
      };
    }),
  };
}

// The live page's text is read differently from the archived snapshots and
// has no later reading to confirm it, so it may only correct the numbers of
// a value the archive established: never add, remove or reword anything.
export function liveChanges(observations: Observation[], changes: DetectedChange[], live: Observation): DatedChange[] {
  return [...live.values].flatMap(([path, liveValue]) => {
    const final = finalReading(observations, changes, path);
    if (!final) return [];
    const to = withCoreOf(path, final.value, liveValue);
    if (to === undefined || deepEqual(to, final.value)) return [];
    const lastArchived = observations[final.index];
    return [
      {
        path,
        op: "set" as const,
        from: final.value,
        to,
        before: final.index,
        after: observations.length,
        window: observedWindow(lastArchived, live),
        lastOld: lastArchived.snapshot,
        firstNew: live.snapshot,
        quote: live.quotes.get(path) ?? null,
        live: true as const,
      },
    ];
  });
}

function source(snapshot: Snapshot, quote: string | null, accessed: string, live = false): Source {
  return {
    url: snapshot.original,
    archive_url: live ? null : archiveUrl(snapshot),
    type: "primary",
    kind: "official-page",
    accessed,
    quote: quote ? shortQuote(quote) : null,
  };
}

function firstEarn(observations: Observation[]): { path: string; value: unknown; index: number }[] {
  const paths = [...new Set(observations.flatMap((o) => [...o.values.keys()]))].filter((p) => p.startsWith(EARN)).sort();
  return paths.flatMap((path) => {
    const first = firstEstablished(observations, path);
    return first?.present ? [{ path, value: first.value, index: first.index }] : [];
  });
}

export function finalEarnQuotes(observations: Observation[], changes: DatedChange[]): Map<string, string | null> {
  const paths = new Set(firstEarn(observations).map(({ path }) => path));
  for (const change of byWindow(changes)) {
    if (!change.path.startsWith(EARN)) continue;
    if (change.op === "remove") paths.delete(change.path);
    else paths.add(change.path);
  }
  const readings = [
    ...observations.map((o) => ({ date: o.date, quotes: o.quotes })),
    ...changes.map((c) => ({ date: snapshotDate(c.firstNew), quotes: new Map(c.quote === null ? [] : [[c.path, c.quote]]) })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const newest = (path: string): string | null => readings.filter((r) => r.quotes.has(path)).at(-1)?.quotes.get(path) ?? null;
  return new Map([...paths].sort().map((path) => [path, newest(path)]));
}

function byWindow(changes: DatedChange[]): DatedChange[] {
  return [...changes].sort((a, b) => windowStart(a.window).localeCompare(windowStart(b.window)) || a.path.localeCompare(b.path));
}

function initial(target: BackfillTarget, observations: Observation[], accessed: string): Timeline["initial"] {
  const state = baseState(target);
  const sources = new Map<string, Source>();
  const cite = (o: Observation, path: string) => {
    const s = source(o.snapshot, o.quotes.get(path) ?? null, accessed);
    sources.set(`${s.archive_url} ${s.quote}`, s);
  };
  for (const path of TRACKED_PATHS) {
    const first = firstEstablished(observations, path);
    if (!first?.present) continue;
    if (path === "/offers/public") state.offers = { public: first.value };
    else state[path.slice(1)] = first.value;
    cite(observations[first.index], path);
  }
  if (observations.some((o) => o.earnKnown)) {
    const earn: Record<string, unknown> = {};
    for (const { path, value, index } of firstEarn(observations)) {
      earn[path.slice(EARN.length)] = value;
      cite(observations[index], path);
    }
    state.earn = earn;
  }
  if (sources.size === 0) cite(observations[0], "");
  return { effective: observations[0].date, state, sources: [...sources.values()] };
}

function operation(c: DatedChange): Change {
  if (c.op === "add") return { op: "add", path: c.path, to: c.to };
  if (c.op === "remove") return { op: "remove", path: c.path, from: c.from };
  return { op: "set", path: c.path, from: c.from, to: c.to };
}

export function assembleTimeline(
  id: string,
  target: BackfillTarget,
  observations: Observation[],
  changes: DatedChange[],
  accessed: string,
): Timeline {
  if (observations.length === 0) throw new Error(`No readable snapshots for ${id}`);
  const used = new Set<string>();
  const events: TimelineEvent[] = byWindow(changes).map((c) => ({
    key: eventKey(c.window, c.path, used),
    announced: null,
    effective: c.window,
    audience: "new",
    changes: [operation(c)],
    sources: [source(c.firstNew, c.quote, accessed, c.live)],
    note: c.live
      ? `First seen on the live page on ${accessed}; the snapshot of ${c.lastOld.timestamp} still showed the previous value.`
      : `First shown in the Wayback snapshot of ${c.firstNew.timestamp}; the snapshot of ${c.lastOld.timestamp} still showed the previous value.`,
  }));
  return { $schema: CARD_SCHEMA, id, initial: initial(target, observations, accessed), events };
}

export function checkTimeline(validator: SchemaValidator, timeline: Timeline): string[] {
  const issues = validator.validateFile("card", timeline).map((i) => `schema ${i.path}: ${i.message}`);
  for (const audience of ["new", "existing"] as const) {
    const { steps, errors } = replaySteps(timeline, audience);
    issues.push(...errors.map((e) => `replay (${audience}) ${e.eventKey}: ${e.message}`));
    for (const step of steps) {
      issues.push(
        ...validator
          .validateState("card", step.state)
          .map((i) => `state after "${step.key}" (${audience}) ${i.path}: ${i.message}`),
      );
    }
  }
  issues.push(...findOverlaps(timeline).map((o) => `overlapping windows: ${o.first} and ${o.second} at ${o.path}`));
  return issues;
}

export function orderWindows(changes: DatedChange[], floor?: string): DatedChange[] {
  const previous = new Map<string, { start: string; end: string }>();
  return changes.map((change) => {
    const prior = previous.get(change.path);
    let start = windowStart(change.window);
    let end = windowEnd(change.window);
    if (floor && start < floor) start = floor;
    if (end < start) end = start;
    if (prior) {
      if (start < prior.start) start = prior.start;
      if (end < prior.end) end = prior.end;
    }
    previous.set(change.path, { start, end });
    const window: DateSpec = start === end ? end : { not_before: start, not_after: end };
    return { ...change, window };
  });
}
