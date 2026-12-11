import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT_TEST_DIRS = ["src", "pipelines", "site/src", "site/scripts", "scripts/release"];
const SITE_ONLY = ["astro", "satori", "sharp", "lighthouse", "chrome-launcher", "@fontsource", "@fontsource-variable", "@playwright", "@axe-core", "@astrojs", "pagefind"];
const IMPORT_SPECIFIER = /^\s*(?:import|export)\b[^"']*?from\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gm;

function testFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : testFiles(path);
    return entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

function isSiteOnly(spec: string): boolean {
  const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!;
  const scope = name.split("/")[0]!;
  return SITE_ONLY.some((pkg) => name === pkg || scope === pkg || spec === pkg || spec.startsWith(`${pkg}:`));
}

function sourceOf(spec: string, from: string): string | null {
  const base = resolve(dirname(from), spec.replace(/\.js$/, ""));
  return [`${base}.ts`, join(base, "index.ts")].find(existsSync) ?? null;
}

test("every test the root run globs reaches only root dependencies, directly or through relative imports", () => {
  const offenders = new Set<string>();
  const seen = new Set<string>();
  const queue = ROOT_TEST_DIRS.flatMap((dir) => testFiles(join(ROOT, dir)));
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf-8");
    for (const match of text.matchAll(IMPORT_SPECIFIER)) {
      const spec = match[1] ?? match[2] ?? match[3]!;
      if (spec.startsWith(".")) {
        const next = sourceOf(spec, file);
        if (next) queue.push(next);
      } else if (isSiteOnly(spec)) {
        offenders.add(`${relative(ROOT, file)} imports ${spec}`);
      }
    }
  }
  assert.deepEqual([...offenders], []);
});
