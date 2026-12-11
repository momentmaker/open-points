import { type Dataset } from "./state.js";
export interface HistoryEntry {
    card: string | {
        issuer: string;
        segment: "personal" | "business" | "corporate";
        reports_to_personal_credit: boolean | null;
    };
    opened: string;
    closed: string | null;
    bonus_received: string | "none" | null;
    authorized_user: boolean;
}
export type Status = "likely" | "blocked" | "uncertain";
export interface Reason {
    rule: string;
    status: "blocked" | "uncertain";
    until: string | null;
    verified: boolean;
    summary: string;
}
export interface Verdict {
    status: Status;
    reasons: Reason[];
}
export interface Eligibility {
    approval: Verdict;
    bonus: Verdict;
}
type Window = {
    months: number;
} | {
    days: number;
};
export declare function addWindow(date: string, window: Window): string;
export declare function eligibility(dataset: Dataset, cardId: string, history: HistoryEntry[], opts?: {
    asOf?: string;
}): Eligibility;
export declare function rulesGoverning(dataset: Dataset, cardId: string, opts?: {
    asOf?: string;
}): string[];
export {};
