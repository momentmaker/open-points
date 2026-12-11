import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SITE_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../site/src");
const SHARED_DIRS = ["model", "lib"];
const DISK_READERS = new Set([
  join(SITE_SRC, "model", "schema-ref.ts"),
  join(SITE_SRC, "lib", "data.ts"),
]);
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm;

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

test("site shared modules import the pure dataset types from state.ts, not dataset.ts (which uses node:fs)", () => {
  const offenders: string[] = [];
  for (const sub of SHARED_DIRS) {
    for (const file of tsFiles(join(SITE_SRC, sub))) {
      if (DISK_READERS.has(file)) continue;
      const text = readFileSync(file, "utf-8");
      for (const match of text.matchAll(SPECIFIER)) {
        const spec = match[1]!;
        if (spec.endsWith("src/dataset.js")) {
          offenders.push(`${relative(SITE_SRC, file)} imports ${spec}`);
        }
      }
    }
  }
  assert.deepEqual(offenders, []);
});
