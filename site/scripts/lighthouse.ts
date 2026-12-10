import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { launch } from "chrome-launcher";
import lighthouse from "lighthouse";
import { chromium } from "playwright";
import { CATEGORIES, CI_BUDGETS, STRICT_BUDGETS, budgetProblems, median } from "./lighthouse-lib.js";

const RUNS = 3;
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

async function startServer(port: number): Promise<ChildProcess> {
  const child = spawn("npx", ["tsx", "scripts/serve-dist.ts", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((resolve, reject) => {
    child.once("exit", (code) => reject(new Error(`static server exited with ${code}`)));
    child.stdout!.on("data", (chunk) => String(chunk).includes("Serving") && resolve());
  });
  return child;
}

async function scoreOnce(url: string): Promise<Record<string, number>> {
  const chrome = await launch({ chromePath: chromium.executablePath(), chromeFlags: ["--headless=new", "--no-sandbox"] });
  try {
    const run = await lighthouse(url, { port: chrome.port, output: "json", logLevel: "error" });
    if (!run) throw new Error(`Lighthouse returned nothing for ${url}`);
    const { categories, runtimeError } = run.lhr;
    if (runtimeError) throw new Error(`${url}: ${runtimeError.message}`);
    return Object.fromEntries(CATEGORIES.map((id) => [id, Math.round((categories[id]?.score ?? 0) * 100)]));
  } finally {
    await chrome.kill();
  }
}

async function main(): Promise<number> {
  const port = await freePort();
  const server = await startServer(port);
  const results: Record<string, Record<string, number[]>> = {};
  try {
    for (const { page } of budgets) {
      results[page] = Object.fromEntries(CATEGORIES.map((id) => [id, [] as number[]]));
      for (let i = 0; i < RUNS; i++) {
        const scores = await scoreOnce(`http://127.0.0.1:${port}${page}`);
        for (const id of CATEGORIES) results[page]![id]!.push(scores[id]!);
      }
    }
  } finally {
    server.kill();
  }

  console.log(["page", ...CATEGORIES].join("\t"));
  for (const { page } of budgets) {
    console.log([page, ...CATEGORIES.map((id) => `${median(results[page]![id]!)} (${results[page]![id]!.join(",")})`)].join("\t"));
  }
  const problems = budgetProblems(results, budgets);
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
