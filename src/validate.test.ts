import { test } from "node:test";
import assert from "node:assert/strict";
import { event, smallWorld, tl, writeData } from "./test-fixtures.js";
import { validate } from "./validate.js";

const CARD = "us/cards/test-bank/test-card";

function messages(world: Record<string, unknown>, raw: Record<string, string> = {}): string {
  return validate(writeData(world, raw))
    .map((i) => `${i.file}: ${i.message}`)
    .join("\n");
}

test("the small world validates cleanly", () => {
  assert.deepEqual(validate(writeData(smallWorld())), []);
});

test("a file that is not in canonical format is reported", () => {
  const world = smallWorld();
  const text = JSON.stringify(world["global/carriers/xb"]);
  delete world["global/carriers/xb"];
  assert.match(messages(world, { "global/carriers/xb.json": text }), /xb\.json: not in canonical format/);
});

test("a schema problem is reported with its location", () => {
  const world = smallWorld();
  delete tl(world, CARD).initial.state.network;
  assert.match(messages(world), /schema: \/initial\/state must have required property 'network'/);
});

test("a missing history event is reported with the event key", () => {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("fee-up", "2021-01-01", [{ op: "set", path: "/annual_fee/amount", from: 55000, to: 79500 }]),
  ];
  assert.match(messages(world), /replay \(new\): event "fee-up": .*an earlier event may be missing/);
});

test("a state that becomes invalid after replay is reported", () => {
  const world = smallWorld();
  tl(world, CARD).events = [event("bad", "2021-01-01", [{ op: "set", path: "/network", from: "visa", to: "unknown-network" }])];
  assert.match(messages(world), /state after replay \(new\): \/network/);
});

test("integrity problems are included", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.issuer = "us/issuers/nobody";
  assert.match(messages(world), /no such issuer/);
});

test("a schema-invalid file is reported without crashing later checks", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.earn = "oops";
  const issues = validate(writeData(world));
  assert.ok(issues.some((i) => i.file === "data/us/cards/test-bank/test-card.json" && i.message.startsWith("schema:")));
});

test("a missing data directory is reported", () => {
  assert.deepEqual(validate("/nonexistent/open-points/data"), [
    { file: "/nonexistent/open-points/data", message: "data directory not found" },
  ]);
});
