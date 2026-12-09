import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import { loadDataset, stateOf } from "../src/dataset.js";
import { airportIndex } from "../src/geo.js";
import type { Timeline } from "../src/replay.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { ApiAsk, SessionAsk, type StructuredAsk } from "../pipelines/charts/ask.js";
import { buildChart, type SkippedPage } from "../pipelines/charts/run.js";
import { findChartSources, loadTargets, parseChartArgs, readSource, RobotsSkip, saveTargets } from "../pipelines/charts/sources.js";
import { formatCost, recordRun } from "../pipelines/cost/cost.js";
import { Budget } from "../pipelines/extract/budget.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { RobotsGate } from "../pipelines/leads/robots.js";
import { restoreTree, validateWrites, validationSummary } from "../pipelines/partners/steps.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";

const root = join(import.meta.dirname, "..");
const { program, dryRun, via } = parseChartArgs(process.argv.slice(2));

const dataDir = join(root, "data");
const { dataset } = loadDataset(dataDir);
const programEntity = dataset.entities.get(program);
if (programEntity?.kind !== "program") throw new Error(`Unknown program "${program}"`);
const programState = stateOf(programEntity) as { name: { en: string }; type: string };
if (programState.type !== "airline" && programState.type !== "hotel") throw new Error(`${program} is a ${programState.type} program; charts cover airline and hotel programs`);
const kind = programState.type === "airline" ? "award-chart" : "hotel-chart";
const programName = programState.name.en;

const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun) await ensureCleanBase(run);

const today = new Date().toISOString().slice(0, 10);
const budget = new Budget(10);
const ask: StructuredAsk = via === "api" ? new ApiAsk(new Anthropic(), budget) : new SessionAsk();
const targetsFile = join(root, "pipelines/charts/targets.json");
const targets = loadTargets(targetsFile);
const fetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "charts-"))) });
const renderer = new PlaywrightRenderer();
const robots = new RobotsGate(fetcher);

try {
  let found = false;
  if (!targets[program]) {
    const pages = await findChartSources(ask, programName, programState.type as "airline" | "hotel");
    if (pages.length === 0) throw new Error(`No sources found for ${programName}; add pages to pipelines/charts/targets.json by hand`);
    targets[program] = { name: programName, pages };
    found = true;
    console.log(`Found sources:\n${pages.map((p) => `- ${p.url} (${p.kind})`).join("\n")}`);
  }
  const read = [];
  const skipped: SkippedPage[] = [];
  for (const page of targets[program].pages) {
    try {
      read.push({ ...page, text: await readSource(page, { fetcher, renderer, robots }) });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      skipped.push({ url: page.url, reason, ...(error instanceof RobotsSkip ? { robots: true } : {}) });
      console.log(`Skipped ${page.url}: ${reason}`);
    }
  }
  if (read.length === 0) throw new Error(`None of ${programName}'s source pages could be read`);
  const id = `global/${kind === "award-chart" ? "award-charts" : "hotel-charts"}/${program.slice(program.lastIndexOf("/") + 1)}`;
  const path = join(dataDir, `${id}.json`);
  const existing = existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as Timeline) : null;
  const knownCarriers = new Set([...dataset.entities.values()].filter((e) => e.kind === "carrier").map((e) => e.id));
  const { timeline, markdown } = await buildChart({ program, programName, kind, pages: read, ask, knownCarriers, airports: airportIndex(dataset), existing, skipped, today, runs: 2, curatedZones: targets[program].zones, curatedZoneMaps: targets[program].zone_maps });
  console.log(markdown);
  if (!timeline) {
    console.log("Chart unchanged; no PR.");
  } else {
    const issues = validateWrites(dataDir, new Map([[id, timeline]]));
    if (dryRun) {
      console.log(validationSummary(issues));
    } else {
      if (issues.length > 0) throw new Error(validationSummary(issues));
      const files = [`data/${id}.json`];
      const created = existing ? [] : files.slice();
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, formatJson(timeline));
      if (found) {
        saveTargets(targetsFile, targets);
        files.push("pipelines/charts/targets.json");
      }
      const bodyFile = join(mkdtempSync(join(tmpdir(), "charts-body-")), "body.md");
      writeFileSync(bodyFile, markdown);
      try {
        console.log(`Opened ${await openPullRequest(run, { id: program, files, bodyFile, kind: "chart" })}`);
      } catch (error) {
        await restoreTree(run, files.filter((f) => !created.includes(f)), created, root).catch((e) => console.error(`Could not restore the working tree: ${e}`));
        throw error;
      }
    }
  }
} finally {
  await renderer.close();
  const cost = { ...ask.report(), storeHits: 0 };
  if (recordRun(join(root, ".cache/costs.jsonl"), { ...cost, date: today, command: "charts", subject: program, via })) console.log(formatCost(cost));
}
