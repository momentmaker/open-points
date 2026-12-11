import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOutputs } from "./build.js";
import { loadDataset } from "./dataset.js";
import { datasetFromFile } from "./dataset-file.js";
import { chartWorld, event, ruleState, smallWorld, source, timeline, tl, writeData } from "./test-fixtures.js";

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
  assert.deepEqual(entry, { country: "us", id: CARD, kind: "card", name: "Test Card", status: "active", verified: true });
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

const BLOG = source({ url: "https://blog.example/guide", type: "secondary", kind: "blog", quote: null });
const XA_ROUTE = "us/transfers/test-points/xa-miles";
const edge = (files: Map<string, string>, id: string) => readJson(files, "graph.json").transfers.find((t: { id: string }) => t.id === id);

test("graph.json marks a route sourced only from a blog unverified", () => {
  const world = smallWorld();
  tl(world, XA_ROUTE).initial.sources = [BLOG];
  assert.equal(edge(build(world), XA_ROUTE).verified, false);
});

test("current files and the index mark a route sourced only from a blog unverified", () => {
  const world = smallWorld();
  tl(world, XA_ROUTE).initial.sources = [BLOG];
  const files = build(world);
  assert.equal(readJson(files, `current/${XA_ROUTE}.json`).verified, false);
  assert.equal(readJson(files, "index.json").entities.find((e: { id: string }) => e.id === XA_ROUTE).verified, false);
});

test("graph.json marks a route from an official page verified", () => {
  assert.equal(edge(build(smallWorld()), XA_ROUTE).verified, true);
});

test("a route whose change in effect is sourced only from a blog is unverified", () => {
  const world = smallWorld();
  tl(world, XA_ROUTE).events = [event("devalued", "2024-06-01", [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 2, to: 1 } }], { sources: [BLOG] })];
  assert.equal(edge(build(world), XA_ROUTE).verified, false);
});

test("a blog-only change that isn't in effect yet leaves the route verified", () => {
  const world = smallWorld();
  tl(world, XA_ROUTE).events = [event("later", "2027-06-01", [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 2, to: 1 } }], { sources: [BLOG] })];
  assert.equal(edge(build(world), XA_ROUTE).verified, true);
});

test("programs, carriers and alliances in graph.json say whether they are verified", () => {
  const world = smallWorld();
  tl(world, "global/carriers/xb").initial.sources = [BLOG];
  const graph = readJson(build(world), "graph.json");
  assert.equal(graph.programs.find((p: { id: string }) => p.id === "global/programs/xa-miles").verified, true);
  assert.equal(graph.carriers.find((c: { id: string }) => c.id === "global/carriers/xb").verified, false);
  assert.equal(graph.alliances[0].verified, true);
});

test("graph.json edges carry card-specific ratios", () => {
  const world = smallWorld();
  tl(world, XA_ROUTE).initial.state.ratio_by_card = { [CARD]: { from: 1, to: 2 } };
  assert.deepEqual(edge(build(world), XA_ROUTE).ratio_by_card, { [CARD]: { from: 1, to: 2 } });
  assert.equal(edge(build(smallWorld()), XA_ROUTE).ratio_by_card, null);
});

test("rules appear in the index and current files with verified", () => {
  const world = smallWorld();
  world["us/rules/test-bank/five-24"] = timeline("rule", "us/rules/test-bank/five-24", ruleState());
  const files = build(world);
  assert.equal(readJson(files, "current/us/rules/test-bank/five-24.json").verified, true);
  assert.equal(readJson(files, "index.json").entities.find((e: { id: string }) => e.id === "us/rules/test-bank/five-24").kind, "rule");
});

test("charts are indexed under their program's name, with verified, and airports are copied", () => {
  const files = build(chartWorld(), "2026-12-08");
  const index = readJson(files, "index.json").entities as { id: string; name: string | null; verified?: boolean }[];
  const chart = index.find((e) => e.id === "global/award-charts/xa-miles");
  assert.equal(chart?.name, "Test Air Miles award chart");
  assert.equal(chart?.verified, true);
  assert.equal(index.find((e) => e.id === "global/hotel-charts/hotel-points")?.name, "Hotel Points award chart");
  assert.equal(index.find((e) => e.id === "global/geo/airports")?.name, "Airports");
  assert.ok(files.has("current/global/award-charts/xa-miles.json"));
  assert.ok(files.has("current/global/geo/airports.json"));
});

test("with extra, dataset.json holds every entity unchanged", async () => {
  const { dataset } = loadDataset(writeData(smallWorld()));
  const files = buildOutputs(dataset, "2026-11-30", { version: "1.2.3", redirects: { "us/cards/old": CARD } });
  const text = files.get("dataset.json");
  assert.ok(text);
  const back = datasetFromFile(JSON.parse(text));
  assert.equal(back.entities.size, dataset.entities.size);
  for (const [id, entity] of dataset.entities) assert.deepEqual(back.entities.get(id)?.json, entity.json);
  assert.equal(JSON.parse(text).version, "1.2.3");
});

test("without extra there is no dataset.json", () => {
  assert.equal(build(smallWorld()).has("dataset.json"), false);
});
