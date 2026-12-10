import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SITE_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../site/src");
const ROOT_CHECKED = ["lib", "model"];
const IMPORT_SPECIFIER = /^\s*(?:import|export)\b[^"']*?from\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gm;

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

test("site lib and model files import neither astro nor a page, so the root typecheck needs no site dependencies", () => {
  const offenders: string[] = [];
  for (const sub of ROOT_CHECKED) {
    for (const file of tsFiles(join(SITE_SRC, sub))) {
      const text = readFileSync(file, "utf-8");
      for (const match of text.matchAll(IMPORT_SPECIFIER)) {
        const spec = match[1] ?? match[2] ?? match[3]!;
        const reachesPages = spec.startsWith(".") && resolve(dirname(file), spec).startsWith(join(SITE_SRC, "pages"));
        if (spec === "astro" || spec.startsWith("astro:") || spec.startsWith("astro/") || reachesPages) {
          offenders.push(`${file.slice(SITE_SRC.length + 1)} imports ${spec}`);
        }
      }
    }
  }
  assert.deepEqual(offenders, []);
});
