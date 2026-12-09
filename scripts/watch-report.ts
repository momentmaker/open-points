import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { buildReport, formatReport, parseRuns, readStatusBranch, type RunSummary } from "../pipelines/watch/report.js";
import type { WatchConfig } from "../pipelines/watch/status.js";
import { loadWatchTargets, type HostsConfig } from "../pipelines/watch/targets.js";

const WORKFLOWS = ["watch-pages.yml", "watch-feeds.yml"];
const RUNS_PER_WORKFLOW = 14;

const root = join(import.meta.dirname, "..");
const exec = promisify(execFile);
const run = async (command: string, args: string[]): Promise<string> => (await exec(command, args, { cwd: root, maxBuffer: 64 * 1024 * 1024 })).stdout;
const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(root, path), "utf-8")) as T;
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error)).trim();

const read = await readStatusBranch(run);
if (read.warning) console.warn(`${read.warning}\n`);
if ("unavailable" in read) {
  console.log(read.unavailable);
  process.exit(0);
}
const { status } = read;

let runs: RunSummary[] = [];
let runsError: string | undefined;
try {
  for (const workflow of WORKFLOWS) {
    const json = await run("gh", ["run", "list", "--workflow", workflow, "--limit", String(RUNS_PER_WORKFLOW), "--json", "createdAt,conclusion,status,event,url"]);
    runs = [...runs, ...parseRuns(workflow, json)];
  }
} catch (error) {
  runsError = message(error);
}

const { targets, skipped } = loadWatchTargets(root, readJson<HostsConfig>("watch/hosts.json"));
const report = buildReport({
  today: new Date().toISOString().slice(0, 10),
  targets,
  skipped,
  status,
  config: readJson<WatchConfig>("watch/config.json"),
  runs,
  ...(runsError ? { runsError } : {}),
});
console.log(formatReport(report));
