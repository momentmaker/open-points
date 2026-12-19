import { type Dataset } from "../../../src/state.js";
import type { Change } from "../../../src/pointer.js";
import { type Named } from "./entity.js";
import { type DatedEvent } from "./events.js";
export interface TransferLine {
    id: string;
    from: Named;
    to: Named;
    ratio: string | null;
    ratioByCard: {
        card: Named;
        ratio: string;
    }[];
    requiresAnyCard: Named[] | null;
    cardRuleRecorded: boolean;
    status: "announced" | "active" | "ended";
    transferTime: string | null;
    minimum: number | "none" | null;
    fee: string | null;
    fromType: string;
    starts: {
        start: string;
        end: string;
    } | null;
    ended: {
        start: string;
        end: string;
    } | null;
}
type Hours = {
    min_hours: number;
    max_hours: number;
};
export declare function durationText(time: Hours | null): string | null;
export declare const NO_FEE = "None";
export declare function programType(dataset: Dataset, id: string, today: string): string;
export declare function transferLines(dataset: Dataset, today: string): TransferLine[];
export declare function opensTo(line: TransferLine, cardId: string): boolean;
export declare function cardRatio(line: TransferLine, cardId: string): string | null;
export declare function ratioGroups(line: TransferLine): {
    ratio: string;
    cards: Named[];
}[];
export declare const cardsKey: (cards: Named[]) => string;
export declare function sharedGate(lines: TransferLine[]): Named[] | null;
export interface TransferWords {
    subject: string;
    ratio: string;
    perCard: string;
    fee: string;
    ended: string;
    reopened: string;
    starts: string;
}
export declare function pairWords(pair: string): TransferWords;
export declare function transferChangeText(dataset: Dataset, change: Change, words: TransferWords, today: string): string | null;
export declare function transferEventText(dataset: Dataset, event: DatedEvent, programId: string, today: string): string;
export {};
