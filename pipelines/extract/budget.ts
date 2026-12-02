export const PRICES_USD_PER_MTOK: Readonly<Record<string, { input: number; output: number }>> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

const CACHE_WRITE_MULTIPLIER = 1.25;
const CACHE_READ_MULTIPLIER = 0.1;
const DEFAULT_PRICED_MODEL = "claude-opus-5-5";

export interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export interface CostReport {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  usd: number;
}

export class BudgetExceededError extends Error {}

export class Budget {
  private spentUsd = 0;
  private calls = 0;
  private inputTokens = 0;
  private outputTokens = 0;

  constructor(private readonly maxUsd: number) {}

  get spent(): number {
    return this.spentUsd;
  }

  charge(model: string, usage: UsageLike): number {
    const price = PRICES_USD_PER_MTOK[model] ?? PRICES_USD_PER_MTOK[DEFAULT_PRICED_MODEL];
    const inputTokens =
      usage.input_tokens +
      CACHE_WRITE_MULTIPLIER * (usage.cache_creation_input_tokens ?? 0) +
      CACHE_READ_MULTIPLIER * (usage.cache_read_input_tokens ?? 0);
    const cost = (inputTokens * price.input + usage.output_tokens * price.output) / 1_000_000;
    this.calls += 1;
    this.inputTokens += usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    this.outputTokens += usage.output_tokens;
    this.spentUsd += cost;
    return cost;
  }

  report(): CostReport {
    return { calls: this.calls, inputTokens: this.inputTokens, outputTokens: this.outputTokens, usd: this.spentUsd };
  }

  ensureRoom(): void {
    if (this.spentUsd >= this.maxUsd) {
      throw new BudgetExceededError(`Spending cap reached: $${this.spentUsd.toFixed(2)} of $${this.maxUsd.toFixed(2)}`);
    }
  }
}
