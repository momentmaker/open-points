import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadDataset, readDatasetFile, stateOf } from "./dataset.js";
import { smallWorld, writeData } from "./test-fixtures.js";

test("ids come from file paths and kinds come from folders", () => {
  const { dataset, issues } = loadDataset(writeData(smallWorld()));
  assert.deepEqual(issues, []);
  assert.equal(dataset.entities.get("us/cards/test-bank/test-card")?.kind, "card");
  assert.equal(dataset.entities.get("global/transfers/hotel-points/xa-miles")?.kind, "transfer");
  assert.equal(dataset.entities.get("us/cards/test-bank/test-card")?.file, "data/us/cards/test-bank/test-card.json");
});

test("a file with invalid JSON is reported by name and the rest still load", () => {
  const world = smallWorld();
  const { dataset, issues } = loadDataset(writeData(world, { "us/cards/test-bank/broken.json": "{ nope" }));
  assert.equal(issues.length, 1);
  assert.equal(issues[0].file, "data/us/cards/test-bank/broken.json");
  assert.match(issues[0].message, /invalid JSON/);
  assert.equal(dataset.entities.size, Object.keys(world).length);
});

test("a file outside a known folder is reported", () => {
  const { issues } = loadDataset(writeData(smallWorld(), { "us/widgets/thing.json": "{}" }));
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /cannot tell what kind of entity/);
});

test("stateOf replays timelines and returns records unchanged", () => {
  const { dataset } = loadDataset(writeData(smallWorld()));
  const card = dataset.entities.get("us/cards/test-bank/test-card")!;
  assert.equal(stateOf(card)?.network, "visa");
  assert.equal(stateOf(card, { asOf: "2019-06-01" }), null);
  const categories = dataset.entities.get("global/taxonomy/categories")!;
  assert.ok(stateOf(categories)?.categories);
});

test("the real dataset file has every data file and the package version", () => {
  const root = join(import.meta.dirname, "..");
  const count = readdirSync(join(root, "data"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".json")).length;
  const file = readDatasetFile(root);
  assert.equal(Object.keys(file.entities).length, count);
  assert.equal(file.version, JSON.parse(readFileSync(join(root, "package.json"), "utf-8")).version);
});
