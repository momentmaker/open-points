import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import type { Timeline } from "../src/replay.js";
import { createSchemaValidator } from "../src/schema.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { formatCost, recordRun } from "../pipelines/cost/cost.js";
import { BudgetExceededError } from "../pipelines/extract/budget.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { DiskHostClock, PoliteFetcher } from "../pipelines/fetch/http.js";
import { applyLeads } from "../pipelines/leads/apply.js";
import { checkLead } from "../pipelines/leads/check.js";
import { DiskJsonStore, LeadFinder } from "../pipelines/leads/finder.js";
import { questionsFor } from "../pipelines/leads/questions.js";
import { leadsMarkdown } from "../pipelines/leads/report.js";
import { RobotsGate } from "../pipelines/leads/robots.js";
import type { Lead } from "../pipelines/leads/types.js";
import { htmlToText, looksBlank } from "../pipelines/text/text.js";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const [id] = args;
if (!id || id.startsWith("--")) {
  console.error("Usage: npm run leads -- <card-id> [--dry-run]");
  process.exit(1);
}
const dryRun = args.includes("--dry-run");
const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun) await ensureCleanBase(run);

const file = join("data", `${id}.json`);
const timeline = JSON.parse(readFileSync(join(root, file), "utf-8")) as Timeline;
const state = timeline.initial.state as { name: { en: string }; program: string };
const today = new Date().toISOString().slice(0, 10);
const cacheDir = join(root, ".cache");
const fetcher = new PoliteFetcher({ cache: new DiskCache(join(cacheDir, "fetch")), hostClock: new DiskHostClock(join(cacheDir, "hosts")) });
const robots = new RobotsGate(fetcher);
const finder = new LeadFinder(undefined, new DiskJsonStore(join(cacheDir, "leads")));
const categories = Object.keys(
  (JSON.parse(readFileSync(join(root, "data", "global", "taxonomy", "categories.json"), "utf-8")) as { categories: object }).categories,
);
const slug = id.replace(/\//g, "-");

try {
  const questions = questionsFor(timeline, state.name.en, today);
  console.log(`${id}: ${questions.length} question(s)`);
  const leads = questions.length > 0 ? await finder.find(state.name.en, questions, today) : [];
  const confirmed: Lead[] = [];
  const unconfirmed: { lead: Lead; reason: string }[] = [];
  for (const lead of leads) {
    try {
      if (!(await robots.allowed(lead.source_url))) {
        unconfirmed.push({ lead, reason: "robots.txt disallows fetching this page" });
        continue;
      }
      const response = await fetcher.get(lead.source_url);
      const text = response.status === 200 ? htmlToText(response.body) : "";
      if (looksBlank(text)) {
        unconfirmed.push({ lead, reason: `the page couldn't be read (status ${response.status})` });
        continue;
      }
      const checked = checkLead(lead, text, categories);
      if (checked.status === "confirmed") confirmed.push(checked.lead);
      else unconfirmed.push({ lead, reason: checked.reason });
    } catch (error) {
      unconfirmed.push({ lead, reason: `the page couldn't be fetched: ${(error as Error).message}` });
    }
  }
  const { timeline: updated, outcomes } = applyLeads(timeline, confirmed, {
    validator: createSchemaValidator(),
    accessed: today,
    program: state.program,
  });
  writeFileSync(join(root, file), formatJson(updated));
  mkdirSync(join(cacheDir, "leads"), { recursive: true });
  const bodyFile = join(cacheDir, "leads", `${slug}.md`);
  writeFileSync(bodyFile, leadsMarkdown(id, outcomes, unconfirmed));
  const applied = outcomes.filter((o) => o.result !== "conflicting" && o.result !== "already-applied").length;
  console.log(`${leads.length} lead(s): ${applied} applied, ${outcomes.length - applied} not applied, ${unconfirmed.length} unconfirmed. Report: .cache/leads/${slug}.md`);
  if (!dryRun && applied > 0) console.log(`Opened ${await openPullRequest(run, { id, file, bodyFile, kind: "leads" })}`);
} catch (error) {
  if (!(error instanceof BudgetExceededError)) throw error;
  console.error(`${error.message}. Rerun later; stored answers make the rerun resume.`);
  process.exitCode = 1;
} finally {
  const cost = { ...finder.report(), storeHits: finder.storeHits };
  if (recordRun(join(cacheDir, "costs.jsonl"), { ...cost, date: today, command: "leads", subject: id, via: "session" })) console.log(formatCost(cost));
}
