import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundledDataset, packageRoot } from "./node.js";
import { createOpenPoints } from "./core.js";
import { readDatasetFile } from "../dataset.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const CARD = "us/cards/chase/sapphire-reserve";
const today = () => "2026-12-10";

test("packageRoot finds the open-points package.json above this file", () => {
  assert.equal(packageRoot(here), root);
});

test("packageRoot throws when no open-points package.json is above", () => {
  assert.throws(() => packageRoot(mkdtempSync(join(tmpdir(), "op-none-"))), /open-points/);
});

test("bundledDataset says to run the build when build/dataset.json is missing", () => {
  const dir = mkdtempSync(join(tmpdir(), "op-nobuild-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "open-points" }));
  assert.throws(() => bundledDataset(dir), /build\/dataset\.json is missing; run npm run build/);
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
