import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const expected = JSON.parse(readFileSync(join(here, "exports.json"), "utf-8")) as { node: string[]; core: string[] };
const manifest = JSON.parse(readFileSync(join(here, "..", "..", "package.json"), "utf-8")) as {
  repository: { url: string };
  dependencies?: Record<string, string>;
  scripts: Record<string, string>;
};
const hint = "update src/package/exports.json on purpose; removing an export needs a minor bump in 0.x, a major from 1.0";

test("the Node entry exports exactly the listed names", async () => {
  const names = Object.keys(await import("./node.js")).sort();
  assert.deepEqual(names, [...expected.node].sort(), hint);
});

test("the core entry exports exactly the listed names", async () => {
  const names = Object.keys(await import("./core.js")).sort();
  assert.deepEqual(names, [...expected.core].sort(), hint);
});

test("repository.url is the exact string trusted publishing matches", () => {
  assert.equal(manifest.repository.url, "git+https://github.com/momentmaker/open-points.git");
});

test("the package has no runtime dependencies", () => {
  assert.deepEqual(Object.keys(manifest.dependencies ?? {}), []);
});

test("no lifecycle script runs on install or publish", () => {
  for (const name of ["prepare", "prepack", "prepublish", "prepublishOnly"]) {
    assert.equal(manifest.scripts[name], undefined, name);
  }
});
