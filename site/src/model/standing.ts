import { toWindow } from "../../../src/dates.js";
import { replaySteps, type Timeline } from "../../../src/replay.js";

export type Standing =
  | { kind: "highest"; count: number; since: string }
  | { kind: "above-usual" | "below-usual"; usual: number; count: number; since: string }
  | { kind: "usual"; count: number; since: string }
  | null;

type State = Record<string, unknown>;
type Reward = { type: string; points?: number };
type Offer = { tiers?: { rewards?: Reward[] }[] } | null | undefined;

export function offerPoints(offer: unknown): number | null {
  const total = ((offer as Offer)?.tiers ?? [])
    .flatMap((t) => t.rewards ?? [])
    .filter((r) => r.type === "points" && typeof r.points === "number")
    .reduce((sum, r) => sum + (r.points as number), 0);
  return total > 0 ? total : null;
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

export function valueHistory(timeline: Timeline, today: string, read: (state: State) => number | null): { date: string; value: number }[] {
  const initial = toWindow(timeline.initial.effective);
  if (initial.end > today) return [];
  const starts = new Map([["initial", initial.start]]);
  const settled = timeline.events.filter((e) => {
    const window = toWindow(e.effective);
    starts.set(e.key, window.start);
    return window.end <= today;
  });
  const out: { date: string; value: number }[] = [];
  for (const step of replaySteps({ ...timeline, events: settled }, "new").steps) {
    const value = read(step.state);
    if (value === null || out.at(-1)?.value === value) continue;
    out.push({ date: starts.get(step.key) as string, value });
  }
  return out;
}

export function offerHistory(timeline: Timeline, today: string): { date: string; points: number }[] {
  return valueHistory(timeline, today, (state) => offerPoints(publicOffer(state))).map(({ date, value }) => ({ date, points: value }));
}

export function standing(history: { date: string; points: number }[]): Standing {
  if (history.length < 2) return null;
  const current = history[history.length - 1].points;
  const count = history.length;
  const since = history[0].date;
  if (history.every((h) => h.points <= current)) return { kind: "highest", count, since };
  const values = history.map((h) => h.points);
  const tally = new Map<number, number>();
  values.forEach((p) => tally.set(p, (tally.get(p) ?? 0) + 1));
  const [usual, seen] = [...tally.entries()].sort((a, b) => b[1] - a[1] || values.lastIndexOf(b[0]) - values.lastIndexOf(a[0]))[0];
  if (seen < 2) return null;
  if (current === usual) return { kind: "usual", count, since };
  return { kind: current > usual ? "above-usual" : "below-usual", usual, count, since };
}
