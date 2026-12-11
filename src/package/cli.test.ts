import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { datasetFileText, type DatasetFile } from "../dataset-file.js";
import { readDatasetFile } from "../dataset.js";
import { smallWorld } from "../test-fixtures.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CARD = "us/cards/test-bank/test-card";

function dataset(file: DatasetFile): string {
  const path = join(mkdtempSync(join(tmpdir(), "op-cli-")), "dataset.json");
  writeFileSync(path, datasetFileText(file));
  return path;
}

function cli(...argv: string[]) {
  return spawnSync("node", ["--import", "tsx", "src/package/cli.ts", ...argv], { cwd: root, encoding: "utf-8" });
}

const small = (): DatasetFile => ({ version: "0.0.0-test", today: "2026-12-01", entities: smallWorld(), redirects: {} });

test("card --json answers from the --dataset file and exits 0", () => {
  const run = cli("card", CARD, "--dataset", dataset(small()), "--json");
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).id, CARD);
});

test("no arguments exits 2 with usage on stderr", () => {
  const run = cli();
  assert.equal(run.status, 2);
  assert.match(run.stderr, /Run open-points --help for usage\./);
});

test("an unknown id exits 1", () => {
  const run = cli("card", "us/cards/test-bank/nope", "--dataset", dataset(small()));
  assert.equal(run.status, 1);
  assert.match(run.stderr, /No entity "us\/cards\/test-bank\/nope"\./);
});

test("--version names the package and dataset versions", () => {
  const run = cli("--version", "--dataset", dataset(small()));
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^open-points \d+\.\d+\.\d+\S* \(data 0\.0\.0-test\)\n$/);
});

test("a dataset file that is missing exits 1", () => {
  const run = cli("card", CARD, "--dataset", join(tmpdir(), "op-cli-missing.json"));
  assert.equal(run.status, 1);
  assert.match(run.stderr, /op-cli-missing\.json/);
});

test("the real data answers for the Sapphire Reserve", () => {
  const path = dataset(readDatasetFile(root));
  const run = cli("card", "us/cards/chase/sapphire-reserve", "--dataset", path);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^Chase Sapphire Reserve$/m);
});

test("a dataset file that is malformed JSON, a directory or an empty object exits 1 with a sentence naming it", () => {
  const dir = mkdtempSync(join(tmpdir(), "op-cli-"));
  const bad = join(dir, "bad.json");
  const empty = join(dir, "empty.json");
  writeFileSync(bad, "{nope");
  writeFileSync(empty, "{}");
  for (const [path, reason] of [[bad, /not valid JSON/], [dir, /directory/], [empty, /missing version/]] as const) {
    const run = cli("card", CARD, "--dataset", path);
    assert.equal(run.status, 1, run.stderr);
    assert.ok(run.stderr.includes(path), run.stderr);
    assert.match(run.stderr, reason);
  }
});
