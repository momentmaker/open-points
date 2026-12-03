import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Budget } from "../extract/budget.js";
import type { ParseClient } from "../extract/claude.js";
import type { JsonStore } from "../leads/finder.js";
import { askStructured, SMALL_MODEL } from "../watch/model.js";

export type AliasTable = Record<string, string>;

export interface Proposal {
  name: string;
  kind: "airline" | "hotel";
  slug: string;
  programName: string;
  iata: string | null;
  carrierName: string | null;
}

export type OverrideTable = Record<string, Omit<Proposal, "name">>;

export interface NameProposer {
  propose(name: string, kind: "airline" | "hotel"): Promise<Proposal>;
}

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[®™©]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function loadAliases(file: string): AliasTable {
  return JSON.parse(readFileSync(file, "utf-8")) as AliasTable;
}

const overrideTableSchema = z.record(
  z.string(),
  z.strictObject({ kind: z.enum(["airline", "hotel"]), slug: z.string(), programName: z.string(), iata: z.string().nullable(), carrierName: z.string().nullable() }),
);

export function loadOverrides(file: string): OverrideTable {
  const table = overrideTableSchema.parse(JSON.parse(readFileSync(file, "utf-8")));
  for (const key of Object.keys(table)) {
    if (normalizeName(key) !== key) throw new Error(`${file}: override key "${key}" must be the normalized name "${normalizeName(key)}"`);
  }
  return table;
}

export function resolveName(name: string, table: AliasTable): string | null {
  return table[normalizeName(name)] ?? null;
}

const containsWords = (outer: string, inner: string): boolean => ` ${outer} `.includes(` ${inner} `);

export function resolveCardName(name: string, cards: { id: string; name: string }[]): string | null {
  const wanted = normalizeName(name);
  const named = cards.map((card) => ({ id: card.id, name: normalizeName(card.name) }));
  const exact = named.filter((card) => card.name === wanted);
  const contained = named.filter((card) => containsWords(card.name, wanted) || containsWords(wanted, card.name));
  const tiers = [exact, contained, named.filter((card) => hasWordsInOrder(card.name, wanted))];
  const matches = tiers.find((tier) => tier.length > 0) ?? [];
  return matches.length === 1 ? matches[0].id : null;
}

function hasWordsInOrder(outer: string, inner: string): boolean {
  const words = outer.split(" ");
  let at = 0;
  return inner.split(" ").every((word) => {
    const found = words.indexOf(word, at);
    at = found + 1;
    return found >= 0;
  });
}

const proposalSchema = z.object({
  slug: z.string().describe("Lowercase hyphenated id for the loyalty program, e.g. 'ba-executive-club', 'delta-skymiles', 'marriott-bonvoy'"),
  program_name: z.string().describe("The program's official English name"),
  iata: z.string().nullable().describe("Two-character IATA code of the airline that runs the program; null for hotels"),
  carrier_name: z.string().nullable().describe("The operating airline's English name; null for hotels"),
});

const PROPOSE_SYSTEM = `You identify airline and hotel loyalty programs from the names banks use on their transfer-partner pages. Give the program's own official name and a short lowercase hyphenated slug for it. For an airline program, give the operating airline's two-character IATA code and name. If you are not sure, still answer with your best guess; a human reviews every answer.`;

export class ClaudeNameProposer implements NameProposer {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  async propose(name: string, kind: "airline" | "hotel"): Promise<Proposal> {
    const answer = await askStructured(this.client, this.budget, {
      model: SMALL_MODEL,
      system: PROPOSE_SYSTEM,
      user: `Partner name on the page: ${name}\nKind: ${kind}`,
      schema: proposalSchema,
      maxTokens: 1000,
      where: `name proposal for "${name}"`,
    });
    return {
      name,
      kind,
      slug: answer.slug.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, ""),
      programName: answer.program_name,
      iata: kind === "airline" && answer.iata ? answer.iata.toUpperCase() : null,
      carrierName: kind === "airline" ? answer.carrier_name : null,
    };
  }
}

export class CachedNameProposer implements NameProposer {
  constructor(
    private readonly inner: NameProposer,
    private readonly store: JsonStore,
  ) {}

  async propose(name: string, kind: "airline" | "hotel"): Promise<Proposal> {
    const key = createHash("sha256").update(`${kind}\n${normalizeName(name)}`).digest("hex");
    const saved = this.store.get(key) as Proposal | null;
    if (saved) return { ...saved, name };
    const proposal = await this.inner.propose(name, kind);
    this.store.set(key, proposal);
    return proposal;
  }
}

export class ScriptedProposer implements NameProposer {
  readonly calls: string[] = [];
  constructor(private readonly answers: Proposal[]) {}
  async propose(name: string): Promise<Proposal> {
    this.calls.push(name);
    const next = this.answers.shift();
    if (!next) throw new Error("ScriptedProposer ran out of answers");
    return next;
  }
}
