import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundledDataset, card, packageRoot } from "./node.js";
import { createOpenPoints } from "./core.js";
import { readDatasetFile } from "../dataset.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const CARD = "us/cards/chase/sapphire-reserve";
const today = () => "2026-12-10";

test("packageRoot finds the open-points package.json above this file", () => {
  assert.equal(packageRoot(here), root);
});

test("packageRoot with no argument finds the package this module is in", () => {
  assert.equal(packageRoot(), root);
});

function inTempDir(prefix: string, use: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("packageRoot throws when no open-points package.json is above", () => {
  inTempDir("op-none-", (dir) => assert.throws(() => packageRoot(dir), { message: `no open-points package.json above ${dir}` }));
});

test("bundledDataset says to run the build when build/dataset.json is missing", () => {
  inTempDir("op-nobuild-", (dir) => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "open-points" }));
    assert.throws(() => bundledDataset(dir), { message: "build/dataset.json is missing; run npm run build" });
  });
});

test("bundledDataset reads the built dataset", (t) => {
  if (!existsSync(join(root, "build", "dataset.json"))) return t.skip("needs npm run build");
  const file = bundledDataset(root);
  assert.ok(Object.keys(file.entities).length > 0);
});

test("the built dataset and the source data answer card() the same", (t) => {
  if (!existsSync(join(root, "build", "dataset.json"))) return t.skip("needs npm run build");
  const fromSource = createOpenPoints(readDatasetFile(root), { today }).card(CARD);
  const fromBuild = createOpenPoints(bundledDataset(root), { today }).card(CARD);
  assert.deepEqual(fromBuild, fromSource);
});

test("the bound card() answers from the bundled dataset for today", (t) => {
  if (!existsSync(join(root, "build", "dataset.json"))) return t.skip("needs npm run build");
  assert.deepEqual(card(CARD), createOpenPoints(bundledDataset(root)).card(CARD));
});
