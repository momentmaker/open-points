import type { Run } from "../backfill/pr.js";
import { daysBetween, STATUS_FILES, statusFrom, type StatusData, type WatchConfig } from "./status.js";
import type { SkippedTarget, WatchTarget } from "./targets.js";

export interface RunSummary {
  workflow: string;
  date: string;
  event: string;
  result: string;
  url: string;
}

export interface ReportInput {
  today: string;
  targets: WatchTarget[];
  skipped: SkippedTarget[];
  status: StatusData;
  config: WatchConfig;
  runs: RunSummary[];
  runsError?: string;
}

export interface Verified {
  id: string;
  kind: "card" | "program";
  last: string | null;
  ageDays: number | null;
}

export interface FailingPage {
  url: string;
  id: string | null;
  lastOk: string | null;
  watched: boolean;
}

export interface NotWatched {
  id: string;
  url: string;
  reason: string;
  since: string;
}

export interface Report {
  today: string;
  staleDays: number;
  verified: Verified[];
  stale: Verified[];
  never: Verified[];
  failing: FailingPage[];
  notWatched: NotWatched[];
  unchecked: number;
  runs: RunSummary[];
  runsError?: string;
  spend: { month: string; usd: number; capUsd: number };
}

function latest(dates: (string | null | undefined)[]): string | null {
  return dates.filter((d): d is string => typeof d === "string").sort().at(-1) ?? null;
}

function lastVerified(input: ReportInput): Verified[] {
  const byId = new Map<string, WatchTarget[]>();
  for (const target of input.targets) {
    if (target.kind === "chart") continue;
    byId.set(target.id, [...(byId.get(target.id) ?? []), target]);
  }
  return [...byId].map(([id, targets]) => {
    const kind = targets[0].kind as Verified["kind"];
    const last = kind === "card" ? (input.status.lastVerified[id] ?? null) : latest(targets.map((t) => input.status.pages[t.url]?.checked));
    return { id, kind, last, ageDays: last === null ? null : daysBetween(last, input.today) };
  });
}

const oldestFirst = (a: Verified, b: Verified): number => (b.ageDays ?? Infinity) - (a.ageDays ?? Infinity) || a.id.localeCompare(b.id);

export function buildReport(input: ReportInput): Report {
  const verified = lastVerified(input).sort(oldestFirst);
  const idOf = new Map(input.targets.map((t) => [t.url, t.id]));
  const skippedUrls = new Set(input.skipped.map((s) => s.target.url));
  const failing = Object.entries(input.status.pages)
    .filter(([url, page]) => page.failing && !skippedUrls.has(url))
    .map(([url, page]) => ({ url, id: idOf.get(url) ?? null, lastOk: page.checked, watched: idOf.has(url) }))
    .sort((a, b) => (a.lastOk ?? "").localeCompare(b.lastOk ?? "") || a.url.localeCompare(b.url));
  const month = input.today.slice(0, 7);
  return {
    today: input.today,
    staleDays: input.config.stale_days,
    verified,
    stale: verified.filter((v) => v.ageDays !== null && v.ageDays > input.config.stale_days),
    never: verified.filter((v) => v.last === null),
    failing,
    notWatched: input.skipped.map(({ target, skip }) => ({ id: target.id, url: target.url, reason: skip.reason, since: skip.since })),
    unchecked: new Set(input.targets.map((t) => t.url).filter((url) => !input.status.pages[url])).size,
    runs: input.runs,
    ...(input.runsError ? { runsError: input.runsError } : {}),
    spend: { month, usd: input.status.spend[month] ?? 0, capUsd: input.config.monthly_cap_usd },
  };
}

interface GhRun {
  createdAt: string;
  conclusion: string;
  status: string;
  event: string;
  url: string;
}

export function parseRuns(workflow: string, json: string): RunSummary[] {
  return (JSON.parse(json) as GhRun[])
    .map((run) => ({ workflow, date: run.createdAt.slice(0, 10), event: run.event, result: run.status === "completed" ? run.conclusion : run.status, url: run.url }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

const age = (v: Verified): string => `${v.ageDays} day${v.ageDays === 1 ? "" : "s"}`;

function failingLine(page: FailingPage): string {
  const when = page.lastOk ? `last ok ${page.lastOk}` : "never succeeded";
  const what = page.watched ? page.id : "no longer watched";
  return `  ${when}  ${page.url} (${what})`;
}

function runLines(report: Report): string[] {
  if (report.runsError) return [`  Runs could not be listed: ${report.runsError}`];
  const workflows = [...new Set(report.runs.map((r) => r.workflow))];
  if (workflows.length === 0) return ["  none found"];
  return workflows.flatMap((workflow) => {
    const runs = report.runs.filter((r) => r.workflow === workflow);
    const ok = runs.filter((r) => r.result === "success").length;
    return [`  ${workflow}: ${ok} of ${runs.length} recent runs succeeded`, ...runs.map((r) => `    ${r.date}  ${r.result}  ${r.event}  ${r.url}`)];
  });
}

export function formatReport(report: Report): string {
  const { spend } = report;
  const percent = spend.capUsd > 0 ? Math.round((spend.usd / spend.capUsd) * 100) : 0;
  const section = (title: string, lines: string[]): string[] => (lines.length === 0 ? [`${title}: none`, ""] : [`${title}: ${lines.length}`, ...lines, ""]);
  return [
    `Watch report, ${report.today}`,
    "",
    "Last verified, oldest first (cards from last-verified.json, programs from their pages' last check)",
    ...report.verified.filter((v) => v.last !== null).map((v) => `  ${age(v).padEnd(9)}  ${v.id}`),
    "",
    ...section(`Stale (not verified for more than ${report.staleDays} days)`, report.stale.map((v) => `  ${age(v)}  ${v.id}`)),
    ...section("Never verified", report.never.map((v) => `  ${v.id}`)),
    ...section("Failing pages", report.failing.map(failingLine)),
    ...section("Not watched", report.notWatched.map((n) => `  ${n.id}  ${n.url}: not watched: ${n.reason} (since ${n.since})`)),
    `Watched pages not checked yet: ${report.unchecked}`,
    "",
    "Recent runs",
    ...runLines(report),
    "",
    `Spend, ${spend.month}: $${spend.usd.toFixed(2)} of $${spend.capUsd.toFixed(2)} (${percent}%)`,
  ].join("\n");
}

const STATUS_REF = "origin/status";
const MISSING_FILE = /does not exist|exists on disk, but not in/;

export type StatusRead = { status: StatusData; warning?: string } | { unavailable: string; warning?: string };

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error)).trim();

export async function readStatusBranch(run: Run): Promise<StatusRead> {
  let warning: string | undefined;
  try {
    await run("git", ["fetch", "origin", "status"]);
  } catch (error) {
    warning = `Could not fetch the status branch, so this reads the local ${STATUS_REF}: ${message(error)}`;
  }
  const extra = warning ? { warning } : {};
  try {
    await run("git", ["rev-parse", "--verify", "--quiet", STATUS_REF]);
  } catch {
    return { unavailable: `The status branch is unavailable: there is no ${STATUS_REF} here, so the watcher has not saved a status yet or it could not be fetched.`, ...extra };
  }
  const files = new Map<string, string | null>();
  for (const file of STATUS_FILES) {
    try {
      files.set(file, await run("git", ["show", `${STATUS_REF}:${file}`]));
    } catch (error) {
      if (!MISSING_FILE.test(message(error))) throw error;
      files.set(file, null);
    }
  }
  return { status: statusFrom((file) => files.get(file) ?? null), ...extra };
}
