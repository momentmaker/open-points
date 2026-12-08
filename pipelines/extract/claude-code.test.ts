import { test } from "node:test";
import assert from "node:assert/strict";
import { BudgetExceededError } from "./budget.js";
import { ClaudeCodeExtractor, type RunCli } from "./claude-code.js";
import { ClaudeExtractor, SYSTEM_PROMPT, type ExtractionContext, type ParseClient } from "./claude.js";
import { sampleExtraction } from "./fixtures.js";
import { MemoryExtractionStore } from "./store.js";

const CTX: ExtractionContext = {
  cardName: "Chase Sapphire Reserve",
  pageUrl: "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve",
  snapshotDate: "2020-01-12",
  categories: ["dining", "travel", "other"],
};

const PAGE = "Chase Sapphire Reserve. Visa Infinite. $550 Annual Fee. no foreign transaction fees. 3X points on dining. Earn 50,000 bonus points after you spend $4,000";

function cliResult(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    api_error_status: null,
    result: "",
    structured_output: sampleExtraction(),
    total_cost_usd: 0.05,
    usage: { input_tokens: 2, cache_creation_input_tokens: 1200, cache_read_input_tokens: 8000, output_tokens: 900 },
    ...overrides,
  });
}

function stubCli(output: string) {
  const calls: { args: string[]; stdin: string }[] = [];
  const run: RunCli = async (args, stdin) => {
    calls.push({ args, stdin });
    return output;
  };
  return { run, calls };
}

const flagValue = (args: string[], flag: string): string | undefined => args[args.indexOf(flag) + 1];

test("the CLI runs headless with no tools, settings, MCP servers or skills", async () => {
  const { run, calls } = stubCli(cliResult());
  await new ClaudeCodeExtractor(run, new MemoryExtractionStore()).extract(PAGE, CTX);
  const { args, stdin } = calls[0];
  for (const flag of ["-p", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]) assert.ok(args.includes(flag), flag);
  assert.equal(flagValue(args, "--output-format"), "json");
  assert.equal(flagValue(args, "--tools"), "");
  assert.equal(flagValue(args, "--setting-sources"), "");
  assert.equal(flagValue(args, "--model"), "claude-opus-5-5");
  assert.equal(flagValue(args, "--effort"), "medium");
  assert.equal(flagValue(args, "--system-prompt"), SYSTEM_PROMPT);
  const schema = JSON.parse(flagValue(args, "--json-schema") ?? "{}");
  assert.equal(schema.type, "object");
  assert.equal("$schema" in schema, false);
  assert.match(stdin, /Archived on: 2020-01-12/);
});

test("session output is quote-verified like the API path", async () => {
  const { run } = stubCli(cliResult({ structured_output: { ...sampleExtraction(), fx_fee_bps: { value: 300, quote: "3% foreign fee" } } }));
  const { extracted, dropped } = await new ClaudeCodeExtractor(run, new MemoryExtractionStore()).extract(PAGE, CTX);
  assert.equal(extracted.fx_fee_bps.value, null);
  assert.deepEqual(dropped, ["fx_fee_bps"]);
});

test("usage is reported as tokens, no dollars, and what the API would have charged", async () => {
  const { run } = stubCli(cliResult());
  const extractor = new ClaudeCodeExtractor(run, new MemoryExtractionStore());
  await extractor.extract(PAGE, CTX);
  assert.deepEqual(extractor.report(), { calls: 1, inputTokens: 9202, outputTokens: 900, usd: 0, apiEquivalentUsd: 0.05 });
});

test("a usage limit stops the run like a spent budget", async () => {
  const { run } = stubCli(cliResult({ is_error: true, subtype: "error_during_execution", api_error_status: 429, result: "You've hit your usage limit" }));
  await assert.rejects(new ClaudeCodeExtractor(run, new MemoryExtractionStore()).extract(PAGE, CTX), BudgetExceededError);
});

test("other CLI errors are extraction failures, not a stop", async () => {
  const { run } = stubCli(cliResult({ is_error: true, subtype: "error_during_execution", api_error_status: 500, result: "Internal error" }));
  await assert.rejects(new ClaudeCodeExtractor(run, new MemoryExtractionStore()).extract(PAGE, CTX), (error: Error) => {
    assert.ok(!(error instanceof BudgetExceededError));
    assert.match(error.message, /Extraction failed .*Internal error/);
    return true;
  });
});

test("output that doesn't match the schema is reported", async () => {
  const { run } = stubCli(cliResult({ structured_output: { is_card_page: true } }));
  await assert.rejects(new ClaudeCodeExtractor(run, new MemoryExtractionStore()).extract(PAGE, CTX), /no parseable output/);
});

test("a CLI that prints no JSON is an extraction failure", async () => {
  const { run } = stubCli("Error: not logged in");
  await assert.rejects(new ClaudeCodeExtractor(run, new MemoryExtractionStore()).extract(PAGE, CTX), /no JSON/);
});

test("session extractions are reused, and kept apart from API extractions", async () => {
  const { run, calls } = stubCli(cliResult());
  const store = new MemoryExtractionStore();
  const extractor = new ClaudeCodeExtractor(run, store);
  await extractor.extract(PAGE, CTX);
  const second = await extractor.extract(PAGE, CTX);
  assert.equal(calls.length, 1);
  assert.equal(second.fromCache, true);
  assert.equal(extractor.storeHits, 1);
  assert.equal(new ClaudeExtractor({} as ParseClient, undefined as never, store).isStored(PAGE, CTX), false);
});
