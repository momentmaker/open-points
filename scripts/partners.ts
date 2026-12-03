import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import { validate } from "../src/validate.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { formatCost, recordRun } from "../pipelines/cost/cost.js";
import { Budget } from "../pipelines/extract/budget.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { ClaudeNameProposer, loadAliases, resolveName } from "../pipelines/partners/aliases.js";
import { ClaudePartnerExtractor, readPartnerPage, type PartnerRow } from "../pipelines/partners/extract.js";
import { buildWrites, diskStore, type ResolvedRow } from "../pipelines/partners/records.js";
import { partnersMarkdown } from "../pipelines/partners/report.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";
import { htmlToText } from "../pipelines/text/text.js";
import { stripChrome } from "../pipelines/watch/normalize.js";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const source = args.find((a) => !a.startsWith("--"));
const dryRun = args.includes("--dry-run");
if (!source) throw new Error("Usage: npm run partners -- <program-id> [--dry-run]");
const sources = JSON.parse(readFileSync(join(root, "pipelines/partners/sources.json"), "utf-8")) as Record<string, { name: string; pages: { url: string; render: boolean }[] }>;
const entry = sources[source];
if (!entry || entry.pages.length === 0) throw new Error(`No partner pages listed for ${source} in pipelines/partners/sources.json`);
const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun) await ensureCleanBase(run);

const today = new Date().toISOString().slice(0, 10);
const budget = new Budget(5);
const client = new Anthropic();
const extractor = new ClaudePartnerExtractor(client, budget);
const proposer = new ClaudeNameProposer(client, budget);
const aliasFile = join(root, "pipelines/partners/aliases.json");
const aliases = loadAliases(aliasFile);
const fetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "partners-"))) });
const renderer = new PlaywrightRenderer();
const dataDir = join(root, "data");

try {
  const resolved: ResolvedRow[] = [];
  const dropped: { row: PartnerRow; reason: string }[] = [];
  for (const page of entry.pages) {
    const html = page.render ? await renderer.renderUrl(page.url) : (await fetcher.get(page.url)).body;
    const result = await readPartnerPage(extractor, htmlToText(stripChrome(html)), { programName: entry.name, url: page.url });
    dropped.push(...result.dropped);
    for (const row of result.kept) {
      const known = resolveName(row.partner, aliases);
      if (known) {
        resolved.push({ row, to: known, proposal: null, url: page.url });
        continue;
      }
      const proposal = await proposer.propose(row.partner, row.kind);
      resolved.push({ row, to: `global/programs/${proposal.slug}`, proposal, url: page.url });
    }
  }
  const { writes, aliases: newAliases, report } = buildWrites({ source, rows: resolved, today, store: diskStore(dataDir) });
  const body = partnersMarkdown(entry.name, report, dropped);
  console.log(body);
  if (writes.size === 0) {
    console.log("Nothing changed; no PR.");
  } else if (!dryRun) {
    const files: string[] = [];
    for (const [id, timeline] of writes) {
      const path = join(dataDir, `${id}.json`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, formatJson(timeline));
      files.push(`data/${id}.json`);
    }
    if (Object.keys(newAliases).length > 0) {
      const merged = { ...aliases, ...newAliases };
      writeFileSync(aliasFile, `${JSON.stringify(merged, Object.keys(merged).sort(), 2)}\n`);
      files.push("pipelines/partners/aliases.json");
    }
    const issues = validate(dataDir);
    if (issues.length > 0) throw new Error(`The new records fail validation:\n${issues.map((i) => `${i.file}: ${i.message}`).join("\n")}`);
    const bodyFile = join(mkdtempSync(join(tmpdir(), "partners-body-")), "body.md");
    writeFileSync(bodyFile, body);
    console.log(`Opened ${await openPullRequest(run, { id: source, files, bodyFile, kind: "partners" })}`);
  }
} finally {
  await renderer.close();
  const cost = { ...budget.report(), storeHits: 0 };
  if (recordRun(join(root, ".cache/costs.jsonl"), { ...cost, date: today, command: "partners", subject: source, via: "api" })) console.log(formatCost(cost));
}
