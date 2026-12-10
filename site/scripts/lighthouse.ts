import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { launch } from "chrome-launcher";
import lighthouse from "lighthouse";
import { chromium } from "@playwright/test";
import { CATEGORIES, CI_BUDGETS, STRICT_BUDGETS, budgetProblems, loadProblem, median } from "./lighthouse-lib.js";

const RUNS = 3;
const SERVER_START_MS = 15_000;
const strict = process.argv.includes("--strict");
const budgets = strict ? STRICT_BUDGETS : CI_BUDGETS;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

let server: ChildProcess | undefined;
let chromeKill: (() => void) | undefined;

async function startServer(port: number): Promise<void> {
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/serve-dist.ts", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
  server = child;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`static server did not start within ${SERVER_START_MS / 1000} s`)), SERVER_START_MS);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`static server exited with ${code}`));
    });
    child.stdout!.on("data", (chunk) => {
      if (!String(chunk).includes("Serving")) return;
      clearTimeout(timer);
      resolve();
    });
  });
}

function killQuietly(kill: (() => unknown) | undefined): void {
  try {
    kill?.();
  } catch {}
}

function cleanup(): void {
  killQuietly(chromeKill);
  server?.kill();
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    cleanup();
    process.exit(130);
  });
}

interface Run {
  scores: Record<string, number>;
  finalUrl: string;
  status: number | undefined;
}

async function runOnce(url: string): Promise<Run> {
  const sandbox = process.env.CI ? ["--no-sandbox"] : [];
  const chrome = await launch({ chromePath: chromium.executablePath(), chromeFlags: ["--headless=new", ...sandbox] });
  chromeKill = () => chrome.kill();
  try {
    const run = await lighthouse(url, { port: chrome.port, output: "json", logLevel: "error" });
    if (!run) throw new Error(`Lighthouse returned nothing for ${url}`);
    const { lhr } = run;
    if (lhr.runtimeError) throw new Error(`${url}: ${lhr.runtimeError.message}`);
    const requests = (lhr.audits["network-requests"]?.details as { items?: { url: string; statusCode?: number }[] } | undefined)?.items ?? [];
    return {
      scores: Object.fromEntries(CATEGORIES.map((id) => [id, Math.round((lhr.categories[id]?.score ?? 0) * 100)])),
      finalUrl: lhr.finalDisplayedUrl,
      status: requests.find((item) => item.url === lhr.finalDisplayedUrl)?.statusCode,
    };
  } finally {
    killQuietly(chromeKill);
    chromeKill = undefined;
  }
}

async function main(): Promise<number> {
  const results: Record<string, Record<string, number[]>> = {};
  const problems: string[] = [];
  try {
    const port = await freePort();
    await startServer(port);
    for (const { page } of budgets) {
      results[page] = Object.fromEntries(CATEGORIES.map((id) => [id, [] as number[]]));
      let loaded: string | null = null;
      for (let i = 0; i < RUNS; i++) {
        const run = await runOnce(`http://127.0.0.1:${port}${page}`);
        for (const id of CATEGORIES) results[page]![id]!.push(run.scores[id]!);
        loaded ??= loadProblem(page, run.finalUrl, run.status);
        if (i === 0) console.log(`${page} -> ${run.finalUrl} (HTTP ${run.status ?? "unknown"})`);
      }
      if (loaded) problems.push(loaded);
    }
  } finally {
    cleanup();
  }

  console.log(["page", ...CATEGORIES].join("\t"));
  for (const { page } of budgets) {
    console.log([page, ...CATEGORIES.map((id) => `${median(results[page]![id]!)} (${results[page]![id]!.join(",")})`)].join("\t"));
  }
  problems.push(...budgetProblems(results, budgets));
  for (const problem of problems) console.error(`FAIL ${problem}`);
  return problems.length === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
