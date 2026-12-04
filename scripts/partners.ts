import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { formatCost, recordRun } from "../pipelines/cost/cost.js";
import { Budget } from "../pipelines/extract/budget.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { DiskJsonStore } from "../pipelines/leads/finder.js";
import { CachedNameProposer, ClaudeNameProposer, loadAliases, loadOverrides } from "../pipelines/partners/aliases.js";
import { ClaudePartnerExtractor, readPartnerPage, type DroppedCardRatio, type PartnerRow } from "../pipelines/partners/extract.js";
import { buildWrites, diskStore, type SourceKind } from "../pipelines/partners/records.js";
import { partnersMarkdown } from "../pipelines/partners/report.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";
import { cardsIn, pageText, resolveRows, restoreTree, validateWrites, validationSummary } from "../pipelines/partners/steps.js";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const source = args.find((a) => !a.startsWith("--"));
const dryRun = args.includes("--dry-run");
if (!source) throw new Error("Usage: npm run partners -- <program-id> [--dry-run]");
const sources = JSON.parse(readFileSync(join(root, "pipelines/partners/sources.json"), "utf-8")) as Record<string, { name: string; pages: { url: string; render: boolean; kind?: SourceKind }[] }>;
const entry = sources[source];
if (!entry || entry.pages.length === 0) throw new Error(`No partner pages listed for ${source} in pipelines/partners/sources.json`);
for (const page of entry.pages) {
  if (page.kind !== undefined && page.kind !== "official-page" && page.kind !== "blog") throw new Error(`${page.url}: kind must be "official-page" or "blog", not "${page.kind}"`);
}
const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun) await ensureCleanBase(run);

const today = new Date().toISOString().slice(0, 10);
const budget = new Budget(5);
const client = new Anthropic();
const extractor = new ClaudePartnerExtractor(client, budget);
const proposer = new CachedNameProposer(new ClaudeNameProposer(client, budget), new DiskJsonStore(join(root, ".cache/partners/proposals")));
const aliasFile = join(root, "pipelines/partners/aliases.json");
const aliases = loadAliases(aliasFile);
const overrides = loadOverrides(join(root, "pipelines/partners/overrides.json"));
const fetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "partners-"))) });
const renderer = new PlaywrightRenderer();
const dataDir = join(root, "data");

try {
  const pending: { row: PartnerRow; url: string; sourceKind: SourceKind }[] = [];
  const dropped: { row: PartnerRow; reason: string }[] = [];
  const cardRatiosDropped: DroppedCardRatio[] = [];
  for (const page of entry.pages) {
    const text = await pageText(page, fetcher, renderer);
    const result = await readPartnerPage(extractor, text, { programName: entry.name, url: page.url });
    dropped.push(...result.dropped);
    cardRatiosDropped.push(...result.cardRatiosDropped);
    pending.push(...result.kept.map((row) => ({ row, url: page.url, sourceKind: page.kind ?? "official-page" })));
  }
  const { rows: resolved, conflicts: cardConflicts } = await resolveRows(pending, aliases, overrides, proposer, cardsIn(dataDir, source));
  const { writes, aliases: newAliases, report } = buildWrites({ source, rows: resolved, today, store: diskStore(dataDir) });
  report.conflicts.push(...cardConflicts);
  const body = partnersMarkdown(entry.name, entry.pages.map((p) => p.url), report, dropped, cardRatiosDropped);
  console.log(body);
  const hasNewAliases = Object.keys(newAliases).length > 0;
  if (writes.size === 0 && !hasNewAliases) {
    console.log("Nothing changed; no PR.");
  } else if (dryRun) {
    console.log(validationSummary(validateWrites(dataDir, writes)));
  } else {
    const issues = validateWrites(dataDir, writes);
    if (issues.length > 0) throw new Error(validationSummary(issues));
    const files: string[] = [];
    const created: string[] = [];
    for (const [id, timeline] of writes) {
      const path = join(dataDir, `${id}.json`);
      if (!existsSync(path)) created.push(`data/${id}.json`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, formatJson(timeline));
      files.push(`data/${id}.json`);
    }
    if (hasNewAliases) {
      const merged = { ...aliases, ...newAliases };
      writeFileSync(aliasFile, `${JSON.stringify(merged, Object.keys(merged).sort(), 2)}\n`);
      files.push("pipelines/partners/aliases.json");
    }
    const bodyFile = join(mkdtempSync(join(tmpdir(), "partners-body-")), "body.md");
    writeFileSync(bodyFile, body);
    try {
      console.log(`Opened ${await openPullRequest(run, { id: source, files, bodyFile, kind: "partners" })}`);
    } catch (error) {
      await restoreAfterFailure(files, created);
      throw error;
    }
  }
} finally {
  await renderer.close();
  const cost = { ...budget.report(), storeHits: 0 };
  if (recordRun(join(root, ".cache/costs.jsonl"), { ...cost, date: today, command: "partners", subject: source, via: "api" })) console.log(formatCost(cost));
}

async function restoreAfterFailure(files: string[], created: string[]): Promise<void> {
  try {
    await restoreTree(run, files.filter((f) => !created.includes(f)), created, root);
  } catch (cleanupError) {
    console.error(`Could not restore the working tree: ${cleanupError instanceof Error ? cleanupError.message : cleanupError}`);
  }
}
