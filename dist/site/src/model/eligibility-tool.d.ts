import { type Eligibility, type HistoryEntry, type Status } from "../../../src/rules.js";
import { type Dataset, type Entity } from "../../../src/state.js";
export declare const STORAGE_KEY = "op-eligibility-v1";
export declare const NO_BLOCK = "No published rule we track blocks this";
export declare const RESULT_LABEL = "Published rules only; issuers also decide case by case.";
export declare const MAX_MONTH_ONLY = 6;
export type Segment = "personal" | "business";
export interface OtherCard {
    issuer: string;
    segment: Segment;
}
export interface HeldCard {
    card: string | OtherCard;
    opened: string;
    closed: string | null;
    bonus: "yes" | "no" | "unknown";
    bonusDate: string | null;
    authorizedUser: boolean;
}
export interface VerdictLine {
    text: string;
    rule: string;
    ruleUrl: string;
    verified: boolean;
}
export interface ToolVerdict {
    status: Status;
    lines: VerdictLine[];
    notes: string[];
    decidingCards: string[];
}
export interface CardResult {
    card: string;
    key: string;
    name: string;
    path: string;
    issuer: string;
    issuerName: string;
    approval: ToolVerdict;
    bonus: ToolVerdict;
}
export interface ResultGroup {
    issuer: string;
    issuerName: string;
    cards: CardResult[];
}
export declare function heldLabels(dataset: Dataset, list: HeldCard[], today: string): string[];
export declare function validateHeld(dataset: Dataset, list: HeldCard[], today: string): string[];
export declare function historyVariants(list: HeldCard[], today: string): HistoryEntry[][];
export declare function openCards(dataset: Dataset, today: string): Entity[];
export declare function variantRuns(dataset: Dataset, list: HeldCard[], today: string): {
    card: string;
    runs: Eligibility[];
}[];
export declare function cardVerdicts(dataset: Dataset, list: HeldCard[], today: string): CardResult[];
export declare function resultGroups(results: CardResult[]): ResultGroup[];
export declare function resolveFocus(dataset: Dataset, value: string | undefined, today: string): {
    card: string;
    name: string;
} | {
    message: string;
} | null;
export declare function writeStored(cards: HeldCard[]): string;
export declare function readStored(text: string | null): {
    cards: HeldCard[];
    problem: string | null;
};
export declare function joinDate(month: string, day: string): string;
export declare function splitDate(value: string): {
    month: string;
    day: string;
};
export declare function heldSummary(held: HeldCard): string;
export declare function cardOptions(dataset: Dataset, today: string): {
    issuer: string;
    options: {
        value: string;
        label: string;
    }[];
}[];
export declare function issuerOptions(dataset: Dataset, today: string): {
    value: string;
    label: string;
}[];
export declare function resultSummary(results: CardResult[]): string;
export declare function typedBankMatch(dataset: Dataset, typed: string, today: string): string | null;
export declare function bankWarnings(dataset: Dataset, list: HeldCard[], today: string): string[];
