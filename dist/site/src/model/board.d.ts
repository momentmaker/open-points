import type { Dataset } from "../../../src/state.js";
import { type ChangeCounts, type ListItem, type UpcomingItem } from "./listable.js";
import { type Standing } from "./standing.js";
export type BoardItem = ListItem;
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
        changeBasis: {
            since: string;
            cards: number;
        } | null;
    } | null;
    changesThisMonth: ChangeCounts;
    verifiedThisWeek: {
        verified: number;
        watched: number;
    } | null;
    dataDate: string;
    offersAtHigh: {
        id: string;
        path: string;
        name: string;
        points: number;
        upTo: boolean;
        standing: Standing;
        series: {
            points: number;
            upTo: boolean;
        }[];
    }[];
    comingUp: UpcomingItem[];
    whatChanged: BoardItem[];
}
export declare function board(dataset: Dataset, today: string, dataDate: string, verified: Record<string, string> | null): Board;
