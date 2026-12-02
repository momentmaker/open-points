import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { Budget, BudgetExceededError } from "../extract/budget.js";
import type { ParseClient } from "../extract/claude.js";
import { askStructured, SMALL_MODEL } from "./model.js";

function client(text: string, stop = "end_turn") {
  const requests: Record<string, unknown>[] = [];
  const fake = {
    beta: {
      messages: {
        create: async (body: Record<string, unknown>) => {
          requests.push(body);
          return { model: body.model, stop_reason: stop, usage: { input_tokens: 1000, output_tokens: 100 }, content: [{ type: "text", text }] };
        },
      },
    },
  } as unknown as ParseClient;
  return { fake, requests };
}

const REQ = { model: SMALL_MODEL, system: "s", user: "u", schema: z.object({ ok: z.boolean() }), maxTokens: 500, where: "test" };

test("the parsed answer is returned and the call is charged", async () => {
  const { fake } = client('{"ok":true}');
  const budget = new Budget(1);
  assert.deepEqual(await askStructured(fake, budget, REQ), { ok: true });
  assert.equal(budget.report().calls, 1);
});

test("Haiku requests carry no fallbacks", async () => {
  const { fake, requests } = client('{"ok":true}');
  await askStructured(fake, new Budget(1), REQ);
  assert.equal("fallbacks" in requests[0], false);
  assert.equal("betas" in requests[0], false);
});

test("a spent budget stops the call before it is made", async () => {
  const { fake, requests } = client('{"ok":true}');
  await assert.rejects(askStructured(fake, new Budget(0), REQ), BudgetExceededError);
  assert.equal(requests.length, 0);
});

test("a refusal fails with where it happened", async () => {
  const { fake } = client("", "refusal");
  await assert.rejects(askStructured(fake, new Budget(1), REQ), /refused for test/);
});
