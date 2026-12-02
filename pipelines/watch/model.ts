import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import type { Budget } from "../extract/budget.js";
import type { ParseClient } from "../extract/claude.js";

export const SMALL_MODEL = "claude-haiku-5-5";

export async function askStructured<T>(
  client: ParseClient,
  budget: Budget,
  req: { model: string; system: string; user: string; schema: z.ZodType<T>; maxTokens: number; where: string },
): Promise<T> {
  budget.ensureRoom();
  const format = betaZodOutputFormat(req.schema as never);
  const response = await client.beta.messages.create({
    model: req.model,
    max_tokens: req.maxTokens,
    output_config: { format },
    system: req.system,
    messages: [{ role: "user", content: req.user }],
  });
  budget.charge(response.model, response.usage);
  if (response.stop_reason === "refusal") throw new Error(`Model refused for ${req.where}`);
  if (response.stop_reason === "max_tokens") throw new Error(`Model hit max_tokens for ${req.where}`);
  const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  try {
    return format.parse(text) as T;
  } catch (error) {
    throw new Error(`Model returned no parseable output for ${req.where}: ${(error as Error).message}`);
  }
}
