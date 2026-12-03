import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { formatCost, recordRun } from "../pipelines/cost/cost.js";
import { Budget } from "../pipelines/extract/budget.js";
import { EXTRACTION_MODEL } from "../pipelines/extract/claude.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { ALLIANCE_SYSTEM_PROMPT, allianceSchema, buildAllianceWrites } from "../pipelines/partners/alliances.js";
import { diskStore } from "../pipelines/partners/records.js";
import { pageText, restoreTree, validateWrites } from "../pipelines/partners/steps.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";
import { compactForMatch } from "../pipelines/text/text.js";
import { askStructured } from "../pipelines/watch/model.js";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const [alliance, url] = args.filter((a) => !a.startsWith("--"));
const dryRun = args.includes("--dry-run");
if (!alliance || !url) throw new Error("Usage: npm run alliances -- <global/alliances/id> <member-page-url> [--render] [--dry-run]");
const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun) await ensureCleanBase(run);
const today = new Date().toISOString().slice(0, 10);
const budget = new Budget(2);
const fetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "alliances-"))) });
const renderer = new PlaywrightRenderer();
const dataDir = join(root, "data");

try {
  const text = await pageText({ url, render: args.includes("--render") }, fetcher, renderer);
  const answer = await askStructured(new Anthropic(), budget, { model: EXTRACTION_MODEL, system: ALLIANCE_SYSTEM_PROMPT, user: `Alliance: ${alliance}\nPage: ${url}\n\n<page_text>\n${text}\n</page_text>`, schema: allianceSchema, maxTokens: 8000, where: `members on ${url}` });
  if (!answer.is_member_page) throw new Error(`${url} doesn't look like ${alliance}'s member list`);
  const page = compactForMatch(text);
  const kept = answer.members.filter((m) => page.includes(compactForMatch(m.quote)));
  const dropped = answer.members.filter((m) => !kept.includes(m));
  const { writes, added, removed } = buildAllianceWrites({ alliance, members: kept, pageUrl: url, today, store: diskStore(dataDir) });
  const body = [
    `Members of \`${alliance}\`, read from ${url}.`,
    "",
    `Added: ${added.join(", ") || "none"}`,
    `No longer listed (kept; decide by hand): ${removed.join(", ") || "none"}`,
    `Dropped (quote not on the page): ${dropped.map((m) => m.airline).join(", ") || "none"}`,
    `New carrier records: ${[...writes.keys()].filter((id) => id.startsWith("global/carriers/")).join(", ") || "none"}`,
  ].join("\n");
  console.log(body);
  if (writes.size === 0) {
    console.log("Nothing changed; no PR.");
  } else if (!dryRun) {
    const issues = validateWrites(dataDir, writes);
    if (issues.length > 0) throw new Error(`The new records fail validation:\n${issues.map((i) => `${i.file}: ${i.message}`).join("\n")}`);
    const files: string[] = [];
    const created: string[] = [];
    for (const [id, timeline] of writes) {
      const path = join(dataDir, `${id}.json`);
      if (!existsSync(path)) created.push(`data/${id}.json`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, formatJson(timeline));
      files.push(`data/${id}.json`);
    }
    const bodyFile = join(mkdtempSync(join(tmpdir(), "alliances-body-")), "body.md");
    writeFileSync(bodyFile, body);
    try {
      console.log(`Opened ${await openPullRequest(run, { id: alliance, files, bodyFile, kind: "alliances" })}`);
    } catch (error) {
      await restoreAfterFailure(files, created);
      throw error;
    }
  }
} finally {
  await renderer.close();
  const cost = { ...budget.report(), storeHits: 0 };
  if (recordRun(join(root, ".cache/costs.jsonl"), { ...cost, date: today, command: "alliances", subject: alliance, via: "api" })) console.log(formatCost(cost));
}

async function restoreAfterFailure(files: string[], created: string[]): Promise<void> {
  try {
    await restoreTree(run, files.filter((f) => !created.includes(f)), created, root);
  } catch (cleanupError) {
    console.error(`Could not restore the working tree: ${cleanupError instanceof Error ? cleanupError.message : cleanupError}`);
  }
}
