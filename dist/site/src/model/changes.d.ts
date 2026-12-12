import type { Dataset } from "../../../src/state.js";
import { type EventKind } from "./events.js";
import { type ChangeCounts, type ListItem, type UpcomingItem } from "./listable.js";
export declare const CHANGES_SHOWN = 50;
export type FilterKey = "offers" | "fees" | "earn" | "partners" | "other";
export interface ChangeDay {
    start: string;
    end: string;
    exact: boolean;
    items: ListItem[];
}
export interface ChangesIndex {
    days: ChangeDay[];
    shown: number;
    counted: number;
    latest: ListItem | null;
    summary: string;
    filters: {
        key: FilterKey;
        count: number;
    }[];
    months: {
        month: string;
        count: number;
    }[];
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
    months: {
        month: string;
        items: UpcomingItem[];
    }[];
    also: UpcomingItem[];
    next: UpcomingItem | null;
    events: number;
    offerEnds: number;
    summary: string;
}
export declare function filterKey(kind: EventKind): FilterKey;
export declare function byDay(items: ListItem[]): ChangeDay[];
export declare function changeMonths(dataset: Dataset, today: string): ChangesMonth[];
export declare function changesIndex(dataset: Dataset, today: string): ChangesIndex;
export declare function comingUpView(dataset: Dataset, today: string): ComingUp;
