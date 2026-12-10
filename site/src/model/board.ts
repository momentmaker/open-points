import { stateOf, type Dataset, type Entity } from "../../../src/dataset.js";
import { toWindow } from "../../../src/dates.js";
import { asOf, type Timeline } from "../../../src/replay.js";
import { daysUntil } from "../lib/format.js";
import { cardView, type CardView } from "./card.js";
import { datedEvents, happened, upcoming, type DatedEvent } from "./events.js";
import { displayName } from "./names.js";
import { liveOffer, offerPoints, type Standing } from "./standing.js";

export interface BoardItem {
  date: string;
  text: string;
  path: string;
}

export interface Board {
  bonusIndex: { average: number; cards: number; series: IndexPoint[]; changePct: number | null } | null;
  changesThisMonth: { total: number; offers: number; fees: number; partnersAndCharts: number };
  verifiedThisWeek: { verified: number; watched: number } | null;
  dataDate: string;
  offersAtHigh: { id: string; path: string; name: string; points: number; standing: Standing; series: number[] }[];
  comingUp: (BoardItem & { days: number })[];
  whatChanged: BoardItem[];
}

export interface IndexPoint {
  month: string;
  average: number;
  cards: number;
}

type State = Record<string, any>;

const LIST_LENGTH = 6;
const DATA_URL = "https://github.com/momentmaker/open-points/blob/main/data/";

const cardPath = (v: CardView) => `/cards/${v.issuer}/${v.slug}/`;
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const mean = (values: number[]) => (values.length === 0 ? null : Math.round(values.reduce((sum, v) => sum + v, 0) / values.length));

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function livePointsAt(timeline: Timeline, date: string): number | null {
  const state = asOf(timeline, date, "new").state;
  return state ? offerPoints(liveOffer(state, date)) : null;
}

function indexSeries(cards: Entity[], today: string): IndexPoint[] {
  const timelines = cards.map((c) => c.json as Timeline);
  const first = timelines.map((t) => toWindow(t.initial.effective).end.slice(0, 7)).sort(order)[0];
  const last = shiftMonth(today.slice(0, 7), -1);
  const series: IndexPoint[] = [];
  for (let month = first; month <= last; month = shiftMonth(month, 1)) {
    const end = monthEnd(month);
    const offers = timelines.map((t) => livePointsAt(t, end)).filter((p): p is number => p !== null);
    const average = mean(offers);
    if (average !== null) series.push({ month, average, cards: offers.length });
  }
  return series;
}

function changePct(series: IndexPoint[]): number | null {
  const last = series.at(-1);
  if (!last) return null;
  const before = series.find((p) => p.month === shiftMonth(last.month, -12));
  return before ? Math.round(((last.average - before.average) / before.average) * 1000) / 10 : null;
}

function bonusIndex(cards: Entity[], views: CardView[], today: string): Board["bonusIndex"] {
  const current = views.map((v) => v.offer?.points ?? null).filter((p): p is number => p !== null);
  const average = mean(current);
  if (average === null) return null;
  const series = indexSeries(cards, today);
  return { average, cards: current.length, series, changePct: changePct(series) };
}

function changesThisMonth(events: DatedEvent[], today: string): Board["changesThisMonth"] {
  const month = today.slice(0, 7);
  const thisMonth = events.filter((e) => happened(e, today) && e.end.slice(0, 7) === month);
  const count = (...kinds: DatedEvent["kind"][]) => thisMonth.filter((e) => kinds.includes(e.kind)).length;
  return { total: thisMonth.length, offers: count("offer"), fees: count("fee"), partnersAndCharts: count("partner", "chart") };
}

function verifiedThisWeek(open: CardView[], verified: Record<string, string> | null, today: string): Board["verifiedThisWeek"] {
  if (verified === null) return null;
  const checked = open.map((v) => verified[v.id]).filter((d): d is string => d !== undefined);
  return { verified: checked.filter((d) => daysUntil(d, today) <= 7).length, watched: checked.length };
}

function offersAtHigh(open: CardView[]): Board["offersAtHigh"] {
  const withOffer = open.filter((v) => v.offer?.points != null && v.standing !== null);
  const byPoints = (a: CardView, b: CardView) => (b.offer?.points as number) - (a.offer?.points as number);
  const high = withOffer.filter((v) => v.standing?.kind === "highest" || v.standing?.kind === "above-usual").sort(byPoints);
  const low = withOffer.filter((v) => v.standing?.kind === "below-usual").sort(byPoints);
  return [...high, ...low].slice(0, LIST_LENGTH).map((v) => ({
    id: v.id,
    path: cardPath(v),
    name: displayName(v.issuerName, v.name),
    points: v.offer?.points as number,
    standing: v.standing,
    series: v.offerSeries.map((p) => p.points),
  }));
}

function nameOf(dataset: Dataset, id: string, today: string): string {
  const entity = dataset.entities.get(id);
  if (!entity) throw new Error(`board: "${id}" is not in the dataset`);
  const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity)) as State | null;
  const name = state?.name?.en ?? (entity.kind === "rule" ? state?.summary?.en : undefined);
  if (typeof name === "string") return name;
  if (entity.kind === "transfer") return `${nameOf(dataset, state?.from, today)} → ${nameOf(dataset, state?.to, today)}`;
  if (entity.kind === "award-chart") return `${nameOf(dataset, state?.program, today)} award chart`;
  if (entity.kind === "hotel-chart") return `${nameOf(dataset, state?.program, today)} hotel chart`;
  throw new Error(`board: "${id}" has no English name`);
}

function eventItem(dataset: Dataset, cards: Map<string, CardView>, e: DatedEvent, date: string, today: string): BoardItem {
  const card = cards.get(e.entityId);
  const name = card ? displayName(card.issuerName, card.name) : nameOf(dataset, e.entityId, today);
  return { date, text: `${name}: ${e.text}`, path: card ? cardPath(card) : `${DATA_URL}${e.entityId}.json` };
}

function comingUp(dataset: Dataset, cards: Map<string, CardView>, events: DatedEvent[], today: string): Board["comingUp"] {
  const future = events.filter((e) => upcoming(e, today)).map((e) => eventItem(dataset, cards, e, e.start, today));
  const ends = [...cards.values()]
    .filter((v) => v.offer?.ends != null)
    .map((v) => ({ date: v.offer?.ends as string, text: `${displayName(v.issuerName, v.name)} offer ends`, path: cardPath(v) }));
  return [...future, ...ends]
    .sort((a, b) => order(a.date, b.date))
    .slice(0, LIST_LENGTH)
    .map((item) => ({ ...item, days: daysUntil(today, item.date) }));
}

function whatChanged(dataset: Dataset, cards: Map<string, CardView>, events: DatedEvent[], today: string): BoardItem[] {
  return events
    .filter((e) => happened(e, today))
    .slice(-LIST_LENGTH)
    .reverse()
    .map((e) => eventItem(dataset, cards, e, e.end, today));
}

export function board(dataset: Dataset, today: string, dataDate: string, verified: Record<string, string> | null): Board {
  const cardEntities = [...dataset.entities.values()].filter((e) => e.kind === "card");
  const views = cardEntities.map((e) => cardView(dataset, e.id, today, null));
  const cards = new Map(views.map((v) => [v.id, v]));
  const open = views.filter((v) => v.status === "active");
  const events = datedEvents(dataset);
  return {
    bonusIndex: bonusIndex(cardEntities, views, today),
    changesThisMonth: changesThisMonth(events, today),
    verifiedThisWeek: verifiedThisWeek(open, verified, today),
    dataDate,
    offersAtHigh: offersAtHigh(open),
    comingUp: comingUp(dataset, cards, events, today),
    whatChanged: whatChanged(dataset, cards, events, today),
  };
}
