import { readFileSync } from "node:fs";
import { join } from "node:path";
import { meetsThreshold, scoreCase, summarize, THRESHOLD, type Expected, type Score } from "../pipelines/eval/accuracy.js";
import { runCases } from "../pipelines/eval/run.js";
import { choiceFlag, numberFlag } from "../pipelines/cli/args.js";
import { appendCostLog, formatCost } from "../pipelines/cost/cost.js";
import { Budget } from "../pipelines/extract/budget.js";
import { makeExtractor, VIA } from "../pipelines/extract/choose.js";
import { flattenFacts, toCardFacts } from "../pipelines/extract/facts.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { DiskHostClock, PoliteFetcher } from "../pipelines/fetch/http.js";
import { htmlToText, looksBlank } from "../pipelines/text/text.js";
import { snapshotDate, snapshotUrl } from "../pipelines/wayback/wayback.js";

interface AccuracyCase {
  id: string;
  card: string;
  program: string;
  page: string;
  timestamp: string;
  expected: Expected;
}

const root = join(import.meta.dirname, "..");
const maxUsd = numberFlag(process.argv, "max-usd", 5);
const via = (() => {
  try {
    return choiceFlag(process.argv, "via", VIA, "api");
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
})();
if (!Number.isFinite(maxUsd) || maxUsd <= 0) {
  console.error("--max-usd must be a positive number of dollars");
  process.exit(1);
}

const { cases } = JSON.parse(readFileSync(join(root, "eval", "accuracy-set.json"), "utf-8")) as { cases: AccuracyCase[] };
if (cases.length === 0) {
  console.error("eval/accuracy-set.json has no cases yet.");
  process.exit(1);
}
const categories = Object.keys(
  (JSON.parse(readFileSync(join(root, "data", "global", "taxonomy", "categories.json"), "utf-8")) as { categories: object }).categories,
) as [string, ...string[]];

const fetcher = new PoliteFetcher({
  cache: new DiskCache(join(root, ".cache", "fetch")),
  hostClock: new DiskHostClock(join(root, ".cache", "hosts")),
});
const budget = new Budget(maxUsd);
const extractor = makeExtractor(via, budget, join(root, ".cache", "extract"));
const run = await runCases(cases, async (c) => {
  const response = await fetcher.get(snapshotUrl({ timestamp: c.timestamp, original: c.page }));
  const text = response.status === 200 ? htmlToText(response.body) : "";
  if (looksBlank(text)) throw new Error(`snapshot is blank or unavailable (status ${response.status}); replace this case`);
  const { extracted, dropped, rejected } = await extractor.extract(text, {
    cardName: c.card,
    pageUrl: c.page,
    snapshotDate: snapshotDate(c),
    categories,
  });
  return { score: scoreCase(c.expected, flattenFacts(toCardFacts(extracted, c.program))), dropped, rejected };
});

const scores: Score[] = [];
for (const outcome of run.outcomes) {
  if (!outcome.score) {
    console.log(`${outcome.id}: FAILED (${outcome.error})`);
    continue;
  }
  scores.push(outcome.score);
  const status = outcome.score.mistakes.length === 0 ? "ok" : `${outcome.score.mistakes.length} issue(s)`;
  const dropped = outcome.dropped?.length ? ` (dropped unquoted: ${outcome.dropped.join(", ")})` : "";
  console.log(`${outcome.id}: ${status}${dropped}`);
  for (const mistake of outcome.score.mistakes) console.log(`  - ${mistake}`);
  for (const r of outcome.rejected ?? []) console.log(`  rejected ${r.field}: ${JSON.stringify(r.quote)}`);
}
const failed = scores.length < cases.length;
if (run.stoppedByBudget) console.log(`\nStopped at the $${maxUsd} cap after ${run.outcomes.length} of ${cases.length} cases.`);

const summary = summarize(scores);
console.log(
  `\nprecision ${summary.precision.toFixed(3)} (need ${THRESHOLD.precision}), recall ${summary.recall.toFixed(3)} (need ${THRESHOLD.recall}), via ${via}`,
);
const cost = { ...extractor.report(), storeHits: extractor.storeHits };
console.log(formatCost(cost));
appendCostLog(join(root, ".cache", "costs.jsonl"), {
  ...cost,
  date: new Date().toISOString().slice(0, 10),
  command: "eval",
  subject: "accuracy-set",
  via,
});
if (failed || !meetsThreshold(summary)) process.exit(1);
