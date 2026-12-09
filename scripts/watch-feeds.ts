import { join } from "node:path";
import { loadDataset } from "../src/dataset.js";
import { RobotsGate } from "../pipelines/leads/robots.js";
import { htmlToText } from "../pipelines/text/text.js";
import { ClaudeFeedClassifier, dynamicallyPriced, type FeedSource } from "../pipelines/watch/feeds.js";
import { ClaudePostLeadExtractor, runFeeds } from "../pipelines/watch/posts.js";
import { closeOnce, openWatch } from "./watch-common.js";

const ctx = await openWatch({ runBudgetUsd: (c) => c.feeds_run_usd });
const robots = new RobotsGate(ctx.fetcher);
const dynamic = dynamicallyPriced(loadDataset(join(ctx.root, "data")).dataset);
const tracked = [
  ...new Map([...ctx.targets, ...ctx.skipped.map((s) => s.target)].map((t) => [t.id, { id: t.id, name: t.name, dynamic: dynamic.has(t.id) }])).values(),
];
const programs = new Map(ctx.targets.filter((t) => t.program).map((t) => [t.id, t.program as string]));
const close = closeOnce(ctx, `watch: feeds ${ctx.today}`);
try {
  await runFeeds(
    ctx.readJson<FeedSource[]>("watch/feeds.json"),
    {
      page: ctx.deps,
      targets: ctx.targets,
      tracked,
      classifier: new ClaudeFeedClassifier(ctx.client, ctx.budget),
      leads: new ClaudePostLeadExtractor(ctx.client, ctx.budget),
      program: (id) => programs.get(id) ?? "",
      fetchFeed: async (url) => {
        const response = await ctx.fetcher.get(url);
        return response.status === 200 ? response.body : null;
      },
      readPost: async (url) => {
        if (!(await robots.allowed(url))) return null;
        const response = await ctx.fetcher.get(url);
        return response.status === 200 ? htmlToText(response.body) : null;
      },
    },
    ctx.config,
  );
} finally {
  await close();
}
