import type { Change } from "../../src/pointer.js";
import type { Source, Timeline } from "../../src/replay.js";
import { eventKey, shortQuote, windowStart } from "../backfill/assemble.js";
import { sameIgnoringWording } from "../backfill/changes.js";
import type { TrackedValues } from "../backfill/observe.js";

export interface WatchEventContext {
  url: string;
  archiveUrl: string | null;
  quotes: Map<string, string>;
  lastChecked: string;
  today: string;
  firstCheck?: boolean;
  readingChanged?: boolean;
}

const SCALARS = ["/network", "/annual_fee", "/fx_fee_bps"];

function earnOf(observed: TrackedValues): Record<string, unknown> {
  return Object.fromEntries([...observed].filter(([p]) => p.startsWith("/earn/")).map(([p, v]) => [p.slice("/earn/".length), v]));
}

export function diffState(state: Record<string, unknown>, observed: TrackedValues, earnKnown: boolean): Change[] {
  const changes: Change[] = [];
  for (const path of SCALARS) {
    if (!observed.has(path)) continue;
    const current = state[path.slice(1)] ?? null;
    const seen = observed.get(path);
    if (!sameIgnoringWording(current, seen)) changes.push({ op: "set", path, from: current, to: seen });
  }
  if (observed.has("/offers/public")) {
    const seen = observed.get("/offers/public");
    const offers = state.offers as { public?: unknown } | null | undefined;
    if (!offers) changes.push({ op: "set", path: "/offers", from: state.offers ?? null, to: { public: seen } });
    else if (!("public" in offers)) changes.push({ op: "add", path: "/offers/public", to: seen });
    else if (!sameIgnoringWording(offers.public, seen)) changes.push({ op: "set", path: "/offers/public", from: offers.public, to: seen });
  }
  if (earnKnown) {
    const seen = earnOf(observed);
    const earn = state.earn as Record<string, unknown> | null | undefined;
    if (!earn) {
      changes.push({ op: "set", path: "/earn", from: state.earn ?? null, to: seen });
    } else {
      for (const key of [...new Set([...Object.keys(earn), ...Object.keys(seen)])].sort()) {
        const path = `/earn/${key}`;
        if (!(key in seen)) changes.push({ op: "remove", path, from: earn[key] });
        else if (!(key in earn)) changes.push({ op: "add", path, to: seen[key] });
        else if (!sameIgnoringWording(earn[key], seen[key])) changes.push({ op: "set", path, from: earn[key], to: seen[key] });
      }
    }
  }
  return changes;
}

function quoteFor(quotes: Map<string, string>, path: string): string | null {
  const key = path === "/offers" ? "/offers/public" : path;
  const quote = quotes.get(key) ?? (path === "/earn" ? [...quotes].find(([p]) => p.startsWith("/earn/"))?.[1] : undefined);
  return quote ? shortQuote(quote) : null;
}

export const READING_CHANGED = " since it changed how it reads the page";

export function watchEvents(timeline: Timeline, changes: Change[], ctx: WatchEventContext): Timeline {
  const next = structuredClone(timeline);
  const used = new Set(next.events.map((e) => e.key));
  const effective = ctx.lastChecked === ctx.today ? ctx.today : { not_before: ctx.lastChecked, not_after: ctx.today };
  for (const change of changes) {
    const source: Source = { url: ctx.url, archive_url: ctx.archiveUrl, type: "primary", kind: "official-page", accessed: ctx.today, quote: quoteFor(ctx.quotes, change.path) };
    next.events.push({
      key: eventKey(effective, change.path, used),
      announced: null,
      effective,
      audience: "new",
      changes: [change],
      sources: [source],
      note: ctx.firstCheck
        ? `Seen by the watcher's first check on ${ctx.today}${ctx.readingChanged ? READING_CHANGED : ""}; our data's last recorded date before that was ${ctx.lastChecked}.`
        : `Seen by the watcher on ${ctx.today}; the page was unchanged when last checked on ${ctx.lastChecked}.`,
    });
  }
  next.events.sort((a, b) => windowStart(a.effective).localeCompare(windowStart(b.effective)));
  return next;
}
