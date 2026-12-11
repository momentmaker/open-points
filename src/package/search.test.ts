import { test } from "node:test";
import assert from "node:assert/strict";
import { datasetFromFile } from "../dataset-file.js";
import { cardState, event, smallWorld, timeline } from "../test-fixtures.js";
import { searchEntities } from "./search.js";

const TODAY = "2026-06-15";
const HOTEL_CARD = "us/cards/test-bank/hotel-card";

function dataset() {
  const entities = { ...smallWorld(), [HOTEL_CARD]: timeline("card", HOTEL_CARD, cardState({ name: { en: "Hotel Points Card" } })) };
  return datasetFromFile({ version: "0.0.0-test", today: "2026-12-01", entities, redirects: {} });
}

const ids = (text: string, limit = 10) => searchEntities(dataset(), TODAY, text, limit).map((r) => r.id);

test("an exact name ranks before a page whose name only starts with it", () => {
  assert.deepEqual(ids("Hotel Points").slice(0, 2), ["global/programs/hotel-points", HOTEL_CARD]);
});

test("a result has its id, kind and English name", () => {
  assert.deepEqual(searchEntities(dataset(), TODAY, "hotel points", 1), [{ id: "global/programs/hotel-points", kind: "program", name: "Hotel Points" }]);
});

test("a carrier's IATA code finds the carrier", () => {
  assert.equal(ids("XA")[0], "global/carriers/xa");
});

test("a prefix hit ranks before a substring hit", () => {
  const found = ids("xa");
  assert.ok(found.includes("global/programs/xa-miles"));
  assert.ok(found.includes("global/carriers/xa"));
  assert.ok(found.indexOf("global/programs/xa-miles") < found.indexOf("global/carriers/xa"));
});

test("no more than limit results come back", () => {
  assert.ok(ids("test").length > 2);
  assert.equal(ids("test", 2).length, 2);
});

test("an empty query gives nothing", () => {
  assert.deepEqual(ids(""), []);
  assert.deepEqual(ids("  ®  "), []);
});

test("searching on one date, then another, then the first again answers for each date", () => {
  const rename = event("rename", "2026-09-01", [{ op: "set", path: "/name/en", from: "Hotel Points Card", to: "Lodging Card" }]);
  const entities = { ...smallWorld(), [HOTEL_CARD]: timeline("card", HOTEL_CARD, cardState({ name: { en: "Hotel Points Card" } }), [rename]) };
  const data = datasetFromFile({ version: "0.0.0-test", today: "2026-12-01", entities, redirects: {} });
  const nameOn = (date: string) => searchEntities(data, date, "card", 10).find((result) => result.id === HOTEL_CARD)?.name;
  assert.equal(nameOn("2026-06-15"), "Test Bank Hotel Points Card");
  assert.equal(nameOn("2026-10-01"), "Test Bank Lodging Card");
  assert.equal(nameOn("2026-06-15"), "Test Bank Hotel Points Card");
});
