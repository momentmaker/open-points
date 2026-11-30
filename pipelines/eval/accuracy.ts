export type Expected = Record<string, string | number | null>;

export interface Score {
  correct: number;
  wrong: number;
  missed: number;
  expectedValues: number;
  mistakes: string[];
}

export const THRESHOLD = { precision: 0.98, recall: 0.8 } as const;

function comparable(key: string, value: string | number): string | number {
  if (key !== "name" || typeof value !== "string") return value;
  return value
    .replace(/[®™℠]/g, "")
    .replace(/\b(sm|tm)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/( credit)? card$/, "");
}

export function scoreCase(expected: Expected, actual: Record<string, string | number>): Score {
  const score: Score = { correct: 0, wrong: 0, missed: 0, expectedValues: 0, mistakes: [] };
  for (const [key, want] of Object.entries(expected)) {
    const got = actual[key] ?? null;
    if (want === null) {
      if (got !== null) {
        score.wrong += 1;
        score.mistakes.push(`${key}: the page doesn't state it, extracted ${got}`);
      }
      continue;
    }
    score.expectedValues += 1;
    if (got === null) {
      score.missed += 1;
      score.mistakes.push(`${key}: missed, expected ${want}`);
    } else if (comparable(key, got) === comparable(key, want)) {
      score.correct += 1;
    } else {
      score.wrong += 1;
      score.mistakes.push(`${key}: expected ${want}, extracted ${got}`);
    }
  }
  for (const [key, got] of Object.entries(actual)) {
    if (key in expected) continue;
    score.wrong += 1;
    score.mistakes.push(`${key}: not expected, extracted ${got}`);
  }
  return score;
}

export function summarize(scores: Score[]): { precision: number; recall: number } {
  const correct = scores.reduce((n, s) => n + s.correct, 0);
  const wrong = scores.reduce((n, s) => n + s.wrong, 0);
  const expected = scores.reduce((n, s) => n + s.expectedValues, 0);
  return {
    precision: correct + wrong === 0 ? 1 : correct / (correct + wrong),
    recall: expected === 0 ? 1 : correct / expected,
  };
}

export function meetsThreshold(summary: { precision: number; recall: number }): boolean {
  return summary.precision >= THRESHOLD.precision && summary.recall >= THRESHOLD.recall;
}
