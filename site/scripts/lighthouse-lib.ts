export const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Budget {
  page: string;
  minimum: Record<Category, number>;
}

const PAGES = ["/", "/cards/chase/sapphire-reserve/", "/tools/award-price/?from=JFK&to=HND&cabin=business&carrier=JL"];

function budgetsWith(performance: number): readonly Budget[] {
  return PAGES.map((page) => ({ page, minimum: { performance, accessibility: 95, "best-practices": 95, seo: 95 } }));
}

export const CI_BUDGETS: readonly Budget[] = budgetsWith(90);
export const STRICT_BUDGETS: readonly Budget[] = budgetsWith(95);

export function median(scores: number[]): number {
  if (scores.length === 0) throw new Error("median of no scores");
  const sorted = [...scores].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function budgetProblems(results: Record<string, Record<string, number[]>>, budgets: readonly Budget[]): string[] {
  const problems: string[] = [];
  for (const { page, minimum } of budgets) {
    const pageResults = results[page];
    if (!pageResults) {
      problems.push(`${page}: no results`);
      continue;
    }
    for (const category of CATEGORIES) {
      const scores = pageResults[category];
      if (!scores || scores.length === 0) {
        problems.push(`${page} ${category}: no results`);
        continue;
      }
      const score = median(scores);
      if (score < minimum[category]) problems.push(`${page} ${category}: median ${score} is below ${minimum[category]}`);
    }
  }
  return problems;
}

export function loadProblem(page: string, finalUrl: string, status: number | undefined): string | null {
  const { pathname, search } = new URL(finalUrl);
  if (pathname + search !== page) return `${page}: loaded ${finalUrl} instead`;
  if (status !== 200) return `${page}: status ${status ?? "unknown"}, not 200`;
  return null;
}
