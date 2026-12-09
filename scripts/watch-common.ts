import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { loadDataset } from "../src/dataset.js";
import { rulesGoverning } from "../src/rules.js";
import { createSchemaValidator } from "../src/schema.js";
import type { Run } from "../pipelines/backfill/pr.js";
import { Budget } from "../pipelines/extract/budget.js";
import { ClaudeExtractor } from "../pipelines/extract/claude.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { RobotsGate } from "../pipelines/leads/robots.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";
import { DiskBlobStore, R2BlobStore, r2ConfigFromEnv } from "../pipelines/watch/blob.js";
import { dropUnwatched, type PageDeps } from "../pipelines/watch/check.js";
import { GhForge, MemoryForge, type Forge } from "../pipelines/watch/forge.js";
import { LivePageReader } from "../pipelines/watch/live.js";
import type { NormalizeRules } from "../pipelines/watch/normalize.js";
import { DiskStatusStore, GitStatusStore, monthlyRoom, recordSpend, type StatusData, type StatusStore, type WatchConfig } from "../pipelines/watch/status.js";
import { loadWatchTargets, type HostsConfig, type SkippedTarget, type WatchTarget } from "../pipelines/watch/targets.js";
import { ClaudeTriage } from "../pipelines/watch/triage.js";
import { savePage } from "../pipelines/watch/wayback-save.js";

export interface WatchContext {
  root: string;
  today: string;
  dryRun: boolean;
  config: WatchConfig;
  status: StatusData;
  statusStore: StatusStore;
  budget: Budget;
  client: Anthropic;
  forge: Forge;
  renderer: PlaywrightRenderer;
  fetcher: PoliteFetcher;
  deps: PageDeps;
  targets: WatchTarget[];
  skipped: SkippedTarget[];
  lines: string[];
  readJson<T>(path: string): T;
  log(line: string): void;
}

export async function openWatch(opts: { runBudgetUsd: (config: WatchConfig) => number; onlyCard?: string }): Promise<WatchContext> {
  const root = join(import.meta.dirname, "..");
  const dryRun = process.argv.includes("--dry-run");
  const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(root, path), "utf-8")) as T;
  const config = readJson<WatchConfig>("watch/config.json");
  const exec = promisify(execFile);
  const run: Run = async (command, args) => (await exec(command, args, { cwd: root, maxBuffer: 64 * 1024 * 1024 })).stdout;
  const today = new Date().toISOString().slice(0, 10);
  const lines: string[] = [];
  const log = (line: string) => {
    lines.push(line);
    console.log(line);
  };
  const statusStore: StatusStore = dryRun ? new DiskStatusStore(join(root, ".cache/watch/status")) : new GitStatusStore(run, join(tmpdir(), `open-points-status-${process.pid}`));
  const status = await statusStore.load();
  const budget = new Budget(Math.min(opts.runBudgetUsd(config), monthlyRoom(status, config.monthly_cap_usd, today)));
  const client = new Anthropic();
  const forge: Forge = dryRun ? new MemoryForge() : new GhForge(run);
  const renderer = new PlaywrightRenderer();
  const fetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "watch-fetch-"))) });
  const load = loadWatchTargets(root, readJson<HostsConfig>("watch/hosts.json"));
  const targets = load.targets.filter((t) => !opts.onlyCard || t.id === opts.onlyCard);
  if (targets.length === 0) throw new Error(opts.onlyCard ? `No watched pages for ${opts.onlyCard}` : "No watched pages");
  const { dataset } = loadDataset(join(root, "data"));
  const deps: PageDeps = {
    pages: new LivePageReader(fetcher, renderer, new RobotsGate(fetcher)),
    blobs: dryRun ? new DiskBlobStore(join(root, ".cache/watch/blobs")) : new R2BlobStore(r2ConfigFromEnv()),
    triage: new ClaudeTriage(client, budget),
    extractor: new ClaudeExtractor(client, budget),
    forge,
    status,
    rules: readJson<NormalizeRules>("watch/normalize.json"),
    validator: createSchemaValidator(),
    categories: Object.keys(readJson<{ categories: object }>("data/global/taxonomy/categories.json").categories) as [string, ...string[]],
    today,
    save: dryRun ? async () => null : (url) => savePage(url),
    readMain: (file) => readFileSync(join(root, file), "utf-8"),
    rulesFor: (id) => rulesGoverning(dataset, id),
    log,
  };
  await dropUnwatched(load, deps);
  return { root, today, dryRun, config, status, statusStore, budget, client, forge, renderer, fetcher, deps, targets, skipped: load.skipped, lines, readJson, log };
}

export async function closeWatch(ctx: WatchContext, message: string): Promise<void> {
  recordSpend(ctx.status, ctx.today, ctx.budget.spent);
  await ctx.statusStore.save(ctx.status, message);
  const cost = ctx.budget.report();
  ctx.log(`Model calls ${cost.calls}, $${cost.usd.toFixed(2)}; month so far $${(ctx.status.spend[ctx.today.slice(0, 7)] ?? 0).toFixed(2)} of $${ctx.config.monthly_cap_usd}`);
  if (ctx.dryRun && ctx.forge instanceof MemoryForge) {
    for (const issue of ctx.forge.issues) ctx.log(`[dry run] issue: ${issue.title}\n${[issue.body, ...issue.comments].join("\n---\n")}`);
    for (const [branch, pr] of ctx.forge.prs) ctx.log(`[dry run] PR ${branch}: ${pr.title}\n${pr.bodies.at(-1)}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`\n${ctx.lines.join("\n")}\n\`\`\`\n`);
  try {
    await ctx.renderer.close();
  } catch (error) {
    ctx.log(`closing the browser failed: ${(error as Error).message}`);
  }
}

export function closeOnce(ctx: WatchContext, message: string): () => Promise<void> {
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= closeWatch(ctx, message));
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      void close()
        .catch((error) => console.error(`closing after ${signal} failed: ${(error as Error).message}`))
        .finally(() => process.exit(1));
    });
  }
  return close;
}
