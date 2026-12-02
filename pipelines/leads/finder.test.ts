import { test } from "node:test";
import assert from "node:assert/strict";
import { BudgetExceededError } from "../extract/budget.js";
import type { RunCli } from "../extract/claude-code.js";
import { LEAD_SYSTEM_PROMPT, LeadFinder, MemoryJsonStore } from "./finder.js";

const LEAD = {
  path: "/annual_fee",
  audience: "new",
  date: "2025-09-18",
  from: { amount_minor: 69500, points: null, spend_minor: null, months: null, bps: null },
  to: { amount_minor: 89500, points: null, spend_minor: null, months: null, bps: null },
  source_url: "https://blog.test/platinum-895",
  source_kind: "blog",
  quote: null,
};

function stubCli(result: Record<string, unknown>) {
  const calls: { args: string[]; stdin: string }[] = [];
  const run: RunCli = async (args, stdin) => {
    calls.push({ args, stdin });
    return JSON.stringify({ subtype: "success", is_error: false, total_cost_usd: 0.2, usage: { input_tokens: 10, output_tokens: 20 }, ...result });
  };
  return { run, calls };
}

const value = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

test("the session may only search and fetch the web", async () => {
  const { run, calls } = stubCli({ structured_output: { leads: [LEAD] } });
  await new LeadFinder(run, new MemoryJsonStore()).find("The Platinum Card", ["When did …?"], "2026-12-01");
  const { args, stdin } = calls[0];
  assert.equal(value(args, "--tools"), "WebSearch,WebFetch");
  assert.equal(value(args, "--allowedTools"), "WebSearch,WebFetch");
  assert.equal(value(args, "--setting-sources"), "");
  assert.equal(value(args, "--system-prompt"), LEAD_SYSTEM_PROMPT);
  assert.ok(args.includes("--strict-mcp-config") && args.includes("--no-session-persistence"));
  assert.match(stdin, /Card: The Platinum Card/);
  assert.match(stdin, /1\. When did …\?/);
});

test("leads come back schema-checked and are stored for the next run", async () => {
  const { run, calls } = stubCli({ structured_output: { leads: [LEAD] } });
  const finder = new LeadFinder(run, new MemoryJsonStore());
  assert.equal((await finder.find("The Platinum Card", ["q"], "2026-12-01"))[0].date, "2025-09-18");
  await finder.find("The Platinum Card", ["q"], "2026-12-01");
  assert.equal(calls.length, 1);
  assert.equal(finder.storeHits, 1);
  assert.equal(finder.report().calls, 1);
});

test("a usage limit stops the run", async () => {
  const { run } = stubCli({ is_error: true, subtype: "error_during_execution", api_error_status: 429, result: "usage limit reached" });
  await assert.rejects(new LeadFinder(run, new MemoryJsonStore()).find("Card", ["q"], "2026-12-01"), BudgetExceededError);
});

test("output that doesn't match the lead schema is an error", async () => {
  const { run } = stubCli({ structured_output: { leads: [{ path: "/annual_fee" }] } });
  await assert.rejects(new LeadFinder(run, new MemoryJsonStore()).find("Card", ["q"], "2026-12-01"), /no parseable leads/);
});

test("stored leads are reused on a later day", async () => {
  const { run, calls } = stubCli({ structured_output: { leads: [LEAD] } });
  const finder = new LeadFinder(run, new MemoryJsonStore());
  await finder.find("The Platinum Card", ["q"], "2026-12-01");
  await finder.find("The Platinum Card", ["q"], "2026-12-02");
  assert.equal(calls.length, 1);
});
