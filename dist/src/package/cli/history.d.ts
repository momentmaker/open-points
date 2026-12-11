import type { HistoryEntry } from "../../rules.js";
export declare function parseHistory(text: string): {
    entries: HistoryEntry[];
} | {
    error: string;
};
