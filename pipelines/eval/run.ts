import { BudgetExceededError } from "../extract/budget.js";
import type { Score } from "./accuracy.js";

export interface CaseOutcome {
  id: string;
  score?: Score;
  dropped?: string[];
  error?: string;
}

export async function runCases<C extends { id: string }>(
  cases: C[],
  evaluate: (c: C) => Promise<{ score: Score; dropped: string[] }>,
): Promise<{ outcomes: CaseOutcome[]; stoppedByBudget: boolean }> {
  const outcomes: CaseOutcome[] = [];
  for (const c of cases) {
    try {
      outcomes.push({ id: c.id, ...(await evaluate(c)) });
    } catch (error) {
      if (error instanceof BudgetExceededError) return { outcomes, stoppedByBudget: true };
      outcomes.push({ id: c.id, error: (error as Error).message });
    }
  }
  return { outcomes, stoppedByBudget: false };
}
