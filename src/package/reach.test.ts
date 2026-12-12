import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const allowedRoots = [join(root, "src"), join(root, "site", "src", "model"), join(root, "site", "src", "lib")];
const IMPORT = /(?:^|\n)\s*(?:import|export)\s[^;]*?\sfrom\s+["']([^"']+)["']|(?:^|\n)\s*import\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function reach(entry: string): { files: Set<string>; bare: Set<string> } {
  const files = new Set<string>();
  const bare = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const source = readFileSync(file, "utf-8");
    for (const match of source.matchAll(IMPORT)) {
      const spec = match[1] ?? match[2] ?? match[3];
      if (!spec) continue;
      if (!spec.startsWith(".")) {
        bare.add(spec);
        continue;
      }
      if (spec.endsWith(".json")) {
        files.add(resolve(dirname(file), spec));
        continue;
      }
      queue.push(resolve(dirname(file), spec.replace(/\.js$/, ".ts")));
    }
  }
  return { files, bare };
}

const node = reach(join(here, "node.ts"));
const core = reach(join(here, "core.ts"));
const cli = reach(join(here, "cli.ts"));
const cliRun = reach(join(here, "cli", "run.ts"));

test("everything the package reaches lies in src/ or the site's model and lib", () => {
  const outside = [...new Set([...node.files, ...core.files, ...cli.files])].filter(
    (file) => !allowedRoots.some((dir) => file.startsWith(dir + "/")),
  );
  assert.deepEqual(outside.map((file) => relative(root, file)), []);
});

test("only files the Node entry alone reaches import node: modules", () => {
  assert.deepEqual([...core.bare], []);
  assert.deepEqual([...node.bare].filter((spec) => !spec.startsWith("node:")), []);
  assert.deepEqual([...cli.bare].filter((spec) => !spec.startsWith("node:")), []);
});

test("the CLI's runner reaches no node: module, so tests can run it in process", () => {
  assert.deepEqual([...cliRun.bare], []);
});

test("the build compiles both entries with declarations", { skip: process.env.SKIP_TSC_BUILD === "1" }, () => {
  const out = mkdtempSync(join(tmpdir(), "op-tsc-"));
  try {
    const run = spawnSync("npx", ["tsc", "-p", "tsconfig.build.json", "--outDir", out], { cwd: root, encoding: "utf-8" });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    for (const entry of ["node", "core", "cli"]) {
      for (const ext of ["js", "d.ts"]) {
        assert.ok(existsSync(join(out, "src", "package", `${entry}.${ext}`)), `${entry}.${ext}`);
      }
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
