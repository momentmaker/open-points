import type { Board } from "../model/board.js";
import type { FilterKey } from "../model/changes.js";
import type { EventKind } from "../model/events.js";
import type { SeriesPoint, Standing } from "../model/standing.js";
import type { CardStatus, CardView } from "../model/view.js";
export declare const VARIES = "(varies by applicant)";
export declare function eventKindText(kind: EventKind): string;
export declare function filterText(key: FilterKey): string;
export declare function whenText(item: {
    exact: boolean;
    start: string;
    end: string;
}): string;
export declare function networkName(network: string | null): string;
export declare function onlyCardsLead(): string;
export declare function cardRuleUnrecorded(): string;
export declare function statusText(status: CardStatus): string | null;
export declare function fxText(bps: number | null): string;
export declare function channelText(channel: string): string;
export declare function sourceKindText(kind: string): string;
export declare function standingBadge(standing: Standing): {
    tone: "signal" | "neutral";
    text: string;
} | null;
export declare function offerAmount(offer: {
    points: number | null;
    upTo: boolean;
    extras: string[];
}): string;
export declare function offerUnit(offer: {
    upTo: boolean;
    extras: string[];
}): string;
export declare function offerReading(v: CardView): {
    value: string;
    sub: string | undefined;
    current: boolean;
};
export declare function seriesPoints(p: {
    points: number | null;
    upTo: boolean;
    extras?: string[];
    unknown?: true;
}): string;
export declare function seriesShort(p: {
    points: number;
    upTo: boolean;
}): string;
export declare function freshTone(verified: string, today: string): "good" | "warn";
export declare function countdownText(i: {
    exact: boolean;
    by: boolean;
    days: number;
}): string;
export declare function monthAnswer(m: {
    counts: Board["changesThisMonth"];
    existing: number;
}, name: string, current: boolean): string;
export declare function changesSplit(c: Board["changesThisMonth"]): string | null;
export declare function atHighBadge(o: {
    points: number;
    upTo: boolean;
    standing: Standing;
}): {
    tone: "signal" | "neutral";
    arrow: string;
    text: string;
};
export declare function seriesWhen(p: SeriesPoint, current: boolean): {
    text: string;
    window: string | null;
};
export declare function poolingText(pooling: string | null): string;
export declare function pricingText(chart: {
    pricing: string;
} | null): string;
export declare function minimumText(minimum: number | "none" | null): string;
export declare function memberTotal(count: number, complete: boolean): string;
export declare function memberCount(count: number, complete: boolean, word: string): string;
export declare function noneOrUnrecorded<T>(value: T | "none" | null): T | string;
export declare function cardCount(open: number, closed: number): string;
