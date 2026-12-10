import type { Dataset } from "../../../src/dataset.js";
import { shiftMonth } from "../lib/format.js";
import { datedEvents, type DatedEvent, type EventKind } from "./events.js";
import {
  cardsById, cardViews, countChanges, listItems, monthEvents, offerEndItems, pastItems, pastListable, unwordedItems, upcomingItems, upcomingUnworded,
  type Cards, type ChangeCounts, type ListItem, type UpcomingItem,
} from "./listable.js";

export const CHANGES_SHOWN = 50;

export type FilterKey = "offers" | "fees" | "earn" | "partners" | "other";

const FILTER_KEYS: readonly FilterKey[] = ["offers", "fees", "earn", "partners", "other"];

const FILTER_OF: Record<EventKind, FilterKey> = { offer: "offers", fee: "fees", earn: "earn", partner: "partners", chart: "partners", other: "other" };

export interface ChangeDay {
  start: string;
  end: string;
  exact: boolean;
  items: ListItem[];
}

export interface ChangesIndex {
  days: ChangeDay[];
  shown: number;
  total: number;
  latest: ListItem | null;
  filters: { key: FilterKey; count: number }[];
  months: { month: string; count: number }[];
}

export interface ChangesMonth {
  month: string;
  days: ChangeDay[];
  also: ListItem[];
  counts: ChangeCounts;
  existing: number;
  prev: string | null;
  next: string | null;
  lastChanged: string | null;
}

export interface ComingUp {
  months: { month: string; items: UpcomingItem[] }[];
  also: UpcomingItem[];
  next: UpcomingItem | null;
  events: number;
  offerEnds: number;
}

const descending = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
const monthOf = (iso: string) => iso.slice(0, 7);

export function filterKey(kind: EventKind): FilterKey {
  return FILTER_OF[kind];
}

export function byDay(items: ListItem[]): ChangeDay[] {
  const days = new Map<string, ChangeDay>();
  for (const item of items) {
    const key = `${item.start}|${item.end}`;
    const day = days.get(key) ?? { start: item.start, end: item.end, exact: item.exact, items: [] };
    day.items.push(item);
    days.set(key, day);
  }
  return [...days.values()].sort((a, b) => descending(a.end, b.end) || descending(a.start, b.start));
}

interface Listed {
  dataset: Dataset;
  cards: Cards;
  events: DatedEvent[];
  today: string;
}

function listed(dataset: Dataset, today: string): Listed {
  return { dataset, cards: cardsById(cardViews(dataset, today)), events: datedEvents(dataset), today };
}

export function changeMonths(dataset: Dataset, today: string): ChangesMonth[] {
  return months(listed(dataset, today));
}

function months({ dataset, cards, events, today }: Listed): ChangesMonth[] {
  const past = events.filter((e) => pastListable(e, cards, today));
  const current = monthOf(today);
  const first = past.length > 0 ? monthOf(past[0].end) : current;
  const out: ChangesMonth[] = [];
  for (let month = first; month <= current; month = shiftMonth(month, 1)) {
    const inMonth = past.filter((e) => monthOf(e.end) === month);
    const items = listItems(dataset, cards, inMonth, (e) => e.end, today).reverse();
    const also = unwordedItems(dataset, cards, inMonth, (e) => e.end, today).reverse();
    const dates = [...items, ...also].map((i) => i.date).sort(descending);
    out.push({
      month,
      days: byDay(items),
      also,
      counts: countChanges(events, month, today),
      existing: monthEvents(events, month, today).filter((e) => e.audience === "existing").length,
      prev: month === first ? null : shiftMonth(month, -1),
      next: month === current ? null : shiftMonth(month, 1),
      lastChanged: dates[0] ?? null,
    });
  }
  return out;
}

export function changesIndex(dataset: Dataset, today: string): ChangesIndex {
  const context = listed(dataset, today);
  const { cards, events } = context;
  const all = pastItems(dataset, cards, events, today);
  const shown = all.slice(0, CHANGES_SHOWN);
  return {
    days: byDay(shown),
    shown: shown.length,
    total: all.length,
    latest: shown[0] ?? null,
    filters: FILTER_KEYS.map((key) => ({ key, count: shown.filter((i) => filterKey(i.kind) === key).length })),
    months: months(context).map((m) => ({ month: m.month, count: m.counts.total })),
  };
}

export function comingUpView(dataset: Dataset, today: string): ComingUp {
  const { cards, events } = listed(dataset, today);
  const items = upcomingItems(dataset, cards, events, today);
  const months = new Map<string, UpcomingItem[]>();
  for (const item of items) months.set(monthOf(item.date), [...(months.get(monthOf(item.date)) ?? []), item]);
  const offerEnds = offerEndItems(cards).length;
  return {
    months: [...months].map(([month, monthItems]) => ({ month, items: monthItems })),
    also: upcomingUnworded(dataset, cards, events, today),
    next: items[0] ?? null,
    events: items.length - offerEnds,
    offerEnds,
  };
}
