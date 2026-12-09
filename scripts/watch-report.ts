import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { buildReport, formatReport, parseRuns, type RunSummary } from "../pipelines/watch/report.js";
import { STATUS_FILES, statusFrom, type WatchConfig } from "../pipelines/watch/status.js";
import { watchTargets, type HostsConfig } from "../pipelines/watch/targets.js";

const WORKFLOWS = ["watch-pages.yml", "watch-feeds.yml"];
const RUNS_PER_WORKFLOW = 14;
const STATUS_REF = "origin/status";

const root = join(import.meta.dirname, "..");
const exec = promisify(execFile);
const run = async (command: string, args: string[]): Promise<string> => (await exec(command, args, { cwd: root, maxBuffer: 64 * 1024 * 1024 })).stdout;
const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(root, path), "utf-8")) as T;
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error)).trim();

try {
  await run("git", ["fetch", "origin", "status"]);
} catch (error) {
  console.warn(`Could not fetch the status branch, so this reads the local ${STATUS_REF}: ${message(error)}\n`);
}
try {
  await run("git", ["rev-parse", "--verify", "--quiet", STATUS_REF]);
} catch {
  throw new Error(`There is no ${STATUS_REF} to read; the watcher has not saved a status yet, or the fetch failed.`);
}

async function showStatusFile(file: string): Promise<[string, string | null]> {
  try {
    return [file, await run("git", ["show", `${STATUS_REF}:${file}`])];
  } catch (error) {
    if (/does not exist|exists on disk, but not in/.test(message(error))) return [file, null];
    throw error;
  }
}

const files = new Map(await Promise.all(STATUS_FILES.map(showStatusFile)));
const status = statusFrom((file) => files.get(file) ?? null);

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

const report = buildReport({
  today: new Date().toISOString().slice(0, 10),
  targets: watchTargets(root, readJson<HostsConfig>("watch/hosts.json")),
  status,
  config: readJson<WatchConfig>("watch/config.json"),
  runs,
  ...(runsError ? { runsError } : {}),
});
console.log(formatReport(report));
