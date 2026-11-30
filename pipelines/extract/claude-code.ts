import { spawn } from "node:child_process";
import { z } from "zod";
import { BudgetExceededError, type CostReport } from "./budget.js";
import {
  EXTRACTION_MODEL,
  SYSTEM_PROMPT,
  userMessage,
  type CardExtractor,
  type ExtractionContext,
  type ExtractionResult,
} from "./claude.js";
import { extractedCardSchema } from "./schema.js";
import { extractionKey, MemoryExtractionStore, type ExtractionStore } from "./store.js";
import { verifyQuotes } from "./verify.js";

export type RunCli = (args: string[], stdin: string) => Promise<string>;

export class SessionLimitError extends BudgetExceededError {}

const SESSION_STORE_MODEL = `claude-code/${EXTRACTION_MODEL}`;
const CLI_TIMEOUT_MS = 10 * 60 * 1000;
const LIMIT_MESSAGE = /usage limit|rate limit|limit reached/i;

interface CliResult {
  is_error?: boolean;
  subtype?: string;
  api_error_status?: number | null;
  result?: string;
  structured_output?: unknown;
  total_cost_usd?: number;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  };
}

export const runClaudeCli: RunCli = (args, stdin) =>
  new Promise((resolve, reject) => {
    const child = spawn("claude", args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), CLI_TIMEOUT_MS);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (stdout.trim() !== "") resolve(stdout);
      else reject(new Error(`claude exited with code ${code}: ${stderr.trim().slice(0, 300)}`));
    });
    child.stdin.end(stdin);
  });

export class ClaudeCodeExtractor implements CardExtractor {
  storeHits = 0;
  private calls = 0;
  private inputTokens = 0;
  private outputTokens = 0;
  private apiEquivalentUsd = 0;

  constructor(
    private readonly run: RunCli = runClaudeCli,
    private readonly store: ExtractionStore = new MemoryExtractionStore(),
  ) {}

  report(): CostReport & { apiEquivalentUsd: number } {
    return {
      calls: this.calls,
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      usd: 0,
      apiEquivalentUsd: this.apiEquivalentUsd,
    };
  }

  isStored(pageText: string, ctx: ExtractionContext): boolean {
    return this.store.get(this.keyFor(pageText, ctx)) !== null;
  }

  private keyFor(pageText: string, ctx: ExtractionContext): string {
    return extractionKey({
      model: SESSION_STORE_MODEL,
      prompt: SYSTEM_PROMPT,
      cardName: ctx.cardName,
      categories: ctx.categories,
      pageText,
    });
  }

  private count(result: CliResult): void {
    const usage = result.usage ?? {};
    this.calls += 1;
    this.inputTokens +=
      (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    this.outputTokens += usage.output_tokens ?? 0;
    this.apiEquivalentUsd += result.total_cost_usd ?? 0;
  }

  async extract(pageText: string, ctx: ExtractionContext): Promise<ExtractionResult> {
    const key = this.keyFor(pageText, ctx);
    const stored = this.store.get(key);
    if (stored) {
      this.storeHits += 1;
      return { ...verifyQuotes(stored, pageText), fromCache: true };
    }
    const schema = extractedCardSchema(ctx.categories);
    const { $schema: _draft, ...jsonSchema } = z.toJSONSchema(schema);
    const args = [
      "-p",
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(jsonSchema),
      "--system-prompt",
      SYSTEM_PROMPT,
      "--model",
      EXTRACTION_MODEL,
      "--effort",
      "medium",
      "--tools",
      "",
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
    ];
    const where = `${ctx.pageUrl} (${ctx.snapshotDate})`;
    const raw = await this.run(args, userMessage(pageText, ctx));
    let result: CliResult;
    try {
      result = JSON.parse(raw) as CliResult;
    } catch {
      throw new Error(`Claude Code returned no JSON for ${where}: ${raw.trim().slice(0, 200)}`);
    }
    this.count(result);
    if (result.is_error || result.subtype !== "success") {
      const message = result.result || result.subtype || "unknown error";
      if (result.api_error_status === 429 || LIMIT_MESSAGE.test(message)) {
        throw new SessionLimitError(`Claude Code usage limit reached: ${message}`);
      }
      throw new Error(`Extraction failed for ${where}: ${message}`);
    }
    const parsed = schema.safeParse(result.structured_output);
    if (!parsed.success) throw new Error(`Extraction returned no parseable output for ${where}: ${parsed.error.message}`);
    this.store.set(key, parsed.data);
    return { ...verifyQuotes(parsed.data, pageText), fromCache: false };
  }
}
