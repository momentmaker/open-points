import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { CostReport } from "../extract/budget.js";
import { runClaudeCli, SessionLimitError, type RunCli } from "../extract/claude-code.js";
import { EXTRACTION_MODEL } from "../extract/claude.js";
import { leadsSchema, type Lead } from "./types.js";

export const LEAD_SYSTEM_PROMPT = `You find dated, sourced facts about changes to one US credit card's terms.

Use web search and web fetch. For each question, find pages that state the change and the date it took effect: the issuer's press releases and newsroom, the issuer's own pages, and established points-and-miles sites (for example Doctor of Credit, One Mile at a Time, Frequent Miler, The Points Guy, View from the Wing).

Return one lead per change per audience:
- "new" for new applicants, "existing" for current cardholders, "all" only when the source says both changed on the same date.
- date is when the change took effect, not when it was announced. Use YYYY-MM if the source gives only the month. For existing cardholders whose change starts at renewal, use the first date renewals were affected.
- from and to hold only the fields that apply: annual fee in amount_minor ($895 is 89500); welcome offer as points, spend_minor and months; earn rate as points per $1; foreign transaction fee as bps.
- source_url must be a page you fetched that states both the new value and the date. Do not cite a page you did not read.
- quote only for press releases and issuer pages: the exact sentence that states the change. null for blogs and forums.

Only report what a page you read supports. If you can't find a dated source for a question, return no lead for it.`;

const CLI_TOOLS = "WebSearch,WebFetch";
const LIMIT_MESSAGE = /usage limit|rate limit|limit reached/i;

export interface JsonStore {
  get(key: string): unknown | null;
  set(key: string, value: unknown): void;
}

export class MemoryJsonStore implements JsonStore {
  private readonly entries = new Map<string, unknown>();
  get(key: string): unknown | null {
    return this.entries.has(key) ? structuredClone(this.entries.get(key)) : null;
  }
  set(key: string, value: unknown): void {
    this.entries.set(key, structuredClone(value));
  }
}

export class DiskJsonStore implements JsonStore {
  constructor(private readonly dir: string) {}
  private pathFor(key: string): string {
    return join(this.dir, `${key}.json`);
  }
  get(key: string): unknown | null {
    const path = this.pathFor(key);
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : null;
  }
  set(key: string, value: unknown): void {
    mkdirSync(this.dir, { recursive: true });
    const path = this.pathFor(key);
    writeFileSync(`${path}.tmp`, JSON.stringify(value));
    renameSync(`${path}.tmp`, path);
  }
}

interface CliResult {
  is_error?: boolean;
  subtype?: string;
  api_error_status?: number | null;
  result?: string;
  structured_output?: unknown;
  total_cost_usd?: number;
  usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
}

export class LeadFinder {
  storeHits = 0;
  private calls = 0;
  private inputTokens = 0;
  private outputTokens = 0;
  private apiEquivalentUsd = 0;

  constructor(
    private readonly run: RunCli = runClaudeCli,
    private readonly store: JsonStore = new MemoryJsonStore(),
  ) {}

  report(): CostReport & { apiEquivalentUsd: number } {
    return { calls: this.calls, inputTokens: this.inputTokens, outputTokens: this.outputTokens, usd: 0, apiEquivalentUsd: this.apiEquivalentUsd };
  }

  async find(cardName: string, questions: string[], today: string): Promise<Lead[]> {
    const message = [`Card: ${cardName}`, `Today: ${today}`, "", "Questions:", ...questions.map((q, i) => `${i + 1}. ${q}`)].join("\n");
    const key = createHash("sha256").update(JSON.stringify([EXTRACTION_MODEL, LEAD_SYSTEM_PROMPT, cardName, questions])).digest("hex");
    const stored = this.store.get(key);
    if (stored) {
      this.storeHits += 1;
      return leadsSchema.parse(stored).leads;
    }
    const { $schema: _draft, ...schema } = z.toJSONSchema(leadsSchema);
    const args = [
      "-p",
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(schema),
      "--system-prompt",
      LEAD_SYSTEM_PROMPT,
      "--model",
      EXTRACTION_MODEL,
      "--effort",
      "medium",
      "--tools",
      CLI_TOOLS,
      "--allowedTools",
      CLI_TOOLS,
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
    ];
    const raw = await this.run(args, message);
    let result: CliResult;
    try {
      result = JSON.parse(raw) as CliResult;
    } catch {
      throw new Error(`Claude Code returned no JSON for ${cardName}: ${raw.trim().slice(0, 200)}`);
    }
    const usage = result.usage ?? {};
    this.calls += 1;
    this.inputTokens += (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    this.outputTokens += usage.output_tokens ?? 0;
    this.apiEquivalentUsd += result.total_cost_usd ?? 0;
    if (result.is_error || result.subtype !== "success") {
      const text = result.result || result.subtype || "unknown error";
      if (result.api_error_status === 429 || LIMIT_MESSAGE.test(text)) throw new SessionLimitError(`Claude Code usage limit reached: ${text}`);
      throw new Error(`Lead search failed for ${cardName}: ${text}`);
    }
    const parsed = leadsSchema.safeParse(result.structured_output);
    if (!parsed.success) throw new Error(`Lead search returned no parseable leads for ${cardName}: ${parsed.error.message}`);
    this.store.set(key, parsed.data);
    return parsed.data.leads;
  }
}
