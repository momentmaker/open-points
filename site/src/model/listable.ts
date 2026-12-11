import type { Dataset } from "../../../src/dataset.js";
import { daysUntil } from "../lib/format.js";
import { memberMoves } from "./alliance.js";
import { cardView, type CardView } from "./card.js";
import { specificChangeText } from "./change-text.js";
import { datedEvents, firstRecording, happened, upcoming, type DatedEvent, type EventKind } from "./events.js";
import { displayName, entityName } from "./names.js";
import { entityPath } from "./paths.js";
import { pairWords, transferChangeText } from "./transfers.js";

export interface ListItem {
  date: string;
  start: string;
  end: string;
  exact: boolean;
  audience: DatedEvent["audience"];
  kind: EventKind;
  text: string;
  path: string;
  entityId: string;
  keys: string[];
}

export type UpcomingItem = ListItem & { days: number; by: boolean };

export interface ChangeCounts {
  total: number;
  offers: number;
  fees: number;
  earn: number;
  partnersAndCharts: number;
  other: number;
}

export type Cards = Map<string, CardView>;

export const EXISTING = " (existing cardholders)";

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const descending = (a: string, b: string) => order(b, a);

export const touches = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
export const cardName = (v: CardView) => displayName(v.issuerName, v.name);
const withinOneMonth = (e: DatedEvent) => e.start.slice(0, 7) === e.end.slice(0, 7);

export function cardViews(dataset: Dataset, today: string): CardView[] {
  return [...dataset.entities.values()]
    .filter((e) => e.kind === "card")
    .map((e) => cardView(dataset, e.id, today, null))
    .filter((v): v is CardView => v !== null);
}

export function cardsById(views: CardView[]): Cards {
  return new Map(views.map((v) => [v.id, v]));
}

export function monthEvents(events: DatedEvent[], month: string, today: string): DatedEvent[] {
  return events.filter((e) => happened(e, today) && e.end.slice(0, 7) === month && withinOneMonth(e) && !firstRecording(e));
}

export function countChanges(events: DatedEvent[], month: string, today: string): ChangeCounts {
  const counted = monthEvents(events, month, today).filter((e) => e.audience !== "existing");
  const count = (...kinds: EventKind[]) => counted.filter((e) => kinds.includes(e.kind)).length;
  return { total: counted.length, offers: count("offer"), fees: count("fee"), earn: count("earn"), partnersAndCharts: count("partner", "chart"), other: count("other") };
}

export function pastListable(e: DatedEvent, cards: Cards, today: string): boolean {
  return happened(e, today) && withinOneMonth(e) && !firstRecording(e) && (e.entityKind !== "card" || cards.has(e.entityId));
}

export function upcomingListable(e: DatedEvent, cards: Cards, today: string): boolean {
  if (!upcoming(e, today) || firstRecording(e)) return false;
  if (e.entityKind !== "card") return true;
  const card = cards.get(e.entityId);
  return card !== undefined && (card.status === "active" || e.audience !== "new");
}

interface Words {
  partial: string[];
  whole: string[];
}

function eventWords(dataset: Dataset, e: DatedEvent, today: string): Words {
  const words: Words = { partial: [], whole: [] };
  const name = () => entityName(dataset, e.entityId, today, "board");
  if (e.entityKind === "award-chart" || e.entityKind === "hotel-chart") {
    words.whole.push(`${name()} updated`);
    return words;
  }
  for (const change of e.changes) {
    if (e.entityKind === "alliance" && touches(change.path, "/members")) {
      const { joins, leaves } = memberMoves(change);
      const carrier = (slug: string) => entityName(dataset, `global/carriers/${slug}`, today, e.entityId);
      words.whole.push(...joins.map((m) => `${carrier(m)} joins ${name()}`), ...leaves.map((m) => `${carrier(m)} leaves ${name()}`));
    } else if (e.entityKind === "transfer") {
      const text = transferChangeText(dataset, change, pairWords(name()), today);
      if (text) words.whole.push(text);
    } else {
      const text = specificChangeText(change);
      if (text) words.partial.push(text);
    }
  }
  return words;
}

interface Group {
  first: DatedEvent;
  keys: string[];
  name: string;
  words: Words;
}

export type Grouped = Pick<ListItem, "entityId" | "start" | "end" | "kind" | "audience">;

export const groupKey = (g: Grouped) => `${g.entityId}#${g.start}/${g.end}/${g.kind}/${g.audience}`;

function groups(dataset: Dataset, cards: Cards, events: DatedEvent[], today: string): Group[] {
  const byKey = new Map<string, Group>();
  for (const e of events) {
    const key = groupKey(e);
    const card = cards.get(e.entityId);
    const group = byKey.get(key) ?? { first: e, keys: [], name: card ? cardName(card) : entityName(dataset, e.entityId, today, "board"), words: { partial: [], whole: [] } };
    const words = eventWords(dataset, e, today);
    group.keys.push(e.key);
    group.words.partial.push(...words.partial);
    group.words.whole.push(...words.whole);
    byKey.set(key, group);
  }
  return [...byKey.values()];
}

const worded = (g: Group) => g.words.partial.length > 0 || g.words.whole.length > 0;

function item(g: Group, text: string, dateOf: (e: DatedEvent) => string): ListItem {
  const e = g.first;
  const label = `${text}${e.audience === "existing" ? EXISTING : ""}`;
  return { date: dateOf(e), start: e.start, end: e.end, exact: e.exact, audience: e.audience, kind: e.kind, text: label, path: entityPath(e.entityId), entityId: e.entityId, keys: g.keys };
}

function wordedText(g: Group): string {
  const { partial, whole } = g.words;
  return [...(partial.length > 0 ? [`${g.name}: ${partial.join("; ")}`] : []), ...new Set(whole)].join("; ");
}

export function listItems(dataset: Dataset, cards: Cards, events: DatedEvent[], dateOf: (e: DatedEvent) => string, today: string): ListItem[] {
  return groups(dataset, cards, events, today).filter(worded).map((g) => item(g, wordedText(g), dateOf));
}

export function unwordedItems(dataset: Dataset, cards: Cards, events: DatedEvent[], dateOf: (e: DatedEvent) => string, today: string): ListItem[] {
  return groups(dataset, cards, events, today).filter((g) => !worded(g)).map((g) => item(g, g.name, dateOf));
}

export function newestFirst(items: ListItem[]): ListItem[] {
  return [...items].reverse().sort((a, b) => descending(a.end, b.end) || descending(a.start, b.start));
}

export function pastItems(dataset: Dataset, cards: Cards, events: DatedEvent[], today: string): ListItem[] {
  return newestFirst(listItems(dataset, cards, events.filter((e) => pastListable(e, cards, today)), (e) => e.end, today));
}

export function allPastItems(dataset: Dataset, today: string): ListItem[] {
  return pastItems(dataset, cardsById(cardViews(dataset, today)), datedEvents(dataset), today);
}

export function offerEndItems(cards: Cards): ListItem[] {
  return [...cards.values()].flatMap((v) => {
    const ends = v.offer?.ends;
    if (!ends) return [];
    return [{ date: ends, start: ends, end: ends, exact: true, audience: "new" as const, kind: "offer" as const, text: `${cardName(v)} offer ends`, path: entityPath(v.id), entityId: v.id, keys: [] }];
  });
}

const WIDE_WINDOW_DAYS = 31;

const datedByEnd = (w: { exact: boolean; start: string; end: string }) => !w.exact && daysUntil(w.start, w.end) > WIDE_WINDOW_DAYS;

const upcomingDate = (e: DatedEvent) => (datedByEnd(e) ? e.end : e.start);

const withDays = (items: ListItem[], today: string): UpcomingItem[] =>
  [...items].sort((a, b) => order(a.date, b.date)).map((i) => ({ ...i, days: daysUntil(today, i.date), by: datedByEnd(i) }));

export function upcomingItems(dataset: Dataset, cards: Cards, events: DatedEvent[], today: string): UpcomingItem[] {
  const future = listItems(dataset, cards, events.filter((e) => upcomingListable(e, cards, today)), upcomingDate, today);
  return withDays([...future, ...offerEndItems(cards)], today);
}

export function upcomingUnworded(dataset: Dataset, cards: Cards, events: DatedEvent[], today: string): UpcomingItem[] {
  return withDays(unwordedItems(dataset, cards, events.filter((e) => upcomingListable(e, cards, today)), upcomingDate, today), today);
}
