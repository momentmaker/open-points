import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { SessionLimitError } from "../extract/claude-code.js";
import { ApiAsk, SessionAsk } from "./ask.js";

const schema = z.object({ answer: z.number() });
const ok = (output: unknown) => JSON.stringify({ subtype: "success", structured_output: output, total_cost_usd: 0.12, usage: { input_tokens: 10, output_tokens: 5 } });

test("SessionAsk sends the schema, the system prompt and the tools, and parses the output", async () => {
  let seen: string[] = [];
  let stdin = "";
  const ask = new SessionAsk(async (args, input) => {
    seen = args;
    stdin = input;
    return ok({ answer: 42 });
  });
  assert.deepEqual(await ask.ask({ system: "SYS", user: "hello", schema, where: "test", tools: "WebSearch,WebFetch" }), { answer: 42 });
  assert.equal(stdin, "hello");
  assert.equal(seen[seen.indexOf("--system-prompt") + 1], "SYS");
  assert.equal(seen[seen.indexOf("--tools") + 1], "WebSearch,WebFetch");
  assert.equal(seen[seen.indexOf("--allowedTools") + 1], "WebSearch,WebFetch");
  assert.ok(!JSON.parse(seen[seen.indexOf("--json-schema") + 1]).$schema);
  assert.equal(ask.report().calls, 1);
  assert.equal(ask.report().apiEquivalentUsd, 0.12);
});

test("SessionAsk without tools passes an empty tool list", async () => {
  let seen: string[] = [];
  await new SessionAsk(async (args) => ((seen = args), ok({ answer: 1 }))).ask({ system: "S", user: "u", schema, where: "t" });
  assert.equal(seen[seen.indexOf("--tools") + 1], "");
  assert.equal(seen.includes("--allowedTools"), false);
});

test("SessionAsk turns a usage limit into SessionLimitError and bad output into an error naming the call", async () => {
  const limited = new SessionAsk(async () => JSON.stringify({ is_error: true, subtype: "error", result: "usage limit reached" }));
  await assert.rejects(limited.ask({ system: "S", user: "u", schema, where: "aeroplan" }), SessionLimitError);
  const wrong = new SessionAsk(async () => ok({ answer: "x" }));
  await assert.rejects(wrong.ask({ system: "S", user: "u", schema, where: "aeroplan" }), /aeroplan/);
});

test("ApiAsk refuses requests that need web tools", async () => {
  const ask = new ApiAsk({} as never, {} as never);
  await assert.rejects(ask.ask({ system: "S", user: "u", schema, where: "sources", tools: "WebSearch" }), /--via session/);
});
