import type { Dataset } from "../../../src/state.js";
import { type CardView } from "./card.js";
import { type DatedEvent, type EventKind } from "./events.js";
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
export type UpcomingItem = ListItem & {
    days: number;
    by: boolean;
};
export interface ChangeCounts {
    total: number;
    offers: number;
    fees: number;
    earn: number;
    partnersAndCharts: number;
    other: number;
}
export type Cards = Map<string, CardView>;
export declare const EXISTING = " (existing cardholders)";
export declare const touches: (a: string, b: string) => boolean;
export declare const cardName: (v: CardView) => string;
export declare function cardViews(dataset: Dataset, today: string): CardView[];
export declare function cardsById(views: CardView[]): Cards;
export declare function monthEvents(events: DatedEvent[], month: string, today: string): DatedEvent[];
export declare function countChanges(events: DatedEvent[], month: string, today: string): ChangeCounts;
export declare function pastListable(e: DatedEvent, cards: Cards, today: string): boolean;
export declare function upcomingListable(e: DatedEvent, cards: Cards, today: string): boolean;
export type Grouped = Pick<ListItem, "entityId" | "start" | "end" | "kind" | "audience">;
export declare const groupKey: (g: Grouped) => string;
export declare function listItems(dataset: Dataset, cards: Cards, events: DatedEvent[], dateOf: (e: DatedEvent) => string, today: string): ListItem[];
export declare function unwordedItems(dataset: Dataset, cards: Cards, events: DatedEvent[], dateOf: (e: DatedEvent) => string, today: string): ListItem[];
export declare function newestFirst(items: ListItem[]): ListItem[];
export declare function pastItems(dataset: Dataset, cards: Cards, events: DatedEvent[], today: string): ListItem[];
export declare function allPastItems(dataset: Dataset, today: string): ListItem[];
export declare function offerEndItems(cards: Cards): ListItem[];
export declare function upcomingItems(dataset: Dataset, cards: Cards, events: DatedEvent[], today: string): UpcomingItem[];
export declare function upcomingUnworded(dataset: Dataset, cards: Cards, events: DatedEvent[], today: string): UpcomingItem[];
