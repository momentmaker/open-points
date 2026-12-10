import type { Kind } from "../../../src/kinds.js";

export type ResultKind = "Tool" | "Card" | "Program" | "Airline" | "Alliance" | "Issuer" | "Chart" | "Page";

const KIND_ORDER: readonly ResultKind[] = ["Tool", "Card", "Program", "Airline", "Alliance", "Issuer", "Chart", "Page"];

const GROUP_LABEL: Readonly<Record<ResultKind, string>> = {
  Tool: "Tools",
  Card: "Cards",
  Program: "Programs",
  Airline: "Airlines",
  Alliance: "Alliances",
  Issuer: "Issuers",
  Chart: "Charts",
  Page: "Pages",
};

const FROM_ENTITY: Readonly<Partial<Record<Kind, ResultKind>>> = {
  card: "Card",
  program: "Program",
  carrier: "Airline",
  alliance: "Alliance",
  issuer: "Issuer",
  "award-chart": "Chart",
  "hotel-chart": "Chart",
};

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

/** Reads the normalized query; Phase 3 tool shortcuts ("JFK HND business", "compare …") are added here. */
export type Shortcut = (normalized: string) => Target[];

export const SHORTCUTS: readonly Shortcut[] = [];

export function resultKind(kind: Kind | null): ResultKind {
  return (kind && FROM_ENTITY[kind]) ?? "Page";
}

export function metaKind(value: unknown): ResultKind {
  return KIND_ORDER.includes(value as ResultKind) ? (value as ResultKind) : "Page";
}

export function normalize(text: string): string {
  return text
    .replace(/[®™℠]/g, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const byKindThenName = (a: Target, b: Target) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.name.localeCompare(b.name, "en") || a.path.localeCompare(b.path);

export function aliasIndex(entries: AliasEntry[]): AliasIndex {
  const targets = entries.map((e) => e.target).sort(byKindThenName);
  const position = new Map(targets.map((t, i) => [t, i]));
  const tiers = new Map<string, { names: Set<number>; ids: Set<number> }>();
  const add = (alias: string, tier: "names" | "ids", i: number) => {
    const key = normalize(alias);
    if (!key) return;
    if (!tiers.has(key)) tiers.set(key, { names: new Set(), ids: new Set() });
    tiers.get(key)![tier].add(i);
  };
  const codes: Record<string, number[]> = {};
  for (const { target, names, ids, codes: own = [] } of entries) {
    const i = position.get(target)!;
    for (const name of names) add(name, "names", i);
    for (const id of ids) add(id, "ids", i);
    for (const code of own) if (!(codes[code] ??= []).includes(i)) codes[code]!.push(i);
  }
  const ascending = (set: Set<number>) => [...set].sort((a, b) => a - b);
  const aliases: Record<string, number[]> = {};
  for (const [key, { names, ids }] of tiers) aliases[key] = [...ascending(names), ...ascending(ids).filter((i) => !names.has(i))];
  for (const list of Object.values(codes)) list.sort((a, b) => a - b);
  return { targets, aliases, codes };
}

export function parseQuery(query: string, index: AliasIndex | null, shortcuts: readonly Shortcut[] = SHORTCUTS): ParsedQuery {
  const text = query.trim();
  const key = normalize(text);
  if (!key) return { text: "", jumps: [] };
  const matches = [...(index?.codes[text] ?? []), ...(index?.aliases[key] ?? [])];
  const found = [...shortcuts.flatMap((shortcut) => shortcut(key)), ...matches.map((i) => index!.targets[i]!)];
  const jumps = found.filter((t, i) => found.findIndex((u) => u.path === t.path) === i);
  return { text, jumps };
}

export function groupResults(jumps: Target[], hits: Hit[]): Group[] {
  const jumped = new Set(jumps.map((t) => t.path));
  const groups: Group[] = jumps.length > 0 ? [{ label: "Go to", items: jumps }] : [];
  for (const kind of KIND_ORDER) {
    const items = hits.filter((h) => h.kind === kind && !jumped.has(h.path));
    if (items.length > 0) groups.push({ label: GROUP_LABEL[kind], items });
  }
  return groups;
}

export function countResults(jumps: Target[], hits: Hit[], searchTotal: number): { shown: number; total: number } {
  const hitPaths = new Set(hits.map((h) => h.path));
  const jumpPaths = new Set(jumps.map((t) => t.path));
  const shown = jumps.length + hits.filter((h) => !jumpPaths.has(h.path)).length;
  return { shown, total: Math.max(shown, searchTotal + jumps.filter((t) => !hitPaths.has(t.path)).length) };
}

export function countText(count: number, query: string, total = count): string {
  if (total === 0) return `No results for “${query}”`;
  const results = `${total} result${total === 1 ? "" : "s"}`;
  return count < total ? `${count} of ${results}` : results;
}

export function itemText(item: Target | Hit): { title: string; kind: ResultKind; excerpt: string | null } {
  if ("title" in item) return { title: item.title, kind: item.kind, excerpt: item.excerpt || null };
  return { title: item.name, kind: item.kind, excerpt: null };
}

export function queryFromUrl(search: string): string {
  return (new URLSearchParams(search).get("q") ?? "").trim();
}
