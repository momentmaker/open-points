import { z } from "zod";
import { replay, type Source, type Timeline } from "../../src/replay.js";
import { SCHEMA_BASE } from "../../src/schema.js";
import { shortQuote } from "../backfill/assemble.js";
import type { RecordStore } from "./records.js";

export const allianceSchema = z.object({
  is_member_page: z.boolean().describe("True if the page lists the alliance's member airlines"),
  members: z.array(z.object({ airline: z.string(), iata: z.string().describe("Two-character IATA code"), quote: z.string().describe("The page text naming this member, copied exactly") })),
});

export const ALLIANCE_SYSTEM_PROMPT = `You read an airline alliance's member page and list every full member airline (not connecting partners or affiliates unless the page calls them members). Give each airline's name as written, its two-character IATA code, and the exact page text naming it.`;

function freeEventKey(existing: Timeline, today: string): string {
  const base = `${today.slice(0, 7)}-members`;
  const used = new Set(existing.events.map((e) => e.key));
  let key = base;
  for (let n = 2; used.has(key); n += 1) key = `${base}-${n}`;
  return key;
}

export function buildAllianceWrites(input: { alliance: string; members: { airline: string; iata: string; quote: string }[]; pageUrl: string; today: string; store: RecordStore }): {
  writes: Map<string, Timeline>;
  added: string[];
  removed: string[];
} {
  const { alliance, pageUrl, today, store } = input;
  const existing = store.read(alliance);
  if (!existing) throw new Error(`${alliance} doesn't exist; add the alliance record first`);
  const cite = (quote: string): Source => ({ url: pageUrl, archive_url: null, type: "primary", kind: "official-page", accessed: today, quote: shortQuote(quote) });
  const state = replay(existing, "new").state as { members: Record<string, true>; members_complete: boolean };
  const codes = [...new Set(input.members.map((m) => m.iata.toLowerCase()))].sort();
  const before = Object.keys(state.members).sort();
  const writes = new Map<string, Timeline>();
  const added = codes.filter((c) => !before.includes(c));
  const removed = before.filter((c) => !codes.includes(c));
  const members: Record<string, true> = Object.fromEntries([...codes, ...removed].sort().map((c) => [c, true as const]));
  const changes = [];
  if (added.length > 0) changes.push({ op: "set" as const, path: "/members", from: state.members, to: members });
  if (!state.members_complete && removed.length === 0) changes.push({ op: "set" as const, path: "/members_complete", from: false, to: true });
  if (changes.length > 0) {
    const next = structuredClone(existing);
    next.events.push({ key: freeEventKey(existing, today), announced: null, effective: today, audience: "all", changes, sources: [cite(input.members[0]?.quote ?? "")], note: null });
    writes.set(alliance, next);
  }
  for (const m of input.members) {
    const id = `global/carriers/${m.iata.toLowerCase()}`;
    if (store.read(id) || writes.has(id)) continue;
    writes.set(id, { $schema: `${SCHEMA_BASE}carrier.schema.json`, id, initial: { effective: today, state: { iata: m.iata.toUpperCase(), name: { en: m.airline }, program: null }, sources: [cite(m.quote)] }, events: [] });
  }
  return { writes, added, removed };
}
