import type { Kind } from "../../../src/kinds.js";
export type ResultKind = "Tool" | "Card" | "Program" | "Airline" | "Alliance" | "Issuer" | "Chart" | "Page";
export interface Target {
    name: string;
    path: string;
    kind: ResultKind;
}
export interface AliasEntry {
    target: Target;
    names: string[];
    ids: string[];
    /** Matched exactly as written, so "AS" jumps to an airline and "as" is just a word. */
    codes?: string[];
}
export interface AliasIndex {
    targets: Target[];
    aliases: Record<string, number[]>;
    codes: Record<string, number[]>;
    /** Every airport's IATA code, space-separated; only the build writes it. */
    airports?: string;
}
export interface Hit {
    path: string;
    title: string;
    kind: ResultKind;
    excerpt: string;
}
export interface Group {
    label: string;
    items: (Target | Hit)[];
}
export interface ParsedQuery {
    text: string;
    jumps: Target[];
}
export type Shortcut = (query: {
    raw: string;
    normalized: string;
}, index: AliasIndex) => Target[];
export declare const awardShortcut: Shortcut;
export declare const compareShortcut: Shortcut;
export declare const toolNameShortcut: Shortcut;
export declare const SHORTCUTS: readonly Shortcut[];
export declare function resultKind(kind: Kind | null): ResultKind;
export declare function metaKind(value: unknown): ResultKind;
export declare function normalize(text: string): string;
export declare function aliasIndex(entries: AliasEntry[]): AliasIndex;
export declare function parseQuery(query: string, index: AliasIndex | null, shortcuts?: readonly Shortcut[]): ParsedQuery;
export declare function groupResults(jumps: Target[], hits: Hit[]): Group[];
export declare function countResults(jumps: Target[], hits: Hit[], searchTotal: number): {
    shown: number;
    total: number;
};
export declare function countText(count: number, query: string, total?: number): string;
export declare function itemText(item: Target | Hit): {
    title: string;
    kind: ResultKind;
    excerpt: string | null;
};
export declare function queryFromUrl(search: string): string;
