import { z } from "zod";
import type { Budget, CostReport } from "../extract/budget.js";
import { runClaudeCli, SessionLimitError, type RunCli } from "../extract/claude-code.js";
import { EXTRACTION_MODEL, type ParseClient } from "../extract/claude.js";
import { askStructured } from "../watch/model.js";

export interface AskRequest<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  where: string;
  tools?: string;
}

export interface StructuredAsk {
  ask<T>(req: AskRequest<T>): Promise<T>;
  report(): CostReport & { apiEquivalentUsd: number };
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

const LIMIT_MESSAGE = /usage limit|rate limit|limit reached/i;

export class SessionAsk implements StructuredAsk {
  private calls = 0;
  private inputTokens = 0;
  private outputTokens = 0;
  private apiEquivalentUsd = 0;

  constructor(private readonly run: RunCli = runClaudeCli) {}

  report() {
    return { calls: this.calls, inputTokens: this.inputTokens, outputTokens: this.outputTokens, usd: 0, apiEquivalentUsd: this.apiEquivalentUsd };
  }

  async ask<T>(req: AskRequest<T>): Promise<T> {
    const { $schema: _draft, ...schema } = z.toJSONSchema(req.schema);
    const tools = req.tools ?? "";
    const args = [
      "-p",
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(schema),
      "--system-prompt",
      req.system,
      "--model",
      EXTRACTION_MODEL,
      "--effort",
      "medium",
      "--tools",
      tools,
      ...(tools ? ["--allowedTools", tools] : []),
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
    ];
    const raw = await this.run(args, req.user);
    let result: CliResult;
    try {
      result = JSON.parse(raw) as CliResult;
    } catch {
      throw new Error(`Claude Code returned no JSON for ${req.where}: ${raw.trim().slice(0, 200)}`);
    }
    const usage = result.usage ?? {};
    this.calls += 1;
    this.inputTokens += (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    this.outputTokens += usage.output_tokens ?? 0;
    this.apiEquivalentUsd += result.total_cost_usd ?? 0;
    if (result.is_error || result.subtype !== "success") {
      const message = result.result || result.subtype || "unknown error";
      if (result.api_error_status === 429 || LIMIT_MESSAGE.test(message)) throw new SessionLimitError(`Claude Code usage limit reached: ${message}`);
      throw new Error(`${req.where} failed: ${message}`);
    }
    const parsed = req.schema.safeParse(result.structured_output);
    if (!parsed.success) throw new Error(`No parseable output for ${req.where}: ${parsed.error.message}`);
    return parsed.data;
  }
}

export class ApiAsk implements StructuredAsk {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  report() {
    const spent = this.budget.report();
    return { ...spent, apiEquivalentUsd: spent.usd };
  }

  async ask<T>(req: AskRequest<T>): Promise<T> {
    if (req.tools) throw new Error(`${req.where} needs web tools, which only run through the session; use --via session`);
    return askStructured(this.client, this.budget, { model: EXTRACTION_MODEL, system: req.system, user: req.user, schema: req.schema, maxTokens: 32000, where: req.where });
  }
}
