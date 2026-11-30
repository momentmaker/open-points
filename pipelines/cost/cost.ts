import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CostReport } from "../extract/budget.js";

export const DEFAULT_CALL_USD = 0.07;

export interface CostEntry extends CostReport {
  date: string;
  command: string;
  subject: string;
  storeHits: number;
  via?: string;
  apiEquivalentUsd?: number;
}

const isSession = (e: CostEntry): boolean => e.via === "session";

const kTokens = (n: number): string => `${Math.round(n / 1000)}k`;

export function formatCost(r: CostReport & { storeHits: number; apiEquivalentUsd?: number }): string {
  const average = r.calls > 0 ? ` ($${(r.usd / r.calls).toFixed(3)} per call)` : "";
  const api = r.apiEquivalentUsd === undefined ? "" : `; the API would have charged $${r.apiEquivalentUsd.toFixed(2)}`;
  return `API calls ${r.calls} (${r.storeHits} served from the store), ${kTokens(r.inputTokens)} input and ${kTokens(r.outputTokens)} output tokens, $${r.usd.toFixed(2)}${average}${api}`;
}

export function appendCostLog(file: string, entry: CostEntry): void {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

export function recordRun(file: string, entry: CostEntry): boolean {
  if (entry.calls === 0 && entry.storeHits === 0) return false;
  appendCostLog(file, entry);
  return true;
}

export function readCostLog(file: string): CostEntry[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf-8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as CostEntry);
}

export function averageCallUsd(all: CostEntry[]): number {
  const entries = all.filter((e) => !isSession(e));
  const calls = entries.reduce((n, e) => n + e.calls, 0);
  return calls > 0 ? entries.reduce((n, e) => n + e.usd, 0) / calls : DEFAULT_CALL_USD;
}

export function estimateText(e: { sampleReads: number; storedReads: number; perCallUsd: number; maxProbesPerChange: number }): string {
  const reads = (e.sampleReads - e.storedReads) * e.perCallUsd;
  const perChange = e.maxProbesPerChange * e.perCallUsd;
  return `${e.sampleReads} quarterly reads, ${e.storedReads} already stored: about $${reads.toFixed(2)} to read them, plus up to $${perChange.toFixed(2)} for each change found.`;
}

export function sessionEstimateText(e: { sampleReads: number; storedReads: number; maxProbesPerChange: number }): string {
  return `${e.sampleReads} quarterly reads, ${e.storedReads} already stored: about ${e.sampleReads - e.storedReads} calls on your Claude subscription, plus up to ${e.maxProbesPerChange} for each change found.`;
}

export function summarizeLog(entries: CostEntry[]): string[] {
  const groups = new Map<string, { runs: number; calls: number; usd: number }>();
  for (const e of entries) {
    const key = `${e.command} ${e.subject}`;
    const group = groups.get(key) ?? { runs: 0, calls: 0, usd: 0 };
    groups.set(key, { runs: group.runs + 1, calls: group.calls + e.calls, usd: group.usd + e.usd });
  }
  const lines = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, g]) => `${key}: ${g.runs} run${g.runs === 1 ? "" : "s"}, ${g.calls} calls, $${g.usd.toFixed(2)}`);
  const apiCards = new Set(entries.filter((e) => !isSession(e) && e.command === "backfill").map((e) => `backfill ${e.subject}`));
  const cards = [...groups.entries()].filter(([key]) => apiCards.has(key));
  if (cards.length > 0) {
    const perCard = cards.reduce((n, [, g]) => n + g.usd, 0) / cards.length;
    lines.push(`Average backfill cost per card: $${perCard.toFixed(2)} over ${cards.length} card${cards.length === 1 ? "" : "s"}`);
  }
  const sessions = entries.filter(isSession);
  if (sessions.length > 0) {
    const sessionCalls = sessions.reduce((n, e) => n + e.calls, 0);
    const wouldCost = sessions.reduce((n, e) => n + (e.apiEquivalentUsd ?? 0), 0);
    lines.push(`Session runs: ${sessionCalls} calls, $0.00 spent; the API would have charged $${wouldCost.toFixed(2)}`);
  }
  const calls = entries.reduce((n, e) => n + e.calls, 0);
  const usd = entries.reduce((n, e) => n + e.usd, 0);
  lines.push(`Total: ${calls} calls, $${usd.toFixed(2)} ($${averageCallUsd(entries).toFixed(3)} per call)`);
  return lines;
}
