import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDataset } from "./dataset.js";
import { convert, routes, type Hop } from "./routes.js";
import { event, smallWorld, timeline, tl, transferState, writeData } from "./test-fixtures.js";

const POINTS = "us/programs/test-points";

function load(world: Record<string, unknown>) {
  return loadDataset(writeData(world)).dataset;
}

function paths(found: { hops: Hop[]; bookWith: string }[]): string[] {
  return found.map((r) => `${r.hops.map((h) => h.transfer).join(" > ")} => ${r.bookWith}`);
}

function hop(state: Record<string, unknown>): Hop {
  return { transfer: "test", ...(state as Omit<Hop, "transfer">) };
}

test("finds direct and two-hop routes to the operating carrier, shortest first", () => {
  assert.deepEqual(paths(routes(load(smallWorld()), POINTS, "global/carriers/xa")), [
    "us/transfers/test-points/xa-miles => global/programs/xa-miles",
    "us/transfers/test-points/hotel-points > global/transfers/hotel-points/xa-miles => global/programs/xa-miles",
  ]);
});

test("an alliance partner is bookable through an alliance member's program", () => {
  const found = routes(load(smallWorld()), POINTS, "global/carriers/xb");
  assert.equal(found.length, 2);
  assert.ok(found.every((r) => r.bookWith === "global/programs/xa-miles"));
});

test("an excluded alliance partner is not bookable", () => {
  const world = smallWorld();
  tl(world, "global/programs/xa-miles").initial.state.bookable.exclude = { xb: { note: null } };
  assert.deepEqual(routes(load(world), POINTS, "global/carriers/xb"), []);
});

test("a listed non-alliance partner is bookable", () => {
  const world = smallWorld();
  tl(world, "global/programs/xa-miles").initial.state.bookable.include = { xc: { note: null } };
  assert.equal(routes(load(world), POINTS, "global/carriers/xc").length, 2);
});

test("transfer cycles terminate without revisiting a program", () => {
  const world = smallWorld();
  world["global/transfers/xa-miles/hotel-points"] = timeline(
    "transfer",
    "global/transfers/xa-miles/hotel-points",
    transferState("global/programs/xa-miles", "global/programs/hotel-points"),
  );
  const found = routes(load(world), POINTS, "global/carriers/xa");
  assert.equal(found.length, 2);
  for (const route of found) {
    const visited = [POINTS, ...route.hops.map((h) => h.to)];
    assert.equal(new Set(visited).size, visited.length);
  }
});

test("holding filters out transfers that need a card you don't have", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").initial.state.requires_any_card = ["us/cards/test-bank/premium-card"];
  const dataset = load(world);
  const withoutCard = routes(dataset, POINTS, "global/carriers/xa", { holding: ["us/cards/test-bank/test-card"] });
  assert.deepEqual(paths(withoutCard), [
    "us/transfers/test-points/hotel-points > global/transfers/hotel-points/xa-miles => global/programs/xa-miles",
  ]);
  const unfiltered = routes(dataset, POINTS, "global/carriers/xa");
  assert.deepEqual(unfiltered[0].hops[0].requires_any_card, ["us/cards/test-bank/premium-card"]);
});

test("holding leaves out a transfer whose card rule isn't recorded; without holding it stays", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").initial.state.requires_any_card = null;
  const dataset = load(world);
  assert.deepEqual(paths(routes(dataset, POINTS, "global/carriers/xa", { holding: ["us/cards/test-bank/test-card"] })), [
    "us/transfers/test-points/hotel-points > global/transfers/hotel-points/xa-miles => global/programs/xa-miles",
  ]);
  assert.equal(routes(dataset, POINTS, "global/carriers/xa").length, 2);
});

test("asOf uses the transfers that were active on that date", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").events = [
    event("ended", "2024-06-01", [{ op: "set", path: "/status", from: "active", to: "ended" }]),
  ];
  const dataset = load(world);
  assert.equal(routes(dataset, POINTS, "global/carriers/xa", { asOf: "2023-01-01" }).length, 2);
  assert.equal(routes(dataset, POINTS, "global/carriers/xa", { asOf: "2025-01-01" }).length, 1);
});

test("an announced transfer isn't a route until the event that makes it active", () => {
  const world = smallWorld();
  const announced = tl(world, "us/transfers/test-points/xa-miles");
  announced.initial.state.status = "announced";
  announced.events = [event("starts", "2025-06-01", [{ op: "set", path: "/status", from: "announced", to: "active" }])];
  const dataset = load(world);
  assert.equal(routes(dataset, POINTS, "global/carriers/xa", { asOf: "2025-01-01" }).length, 1);
  assert.equal(routes(dataset, POINTS, "global/carriers/xa", { asOf: "2025-06-01" }).length, 2);
});

test("an unknown program is an error, not an empty result", () => {
  assert.throws(() => routes(load(smallWorld()), "us/programs/nope", "global/carriers/xa"), /Unknown program "us\/programs\/nope"/);
});

test("convert applies a block bonus", () => {
  const hotel = hop(transferState("a", "b", { ratio: { from: 3, to: 1 }, block_bonus: { every: 60000, bonus: 5000 } }));
  assert.equal(convert(60000, [hotel]), 25000);
});

test("convert rounds down to the transfer increment", () => {
  assert.equal(convert(1500, [hop(transferState("a", "b", { increment: 1000 }))]), 1000);
});

test("convert returns zero below the minimum", () => {
  assert.equal(convert(4000, [hop(transferState("a", "b", { minimum: 5000 }))]), 0);
});

test("convert chains hops", () => {
  const toHotel = hop(transferState("a", "b", { ratio: { from: 1, to: 2 } }));
  const toAir = hop(transferState("b", "c", { ratio: { from: 3, to: 1 }, block_bonus: { every: 60000, bonus: 5000 } }));
  assert.equal(convert(30000, [toHotel, toAir]), 25000);
});

test("convert is unknown when any hop's ratio is unknown", () => {
  const known = hop(transferState("a", "b"));
  const unknown = hop(transferState("b", "c", { ratio: null }));
  assert.equal(convert(1000, [known, unknown]), null);
});

test("routes still lists a transfer whose ratio is unknown", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").initial.state.ratio = null;
  assert.equal(routes(load(world), POINTS, "global/carriers/xa").length, 2);
});

const SAPPHIRE_RESERVE = "us/cards/chase/sapphire-reserve";
const hyatt = () => hop(transferState("a", "b", { ratio: { from: 4, to: 3 }, ratio_by_card: { [SAPPHIRE_RESERVE]: { from: 1, to: 1 } } }));

test("a holder of a card with its own ratio converts at that ratio", () => {
  assert.equal(convert(4000, [hyatt()], [SAPPHIRE_RESERVE]), 4000);
});

test("anyone else converts at the route's ratio", () => {
  assert.equal(convert(4000, [hyatt()]), 3000);
  assert.equal(convert(4000, [hyatt()], ["us/cards/chase/sapphire-preferred"]), 3000);
});

test("a holder of several cards with their own ratios converts at the best one", () => {
  const twoCards = hop(transferState("a", "b", { ratio: { from: 4, to: 3 }, ratio_by_card: { [SAPPHIRE_RESERVE]: { from: 1, to: 1 }, "us/cards/chase/ink-business-preferred": { from: 5, to: 4 } } }));
  assert.equal(convert(4000, [twoCards], ["us/cards/chase/ink-business-preferred", SAPPHIRE_RESERVE]), 4000);
});

test("routes for a holder carry the holder's ratio, so converting needs no second list of cards", () => {
  const world = smallWorld();
  const card = "us/cards/test-bank/test-card";
  tl(world, "us/transfers/test-points/xa-miles").initial.state.ratio_by_card = { [card]: { from: 1, to: 2 } };
  const dataset = load(world);
  const direct = (found: { hops: Hop[] }[]) => found.find((r) => r.hops.length === 1 && r.hops[0].transfer === "us/transfers/test-points/xa-miles");
  const forHolder = direct(routes(dataset, POINTS, "global/carriers/xa", { holding: [card] }));
  assert.equal(convert(1000, forHolder?.hops ?? []), 2000);
  const forAnyone = direct(routes(dataset, POINTS, "global/carriers/xa"));
  assert.equal(convert(1000, forAnyone?.hops ?? []), 1000);
});
