import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = ["points-tool.ts", "award-tool.ts", "compare-tool.ts", "eligibility-tool.ts"];
const VALUE_IMPORT = /^\s*(?:import|export)\s+(?!type\b)[^"']*?from\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gm;

function moduleFile(from: string, spec: string): string {
  const base = resolve(dirname(from), spec);
  const candidates = [base.replace(/\.js$/, ".ts"), `${base}.ts`, base];
  const found = candidates.find((file) => existsSync(file) && file.endsWith(".ts"));
  if (!found) throw new Error(`${from} imports ${spec}, which isn't a .ts file`);
  return found;
}

function nodeImports(entry: string): string[] {
  const seen = new Set<string>();
  const offenders: string[] = [];
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const match of readFileSync(file, "utf-8").matchAll(VALUE_IMPORT)) {
      const spec = match[1] ?? match[2]!;
      if (spec.startsWith("node:")) offenders.push(`${file} imports ${spec}`);
      else if (spec.startsWith(".")) queue.push(moduleFile(file, spec));
    }
  }
  return offenders;
}

for (const script of SCRIPTS) {
  test(`${script} reaches no node: module`, () => {
    assert.deepEqual(nodeImports(resolve(HERE, script)), []);
  });
}
