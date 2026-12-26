import { type Timeline } from "../../../src/replay.js";
export type Standing = {
    kind: "highest";
    count: number;
    since: string;
} | {
    kind: "above-usual" | "below-usual";
    usual: number;
    count: number;
    since: string;
} | {
    kind: "usual";
    count: number;
    since: string;
} | null;
type State = Record<string, unknown>;
export declare function offerPoints(offer: unknown): number | null;
export declare function offerExtras(offer: unknown): string[];
export declare function isUpTo(offer: unknown): boolean;
export declare function publicOffer(state: State | null): unknown;
export declare function liveOffer(state: State, date: string): unknown;
export interface SeriesPoint {
    start: string;
    end: string;
    exact: boolean;
}
type OfferReading = {
    points: number | null;
    upTo: boolean;
    extras: string[];
    unknown?: true;
};
export type OfferPoint = SeriesPoint & OfferReading;
export declare const inEffectBy: (p: SeriesPoint) => string;
export declare function valueHistory<T>(timeline: Timeline, today: string, read: (state: State) => T | null, same?: (a: T, b: T) => boolean): (SeriesPoint & {
    value: T;
})[];
export declare function offerHistory(timeline: Timeline, today: string): OfferPoint[];
export declare function standing(offers: OfferPoint[]): Standing;
export {};
