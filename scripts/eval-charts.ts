import Anthropic from "@anthropic-ai/sdk";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { loadDataset } from "../src/dataset.js";
import { ApiAsk, SessionAsk, type StructuredAsk } from "../pipelines/charts/ask.js";
import type { ChartPage } from "../pipelines/charts/extract.js";
import { buildChart } from "../pipelines/charts/run.js";
import { Budget } from "../pipelines/extract/budget.js";

interface Golden {
  program: string;
  programName: string;
  kind: "award-chart" | "hotel-chart";
  pages: (ChartPage & { text_file: string })[];
  expected: Record<string, unknown>;
}

const root = join(import.meta.dirname, "..");
const dir = join(root, "pipelines/charts/golden");
const viaIndex = process.argv.indexOf("--via");
const via = viaIndex === -1 ? "session" : process.argv[viaIndex + 1];
if (via !== "session" && via !== "api") throw new Error(`--via must be session or api, got "${via}"`);
const { dataset } = loadDataset(join(root, "data"));
const knownCarriers = new Set([...dataset.entities.values()].filter((e) => e.kind === "carrier").map((e) => e.id));
const ask: StructuredAsk = via === "api" ? new ApiAsk(new Anthropic(), new Budget(10)) : new SessionAsk();
const today = new Date().toISOString().slice(0, 10);

function diff(path: string, expected: unknown, actual: unknown, out: string[]): void {
  if (isDeepStrictEqual(expected, actual)) return;
  if (expected && actual && typeof expected === "object" && typeof actual === "object") {
    const e = expected as Record<string, unknown>;
    const a = actual as Record<string, unknown>;
    for (const key of new Set([...Object.keys(e), ...Object.keys(a)])) diff(`${path}/${key}`, e[key], a[key], out);
    return;
  }
  out.push(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

let failed = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const golden = JSON.parse(readFileSync(join(dir, file), "utf-8")) as Golden;
  const pages = golden.pages.map((p) => ({ url: p.url, kind: p.kind, render: p.render, text: readFileSync(join(dir, p.text_file), "utf-8") }));
  const { timeline } = await buildChart({ program: golden.program, programName: golden.programName, kind: golden.kind, pages, ask, knownCarriers, existing: null, skipped: [], today });
  const { notes: _actualNotes, ...actual } = (timeline?.initial.state ?? {}) as Record<string, unknown>;
  const { notes: _expectedNotes, ...expected } = golden.expected;
  const out: string[] = [];
  diff("", expected, actual, out);
  console.log(`${golden.programName}: ${out.length === 0 ? "match" : `MISMATCH (${out.length} cells)`}`);
  for (const line of out) console.log(`  ${line}`);
  if (out.length > 0) failed += 1;
}
const report = ask.report();
console.log(`Calls: ${report.calls}, API-equivalent $${report.apiEquivalentUsd.toFixed(2)}`);
process.exit(failed > 0 ? 1 : 0);
