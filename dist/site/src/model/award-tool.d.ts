import { type AwardQuote, type Cabin } from "../../../src/awards.js";
import { type Dataset } from "../../../src/state.js";
import { type Params } from "../lib/url-state.js";
export declare const AWARD_PARAMS: readonly ["from", "to", "via", "cabin", "carrier", "date"];
export declare const CHART_PRICE_LABEL = "Chart price; check availability with the program. A price here doesn't mean a seat is available.";
export interface AwardForm {
    from: string;
    to: string;
    via: string[];
    cabin: Cabin;
    carriers: string[];
    date: string | null;
}
export interface BankRow {
    name: string;
    path: string;
    ratio: string | null;
    note: string | null;
}
export interface QuoteRow {
    program: {
        id: string;
        name: string;
        path: string;
    };
    price: string;
    detail: string[];
    kind: "priced" | "dynamic" | "unknown";
    chartPath: string | null;
    sources: {
        label: string;
        url: string;
    }[];
    verified: string | null;
    banks: BankRow[];
}
export interface ReachEntry {
    bank: string;
    name: string;
    path: string;
    ratio: string | null;
    onlyCards: string[] | null;
    cardRuleRecorded: boolean;
    otherRatios: {
        ratio: string;
        cards: string[];
    }[];
}
export type ReachIndex = Record<string, ReachEntry[]>;
export interface ResultGroup {
    carrier: string;
    rows: QuoteRow[];
    none: string | null;
}
export declare function airportCodes(dataset: Dataset): Set<string>;
export declare function carrierCodes(dataset: Dataset, today: string): Map<string, string>;
export declare function carrierOptions(dataset: Dataset, today: string): {
    code: string;
    name: string;
}[];
export declare function parseAwardForm(params: Params, airports: ReadonlySet<string>, carriers: ReadonlyMap<string, string>): {
    form: AwardForm;
} | {
    errors: string[];
};
export declare function resolveAward(params: Params, unknown: string[], airports: ReadonlySet<string>, carriers: ReadonlyMap<string, string>): {
    form: AwardForm | null;
    messages: string[];
};
export declare function quoteRow(dataset: Dataset, quote: AwardQuote, today: string, reach: ReachIndex): QuoteRow;
export declare function carrierLabel(dataset: Dataset, id: string, today: string): {
    name: string;
    label: string;
};
export declare function awardResults(dataset: Dataset, form: AwardForm, today: string, reach: ReachIndex): ResultGroup[];
export declare function awardSummary(groups: ResultGroup[]): string;
