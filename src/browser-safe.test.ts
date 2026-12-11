import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = dirname(fileURLToPath(import.meta.url));
const ENTRY_POINTS = ["awards.ts", "routes.ts", "rules.ts", "geo.ts", "package/core.ts"];
const IMPORT_SPECIFIER = /^\s*(?:import|export)\b[^"']*?from\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gm;

function specifiersOf(file: string): string[] {
  const text = readFileSync(file, "utf-8");
  return [...text.matchAll(IMPORT_SPECIFIER)].map((m) => m[1] ?? m[2]!);
}

test("the award, route, rule and geo modules and the package core reach no node: module", () => {
  const seen = new Set<string>();
  const offenders: string[] = [];
  const queue = ENTRY_POINTS.map((f) => resolve(SRC, f));
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of specifiersOf(file)) {
      if (spec.startsWith("node:")) offenders.push(`${relative(SRC, file)} imports ${spec}`);
      else if (spec.startsWith(".")) queue.push(resolve(dirname(file), spec.replace(/\.js$/, ".ts")));
    }
  }
  assert.deepEqual(offenders, []);
  assert.ok([...seen].some((file) => file.includes("/site/src/model/")), "the walk reaches the site's model files");
});
