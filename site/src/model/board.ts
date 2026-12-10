import type { Dataset } from "../../../src/dataset.js";
import { toWindow } from "../../../src/dates.js";
import type { Change } from "../../../src/pointer.js";
import { asOf, type Timeline } from "../../../src/replay.js";
import { daysUntil } from "../lib/format.js";
import { cardView, type CardView } from "./card.js";
import { specificChangeText } from "./change-text.js";
import { datedEvents, firstRecording, happened, upcoming, type DatedEvent } from "./events.js";
import { displayName, entityName } from "./names.js";
import { cardPath, dataUrl } from "./paths.js";
import { isUpTo, liveOffer, offerPoints, type Standing } from "./standing.js";

export interface BoardItem {
  date: string;
  start: string;
  end: string;
  exact: boolean;
  audience: DatedEvent["audience"];
  text: string;
  path: string;
}

export interface IndexPoint {
  month: string;
  average: number;
  cards: number;
}

export interface Board {
  bonusIndex: {
    average: number;
    cards: number;
    series: IndexPoint[];
    changePct: number | null;
    changeBasis: { since: string; cards: number } | null;
  } | null;
  changesThisMonth: { total: number; offers: number; fees: number; partnersAndCharts: number; other: number };
  verifiedThisWeek: { verified: number; watched: number } | null;
  dataDate: string;
  offersAtHigh: { id: string; path: string; name: string; points: number; upTo: boolean; standing: Standing; series: { points: number; upTo: boolean }[] }[];
  comingUp: (BoardItem & { days: number })[];
  whatChanged: BoardItem[];
}

const LIST_LENGTH = 6;
const SERIES_COVERAGE = 0.8;
const MIN_CHANGE_CARDS = 10;
const EXISTING = " (existing cardholders)";

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);
const mean = (values: number[]) => (values.length === 0 ? null : Math.round(sum(values) / values.length));
const touches = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
const sameMonth = (e: DatedEvent) => e.start.slice(0, 7) === e.end.slice(0, 7);
const cardName = (v: CardView) => displayName(v.issuerName, v.name);

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function yearAgoMonthEnd(today: string): string {
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const end = monthEnd(yearAgo.slice(0, 7));
  return end <= yearAgo ? end : monthEnd(shiftMonth(yearAgo.slice(0, 7), -1));
}

function livePointsAt(timeline: Timeline, date: string): number | null {
  const { state, uncertain } = asOf(timeline, date, "new");
  if (!state || uncertain.some((p) => touches(p, "/offers") || touches(p, "/status"))) return null;
  const offer = liveOffer(state, date);
  return isUpTo(offer) ? null : offerPoints(offer);
}

function indexSeries(timelines: Timeline[], today: string, todayCards: number): IndexPoint[] {
  const first = timelines.map((t) => toWindow(t.initial.effective).end.slice(0, 7)).sort(order)[0];
  const last = shiftMonth(today.slice(0, 7), -1);
  const series: IndexPoint[] = [];
  for (let month = first; month <= last; month = shiftMonth(month, 1)) {
    const end = monthEnd(month);
    const offers = timelines.map((t) => livePointsAt(t, end)).filter((p): p is number => p !== null);
    const average = mean(offers);
    if (average !== null) series.push({ month, average, cards: offers.length });
  }
  const start = series.findIndex((p) => p.cards >= SERIES_COVERAGE * todayCards);
  return start === -1 ? [] : series.slice(start);
}

function indexChange(current: { timeline: Timeline; points: number }[], today: string): { pct: number; since: string; cards: number } | null {
  const since = yearAgoMonthEnd(today);
  const matched = current.flatMap(({ timeline, points }) => {
    const then = livePointsAt(timeline, since);
    return then === null ? [] : [{ then, now: points }];
  });
  if (matched.length < MIN_CHANGE_CARDS) return null;
  const [then, now] = [sum(matched.map((m) => m.then)), sum(matched.map((m) => m.now))];
  return { pct: Math.round(((now - then) / then) * 1000) / 10, since, cards: matched.length };
}

function bonusIndex(dataset: Dataset, views: CardView[], today: string): Board["bonusIndex"] {
  const timelineOf = (id: string) => dataset.entities.get(id)?.json as Timeline;
  const current = views.flatMap((v) => (v.offer?.points != null && !v.offer.upTo ? [{ timeline: timelineOf(v.id), points: v.offer.points }] : []));
  const average = mean(current.map((c) => c.points));
  if (average === null) return null;
  const cards = [...dataset.entities.values()].filter((e) => e.kind === "card").map((e) => e.json as Timeline);
  const change = indexChange(current, today);
  return {
    average,
    cards: current.length,
    series: indexSeries(cards, today, current.length),
    changePct: change?.pct ?? null,
    changeBasis: change ? { since: change.since, cards: change.cards } : null,
  };
}

function changesThisMonth(events: DatedEvent[], today: string): Board["changesThisMonth"] {
  const month = today.slice(0, 7);
  const counted = events.filter((e) => happened(e, today) && e.end.slice(0, 7) === month && sameMonth(e) && !firstRecording(e) && e.audience !== "existing");
  const count = (...kinds: DatedEvent["kind"][]) => counted.filter((e) => kinds.includes(e.kind)).length;
  return { total: counted.length, offers: count("offer"), fees: count("fee"), partnersAndCharts: count("partner", "chart"), other: count("earn", "other") };
}

function verifiedThisWeek(open: CardView[], verified: Record<string, string> | null, today: string): Board["verifiedThisWeek"] {
  if (verified === null || Object.keys(verified).length === 0) return null;
  const checked = open.map((v) => verified[v.id]).filter((d): d is string => d !== undefined);
  return { verified: checked.filter((d) => daysUntil(d, today) <= 7).length, watched: checked.length };
}

function offersAtHigh(open: CardView[]): Board["offersAtHigh"] {
  const withOffer = open.filter((v) => v.offer?.points != null && !v.offer.upTo && v.standing !== null);
  const byPoints = (a: CardView, b: CardView) => (b.offer?.points as number) - (a.offer?.points as number);
  const high = withOffer.filter((v) => v.standing?.kind === "highest" || v.standing?.kind === "above-usual").sort(byPoints);
  const low = withOffer.filter((v) => v.standing?.kind === "below-usual").sort(byPoints);
  return [...high, ...low].slice(0, LIST_LENGTH).map((v) => ({
    id: v.id,
    path: cardPath(v.id),
    name: cardName(v),
    points: v.offer?.points as number,
    upTo: (v.offer?.tiers.length ?? 0) > 1,
    standing: v.standing,
    series: v.offerSeries.map(({ points, upTo }) => ({ points, upTo })),
  }));
}

const members = (value: unknown): string[] => (value && typeof value === "object" ? Object.keys(value).filter((k) => (value as Record<string, unknown>)[k]) : []);

function memberMoves(change: Change): { joins: string[]; leaves: string[] } {
  if (change.path === "/members") {
    const before = members("from" in change ? change.from : null);
    const after = members("to" in change ? change.to : null);
    return { joins: after.filter((m) => !before.includes(m)), leaves: before.filter((m) => !after.includes(m)) };
  }
  const slug = change.path.slice("/members/".length);
  const was = "from" in change && Boolean(change.from);
  const is = change.op !== "remove" && Boolean(change.to);
  return { joins: !was && is ? [slug] : [], leaves: was && !is ? [slug] : [] };
}

interface Words {
  partial: string[];
  whole: string[];
}

function eventWords(dataset: Dataset, e: DatedEvent, today: string): Words {
  const words: Words = { partial: [], whole: [] };
  const name = () => entityName(dataset, e.entityId, today, "board");
  for (const change of e.changes) {
    if (e.entityKind === "alliance" && touches(change.path, "/members")) {
      const { joins, leaves } = memberMoves(change);
      const carrier = (slug: string) => entityName(dataset, `global/carriers/${slug}`, today, e.entityId);
      words.whole.push(...joins.map((m) => `${carrier(m)} joins ${name()}`), ...leaves.map((m) => `${carrier(m)} leaves ${name()}`));
    } else if (e.entityKind === "transfer" && change.path === "/status" && change.op === "set") {
      if (change.from === "active" && change.to === "ended") words.whole.push(`${name()} transfers end`);
      if (change.from === "ended" && change.to === "active") words.whole.push(`${name()} transfers start`);
    } else {
      const text = specificChangeText(change);
      if (text) words.partial.push(text);
    }
  }
  return words;
}

function listItems(dataset: Dataset, cards: Map<string, CardView>, events: DatedEvent[], dateOf: (e: DatedEvent) => string, today: string): BoardItem[] {
  const groups = new Map<string, { first: DatedEvent; words: Words }>();
  for (const e of events) {
    const key = [e.entityId, e.start, e.end, e.kind, e.audience].join("|");
    const group = groups.get(key) ?? { first: e, words: { partial: [], whole: [] } };
    const words = eventWords(dataset, e, today);
    group.words.partial.push(...words.partial);
    group.words.whole.push(...words.whole);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap(({ first: e, words }) => {
    if (words.partial.length === 0 && words.whole.length === 0) return [];
    const card = cards.get(e.entityId);
    const name = card ? cardName(card) : entityName(dataset, e.entityId, today, "board");
    const parts = [...(words.partial.length > 0 ? [`${name}: ${words.partial.join("; ")}`] : []), ...words.whole];
    const text = `${parts.join("; ")}${e.audience === "existing" ? EXISTING : ""}`;
    return [{ date: dateOf(e), start: e.start, end: e.end, exact: e.exact, audience: e.audience, text, path: card ? cardPath(e.entityId) : dataUrl(e.entityId) }];
  });
}

function listable(e: DatedEvent, cards: Map<string, CardView>): boolean {
  if (firstRecording(e)) return false;
  if (e.entityKind !== "card") return true;
  const card = cards.get(e.entityId);
  return card !== undefined && (card.status === "active" || e.audience !== "new");
}

function comingUp(dataset: Dataset, cards: Map<string, CardView>, events: DatedEvent[], today: string): Board["comingUp"] {
  const future = listItems(dataset, cards, events.filter((e) => upcoming(e, today) && listable(e, cards)), (e) => e.start, today);
  const ends: BoardItem[] = [...cards.values()].flatMap((v) => {
    const ends = v.offer?.ends;
    return ends ? [{ date: ends, start: ends, end: ends, exact: true, audience: "new" as const, text: `${cardName(v)} offer ends`, path: cardPath(v.id) }] : [];
  });
  return [...future, ...ends]
    .sort((a, b) => order(a.date, b.date))
    .slice(0, LIST_LENGTH)
    .map((item) => ({ ...item, days: daysUntil(today, item.date) }));
}

function whatChanged(dataset: Dataset, cards: Map<string, CardView>, events: DatedEvent[], today: string): BoardItem[] {
  const past = events.filter((e) => happened(e, today) && sameMonth(e) && !firstRecording(e) && (e.entityKind !== "card" || cards.has(e.entityId)));
  return listItems(dataset, cards, past, (e) => e.end, today).reverse().slice(0, LIST_LENGTH);
}

export function board(dataset: Dataset, today: string, dataDate: string, verified: Record<string, string> | null): Board {
  const views = [...dataset.entities.values()]
    .filter((e) => e.kind === "card")
    .map((e) => cardView(dataset, e.id, today, null))
    .filter((v): v is CardView => v !== null);
  const cards = new Map(views.map((v) => [v.id, v]));
  const open = views.filter((v) => v.status === "active");
  const events = datedEvents(dataset);
  return {
    bonusIndex: bonusIndex(dataset, views, today),
    changesThisMonth: changesThisMonth(events, today),
    verifiedThisWeek: verifiedThisWeek(open, verified, today),
    dataDate,
    offersAtHigh: offersAtHigh(open),
    comingUp: comingUp(dataset, cards, events, today),
    whatChanged: whatChanged(dataset, cards, events, today),
  };
}
