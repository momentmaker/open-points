import { toWindow } from "../../../src/dates.js";
import { money } from "../lib/format.js";
import { replaySteps, type Timeline } from "../../../src/replay.js";

export type Standing =
  | { kind: "highest"; count: number; since: string }
  | { kind: "above-usual" | "below-usual"; usual: number; count: number; since: string }
  | { kind: "usual"; count: number; since: string }
  | null;

type State = Record<string, unknown>;
type Reward = { type: string; points?: number; label?: string; amount?: { amount: number } };
type Offer = { tiers?: { up_to?: boolean; rewards?: Reward[] }[] } | null | undefined;

export function offerPoints(offer: unknown): number | null {
  const total = ((offer as Offer)?.tiers ?? [])
    .flatMap((t) => t.rewards ?? [])
    .filter((r) => r.type === "points" && typeof r.points === "number")
    .reduce((sum, r) => sum + (r.points as number), 0);
  return total > 0 ? total : null;
}

// Rewards that aren't points, in the page's words: free nights, companion fares, statement credits.
export function offerExtras(offer: unknown): string[] {
  return ((offer as Offer)?.tiers ?? [])
    .flatMap((t) => t.rewards ?? [])
    .flatMap((r) => {
      if (r.type === "certificate" && r.label) return [r.label];
      if (r.type === "statement-credit" && r.amount) return [`${money(r.amount.amount)} statement credit`];
      return [];
    });
}

export function isUpTo(offer: unknown): boolean {
  return ((offer as Offer)?.tiers ?? []).some((t) => t.up_to === true);
}

export function publicOffer(state: State | null): unknown {
  const offers = state?.offers as { public?: unknown } | null | undefined;
  return offers?.public ?? null;
}

export function liveOffer(state: State, date: string): unknown {
  if (state.status !== "active") return null;
  const offer = publicOffer(state) as { ends?: string | null } | null;
  return offer?.ends != null && offer.ends < date ? null : offer;
}

export interface SeriesPoint {
  start: string;
  end: string;
  exact: boolean;
}

// offers: null means the data doesn't know the offer; it gets its own entry so the offer before it doesn't seem to run on.
type OfferReading = { points: number | null; upTo: boolean; extras: string[]; unknown?: true };

const UNKNOWN_OFFER: OfferReading = { points: null, upTo: false, extras: [], unknown: true };

export type OfferPoint = SeriesPoint & OfferReading;

export const inEffectBy = (p: SeriesPoint) => (p.exact ? p.start : p.end);

export function valueHistory<T>(
  timeline: Timeline,
  today: string,
  read: (state: State) => T | null,
  same: (a: T, b: T) => boolean = (a, b) => a === b,
): (SeriesPoint & { value: T })[] {
  const initial = toWindow(timeline.initial.effective);
  if (initial.end > today) return [];
  const windows = new Map([["initial", initial]]);
  const settled = timeline.events.filter((e) => {
    const window = toWindow(e.effective);
    windows.set(e.key, window);
    return window.end <= today;
  });
  const out: (SeriesPoint & { value: T })[] = [];
  for (const step of replaySteps({ ...timeline, events: settled }, "new").steps) {
    const value = read(step.state);
    const last = out.at(-1);
    if (value === null || (last && same(last.value, value))) continue;
    const { start, end } = windows.get(step.key) as { start: string; end: string };
    out.push({ start, end, exact: start === end, value });
  }
  return out;
}

function offerReading(state: State): OfferReading | null {
  if (state.offers === null) return UNKNOWN_OFFER;
  const offer = publicOffer(state);
  const points = offerPoints(offer);
  const extras = offerExtras(offer);
  return points === null && extras.length === 0 ? null : { points, upTo: isUpTo(offer), extras };
}

export function offerHistory(timeline: Timeline, today: string): OfferPoint[] {
  const same = (a: OfferReading, b: OfferReading) =>
    a.unknown === b.unknown && a.points === b.points && a.upTo === b.upTo && a.extras.join("\n") === b.extras.join("\n");
  const history = valueHistory(timeline, today, offerReading, same).map(({ value, ...when }) => ({ ...when, ...value }));
  const firstKnown = history.findIndex((o) => !o.unknown);
  return firstKnown === -1 ? [] : history.slice(firstKnown);
}

// Ranks the current offer's points against earlier points offers; an offer of free nights alone has no rank.
export function standing(offers: OfferPoint[]): Standing {
  const last = offers.at(-1);
  if (!last || last.upTo || last.points === null) return null;
  const history = offers.filter((o): o is OfferPoint & { points: number } => !o.upTo && o.points !== null);
  if (history.length < 2) return null;
  const current = history[history.length - 1].points;
  const count = history.length;
  const since = inEffectBy(history[0]);
  if (history.every((h) => h.points === current)) return { kind: "usual", count, since };
  if (history.every((h) => h.points <= current)) return { kind: "highest", count, since };
  const values = history.map((h) => h.points);
  const tally = new Map<number, number>();
  values.forEach((p) => tally.set(p, (tally.get(p) ?? 0) + 1));
  const [usual, seen] = [...tally.entries()].sort((a, b) => b[1] - a[1] || values.lastIndexOf(b[0]) - values.lastIndexOf(a[0]))[0];
  if (seen < 2) return null;
  if (current === usual) return { kind: "usual", count, since };
  return { kind: current > usual ? "above-usual" : "below-usual", usual, count, since };
}
