import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOutputs } from "./build.js";
import { loadDataset } from "./dataset.js";
import { event, smallWorld, tl, writeData } from "./test-fixtures.js";

const CARD = "us/cards/test-bank/test-card";

function build(world: Record<string, unknown>, today = "2026-11-30") {
  return buildOutputs(loadDataset(writeData(world)).dataset, today);
}

function readJson(files: Map<string, string>, path: string) {
  const text = files.get(path);
  assert.ok(text, `missing ${path}`);
  return JSON.parse(text);
}

test("current files hold each entity's state as of the build date", () => {
  const card = readJson(build(smallWorld()), `current/${CARD}.json`);
  assert.equal(card.as_of, "2026-11-30");
  assert.equal(card.state.network, "visa");
});

test("entities that were not known yet on the build date are left out", () => {
  const files = build(smallWorld(), "2019-06-01");
  assert.equal(files.has(`current/${CARD}.json`), false);
  assert.ok(readJson(files, "index.json").entities.every((e: { id: string }) => e.id !== CARD));
});

test("the index lists kind, country, English name and status", () => {
  const entry = readJson(build(smallWorld()), "index.json").entities.find((e: { id: string }) => e.id === CARD);
  assert.deepEqual(entry, { country: "us", id: CARD, kind: "card", name: "Test Card", status: "active" });
});

test("the graph lists only transfers that are active on the build date", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").events = [
    event("ended", "2024-06-01", [{ op: "set", path: "/status", from: "active", to: "ended" }]),
  ];
  const ids = readJson(build(world), "graph.json").transfers.map((t: { id: string }) => t.id);
  assert.equal(ids.includes("us/transfers/test-points/xa-miles"), false);
  assert.equal(ids.includes("us/transfers/test-points/hotel-points"), true);
});

test("alliance members are expanded to carrier ids", () => {
  const graph = readJson(build(smallWorld()), "graph.json");
  assert.deepEqual(graph.alliances[0].members, ["global/carriers/xa", "global/carriers/xb"]);
});

test("the build is deterministic", () => {
  assert.deepEqual([...build(smallWorld())], [...build(smallWorld())]);
});
