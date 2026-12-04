import { z } from "zod";
import { replay, type Source, type Timeline } from "../../src/replay.js";
import { toWindow } from "../../src/dates.js";
import { SCHEMA_BASE } from "../../src/schema.js";
import { shortQuote } from "../backfill/assemble.js";
import { compactForMatch } from "../text/text.js";
import type { RecordStore } from "./records.js";

export const allianceSchema = z.object({
  is_member_page: z.boolean().describe("True if the page lists the alliance's member airlines"),
  members: z.array(z.object({ airline: z.string(), iata: z.string().describe("Two-character IATA code"), quote: z.string().describe("The page text naming this member, copied exactly") })),
});

export const ALLIANCE_SYSTEM_PROMPT = `You read an airline alliance's member page and list every full member airline (not connecting partners or affiliates unless the page calls them members). Give each airline's name as written, its two-character IATA code, and the exact page text naming it.`;

export interface Member {
  airline: string;
  iata: string;
  quote: string;
}

export function checkMembers(members: Member[], pageText: string): { kept: Member[]; dropped: { member: Member; reason: string }[] } {
  const page = compactForMatch(pageText);
  const kept: Member[] = [];
  const dropped: { member: Member; reason: string }[] = [];
  for (const member of members) {
    if (!/^[A-Za-z0-9]{2}$/.test(member.iata)) dropped.push({ member, reason: "IATA code isn't two letters or digits" });
    else if (member.quote.trim() === "") dropped.push({ member, reason: "empty quote" });
    else if (!page.includes(compactForMatch(member.quote))) dropped.push({ member, reason: "quote not on the page" });
    else kept.push(member);
  }
  return { kept, dropped };
}

function freeEventKey(existing: Timeline, today: string): string {
  const base = `${today.slice(0, 7)}-members`;
  const used = new Set(existing.events.map((e) => e.key));
  let key = base;
  for (let n = 2; used.has(key); n += 1) key = `${base}-${n}`;
  return key;
}

export function buildAllianceWrites(input: { alliance: string; members: Member[]; complete: boolean; pageUrl: string; today: string; store: RecordStore }): {
  writes: Map<string, Timeline>;
  added: string[];
  removed: string[];
} {
  const { alliance, pageUrl, today, store } = input;
  if (input.members.length === 0) throw new Error(`${alliance}: no members were read from ${pageUrl}; nothing to compare`);
  const existing = store.read(alliance);
  if (!existing) throw new Error(`${alliance} doesn't exist; add the alliance record first`);
  const later = existing.events.map((e) => toWindow(e.effective).start).filter((start) => start > today).sort()[0];
  if (later) throw new Error(`${alliance} has a change recorded for ${later}; update its members by hand`);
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
  if (!state.members_complete && input.complete && removed.length === 0) changes.push({ op: "set" as const, path: "/members_complete", from: false, to: true });
  if (changes.length > 0) {
    const next = structuredClone(existing);
    next.events.push({ key: freeEventKey(existing, today), announced: null, effective: today, audience: "all", changes, sources: [cite(input.members[0].quote)], note: null });
    writes.set(alliance, next);
  }
  for (const m of input.members) {
    const id = `global/carriers/${m.iata.toLowerCase()}`;
    if (store.read(id) || writes.has(id)) continue;
    writes.set(id, { $schema: `${SCHEMA_BASE}carrier.schema.json`, id, initial: { effective: today, state: { iata: m.iata.toUpperCase(), name: { en: m.airline }, program: null }, sources: [cite(m.quote)] }, events: [] });
  }
  return { writes, added, removed };
}
