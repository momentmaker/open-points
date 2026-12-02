import { runPages } from "../pipelines/watch/check.js";
import { closeOnce, openWatch } from "./watch-common.js";

const cardIndex = process.argv.indexOf("--card");
const ctx = await openWatch({ runBudgetUsd: (c) => c.pages_run_usd, onlyCard: cardIndex >= 0 ? process.argv[cardIndex + 1] : undefined });
const close = closeOnce(ctx, `watch: pages ${ctx.today}`);
try {
  await runPages(ctx.targets, ctx.deps, ctx.config, () => ctx.budget.spent);
} finally {
  await close();
}
