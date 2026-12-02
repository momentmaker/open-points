import { z } from "zod";
import type { Budget } from "../extract/budget.js";
import type { ParseClient } from "../extract/claude.js";
import { askStructured, SMALL_MODEL } from "./model.js";
import type { LineDiff } from "./normalize.js";

export const triageSchema = z.object({
  verdict: z.enum(["cosmetic", "substantive"]),
  reason: z.string().describe("One sentence: what changed"),
});

export type TriageResult = z.infer<typeof triageSchema>;

export interface TriageInput {
  name: string;
  url: string;
  diff: LineDiff;
  state: unknown;
}

export interface Triage {
  judge(input: TriageInput): Promise<TriageResult>;
}

const MAX_LINES = 200;

export const TRIAGE_SYSTEM_PROMPT = `You compare two versions of a credit card or rewards program web page and decide whether the change matters to the card's terms.

Answer "substantive" when any removed or added line states, or could state, the annual fee, the welcome offer (bonus, spend or months), an earn rate, the foreign transaction fee, the card's name or network, or a transfer partner or ratio.
Answer "cosmetic" when the change is only about other things: legal boilerplate, layout, navigation, promotions for other products, images, dates, or reworded text with the same values.
When you are not sure, answer "substantive".`;

function diffLines(kind: "removed" | "added", lines: string[], sign: string): string[] {
  const shown = lines.slice(0, MAX_LINES).map((l) => `${sign} ${l}`);
  const rest = lines.length - shown.length;
  return rest > 0 ? [...shown, `(${rest} more ${kind} lines)`] : shown;
}

export function triageMessage(input: TriageInput): string {
  return [
    `Card: ${input.name}`,
    `Page: ${input.url}`,
    `Current terms in our data: ${JSON.stringify(input.state)}`,
    "",
    "Changes (- removed, + added):",
    ...diffLines("removed", input.diff.removed, "-"),
    ...diffLines("added", input.diff.added, "+"),
  ].join("\n");
}

export class ClaudeTriage implements Triage {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  judge(input: TriageInput): Promise<TriageResult> {
    return askStructured(this.client, this.budget, {
      model: SMALL_MODEL,
      system: TRIAGE_SYSTEM_PROMPT,
      user: triageMessage(input),
      schema: triageSchema,
      maxTokens: 2000,
      where: `triage of ${input.url}`,
    });
  }
}

export class ScriptedTriage implements Triage {
  readonly calls: TriageInput[] = [];
  constructor(private readonly results: TriageResult[]) {}
  async judge(input: TriageInput): Promise<TriageResult> {
    this.calls.push(input);
    const next = this.results.shift();
    if (!next) throw new Error("ScriptedTriage ran out of answers");
    return next;
  }
}
