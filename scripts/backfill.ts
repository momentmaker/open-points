import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import { createSchemaValidator } from "../src/schema.js";
import { assembleTimeline, checkTimeline, finalEarnQuotes, liveChange, orderWindows, windowStart, type BackfillTarget, type DatedChange } from "../pipelines/backfill/assemble.js";
import { bisect, changeWindow, observedWindow } from "../pipelines/backfill/bisect.js";
import { classify, detectChanges } from "../pipelines/backfill/changes.js";
import { evidenceMarkdown } from "../pipelines/backfill/evidence.js";
import { liveUrlFor, PacedLiveRenderer, readLive } from "../pipelines/backfill/live.js";
import { SnapshotObserver, type Observation } from "../pipelines/backfill/observe.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { choiceFlag, numberFlag } from "../pipelines/cli/args.js";
import { averageCallUsd, estimateText, formatCost, readCostLog, recordRun, sessionEstimateText } from "../pipelines/cost/cost.js";
import { Budget, BudgetExceededError } from "../pipelines/extract/budget.js";
import { makeExtractor, VIA } from "../pipelines/extract/choose.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { curlFetch, hostRoutedFetch } from "../pipelines/fetch/curl.js";
import { DiskHostClock, PoliteFetcher, RateLimitedError } from "../pipelines/fetch/http.js";
import { RobotsGate } from "../pipelines/leads/robots.js";
import { RawPageSource, RenderedPageSource } from "../pipelines/backfill/pages.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";
import { PacedRenderer } from "../pipelines/render/render.js";
import { LivePageReader } from "../pipelines/watch/live.js";
import { looksBlank } from "../pipelines/text/text.js";
import { listSnapshotsForUrls, quarterlySample, snapshotDate } from "../pipelines/wayback/wayback.js";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const [id] = args;
if (!id || id.startsWith("--")) fail("Usage: npm run backfill -- <card-id> [--estimate | --dry-run] [--via session|api] [--max-usd N]");
const via = (() => {
  try {
    return choiceFlag(args, "via", VIA, "session");
  } catch (error) {
    return fail((error as Error).message);
  }
})();
const dryRun = args.includes("--dry-run");
const estimate = args.includes("--estimate");
const maxUsd = numberFlag(args, "max-usd", 10);
if (!Number.isFinite(maxUsd) || maxUsd <= 0) fail("--max-usd must be a positive number of dollars");

const targets = JSON.parse(readFileSync(join(root, "pipelines", "backfill", "targets.json"), "utf-8")) as Record<string, BackfillTarget>;
const target = targets[id];
if (!target) fail(`No backfill target for ${id} in pipelines/backfill/targets.json`);

const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun && !estimate) await ensureCleanBase(run);

const categories = Object.keys(
  (JSON.parse(readFileSync(join(root, "data", "global", "taxonomy", "categories.json"), "utf-8")) as { categories: object }).categories,
) as [string, ...string[]];
const cacheDir = join(root, ".cache");
const ARCHIVE_HOST = "web.archive.org";
const ARCHIVE_INTERVAL_MS = 15_000;
const fetcher = new PoliteFetcher({
  cache: new DiskCache(join(cacheDir, "fetch")),
  hostClock: new DiskHostClock(join(cacheDir, "hosts")),
  fetch: hostRoutedFetch({ [ARCHIVE_HOST]: curlFetch() }, (url, init) => fetch(url, init)),
  hostIntervalMs: { [ARCHIVE_HOST]: ARCHIVE_INTERVAL_MS },
});
const budget = new Budget(maxUsd);
const extractor = makeExtractor(via, budget, join(cacheDir, "extract"));
const chrome = target.render ? new PlaywrightRenderer() : null;
const renderer = chrome
  ? new PacedRenderer({ inner: chrome, cache: new DiskCache(join(cacheDir, "render")), hostClock: new DiskHostClock(join(cacheDir, "hosts")) })
  : null;
const pages = renderer ? new RenderedPageSource(renderer) : new RawPageSource(fetcher);
const liveFetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "backfill-live-"))), hostClock: new DiskHostClock(join(cacheDir, "hosts")) });
const notRendered = { renderUrl: async (): Promise<string> => { throw new Error("this target is not rendered"); } };
const liveRenderer = chrome ? new PacedLiveRenderer({ inner: chrome, hostClock: new DiskHostClock(join(cacheDir, "hosts")) }) : notRendered;
const live = new LivePageReader(liveFetcher, liveRenderer, new RobotsGate(liveFetcher));
const observer = new SnapshotObserver({
  pages,
  extractor,
  cardName: target.card,
  program: String(target.static.program),
  categories,
  log: (message) => console.log(`  ${message}`),
});
const today = new Date().toISOString().slice(0, 10);
const slug = id.replace(/\//g, "-");
const outDir = join(cacheDir, "backfill");
const costLog = join(cacheDir, "costs.jsonl");

const RATE_LIMITED_EXIT_CODE = 75;

class BackfillStop extends Error {}

function recordCost(): void {
  const cost = { ...extractor.report(), storeHits: extractor.storeHits };
  if (recordRun(costLog, { ...cost, date: today, command: "backfill", subject: id, via })) console.log(formatCost(cost));
}

try {
  const livePages = await readLive(live, id, target.urls, target.render === true);
  if (!livePages.ok) throw new BackfillStop(livePages.message);

  const all = await listSnapshotsForUrls(fetcher, target.urls, today.replace(/-/g, ""));
  const sample = quarterlySample(all);
  console.log(`${id}: ${all.length} snapshots across ${target.urls.length} URL(s); reading ${sample.length} quarterly samples`);

  if (estimate) {
    let stored = 0;
    let toRender = 0;
    for (const snapshot of sample) {
      if (renderer && !renderer.isCached(snapshot)) {
        toRender += 1;
        continue;
      }
      const page = await pages.read(snapshot);
      const text = page.ok ? page.text : "";
      const ctx = { cardName: target.card, pageUrl: snapshot.original, snapshotDate: snapshotDate(snapshot), categories };
      if (looksBlank(text) || extractor.isStored(text, ctx)) stored += 1;
    }
    if (renderer) {
      console.log(
        `${toRender} of ${sample.length} samples still need rendering: about ${toRender} minutes at one render a minute, plus up to 4 renders per change found.`,
      );
    }
    const liveUrl = target.urls[target.urls.length - 1];
    const liveCtx = { cardName: target.card, pageUrl: liveUrl, snapshotDate: today, categories };
    if (extractor.isStored(livePages.texts.get(liveUrl) ?? "", liveCtx)) stored += 1;
    const counts = { sampleReads: sample.length + 1, storedReads: stored, maxProbesPerChange: 4 };
    console.log(
      via === "session"
        ? sessionEstimateText(counts)
        : estimateText({ ...counts, perCallUsd: averageCallUsd(readCostLog(costLog)) }),
    );
    await chrome?.close();
    process.exit(0);
  }

  const observations: Observation[] = [];
  for (const snapshot of sample) {
    const observation = await observer.observe(snapshot);
    if (observation) observations.push(observation);
  }
  if (observations.length === 0) {
    throw new BackfillStop("No readable snapshots: every sampled page was blank, unreadable or not about this card.");
  }
  const archivedReadings = observations.length;
  const liveUrl = liveUrlFor(target.urls, observations);
  const liveReading = await observer.observeLive(liveUrl, livePages.texts.get(liveUrl) ?? "", today);
  if (liveReading) observations.push(liveReading);
  else console.log(`  ${id}: no live reading from ${liveUrl}; the newest values come from the archive`);

  const dated: DatedChange[] = [];
  for (const change of detectChanges(observations)) {
    if (observations[change.after].live) {
      dated.push(liveChange(change, observations[change.before], observations[change.after]));
      continue;
    }
    const narrowed = await bisect({
      all,
      lastOld: observations[change.before].snapshot,
      firstNew: observations[change.after].snapshot,
      probe: async (snapshot) => classify(await observer.observe(snapshot), change),
    });
    const after = await observer.observe(narrowed.firstNew);
    const before = await observer.observe(narrowed.lastOld);
    dated.push({
      ...change,
      window: before && after ? observedWindow(before, after) : changeWindow(narrowed),
      lastOld: narrowed.lastOld,
      firstNew: narrowed.firstNew,
      quote: after?.quotes.get(change.path) ?? null,
    });
  }
  const ordered = orderWindows(dated, observations[0]?.date);
  ordered.sort((a, b) => windowStart(a.window).localeCompare(windowStart(b.window)) || a.path.localeCompare(b.path));

  const timeline = assembleTimeline(id, target, observations, ordered, today);
  mkdirSync(outDir, { recursive: true });
  const issues = checkTimeline(createSchemaValidator(), timeline);
  if (issues.length > 0) {
    writeFileSync(join(outDir, `${slug}.json`), formatJson(timeline));
    throw new BackfillStop(`The assembled timeline fails the dataset checks (saved to .cache/backfill/${slug}.json):\n  - ${issues.join("\n  - ")}`);
  }

  const file = join("data", `${id}.json`);
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), formatJson(timeline));
  const bodyFile = join(outDir, `${slug}.md`);
  writeFileSync(bodyFile, evidenceMarkdown(timeline, ordered, { snapshots: archivedReadings, spentUsd: budget.spent, livePage: liveReading ? liveUrl : null }, finalEarnQuotes(observations, ordered)));
  console.log(`Wrote ${file} with ${timeline.events.length} event(s). Evidence: .cache/backfill/${slug}.md. Spent $${budget.spent.toFixed(2)}.`);
  if (!dryRun) console.log(`Opened ${await openPullRequest(run, { id, file, bodyFile })}`);
} catch (error) {
  if (error instanceof BudgetExceededError) {
    console.error(`${error.message}. Nothing was written. Extractions so far are stored, so a rerun with a higher --max-usd resumes where this one stopped.`);
    process.exitCode = 1;
  } else if (error instanceof RateLimitedError) {
    console.error(`${error.message}. Nothing was written. Fetched pages are cached, so a rerun resumes where this one stopped.`);
    process.exitCode = RATE_LIMITED_EXIT_CODE;
  } else if (error instanceof BackfillStop) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
} finally {
  recordCost();
  await chrome?.close();
}
