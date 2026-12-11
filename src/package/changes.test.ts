import { test } from "node:test";
import assert from "node:assert/strict";
import { datasetFromFile } from "../dataset-file.js";
import { cardState, event, smallWorld, timeline } from "../test-fixtures.js";
import { changeItems } from "./changes.js";

const CARD = "us/cards/test-bank/test-card";
const TODAY = "2026-06-15";

function dataset() {
  const fee = (key: string, date: string, from: number, to: number) => event(key, date, [{ op: "set", path: "/annual_fee/amount", from, to }]);
  const events = [fee("fee-1", "2025-03-01", 9500, 12500), fee("fee-2", "2026-02-01", 12500, 15000), fee("fee-3", "2027-01-01", 15000, 17500)];
  const entities = { ...smallWorld(), [CARD]: timeline("card", CARD, cardState(), events) };
  return datasetFromFile({ version: "0.0.0-test", today: "2026-12-01", entities, redirects: {} });
}

test("changes that have happened come newest first, with the card's name and the change's words", () => {
  const items = changeItems(dataset(), TODAY, {});
  assert.deepEqual(items.map((i) => i.date), ["2026-02-01", "2025-03-01"]);
  assert.equal(items[0]?.id, CARD);
  assert.equal(items[0]?.name, "Test Card");
  assert.equal(items[0]?.kind, "fee");
  assert.equal(items[0]?.audience, "all");
  assert.match(items[0]?.text ?? "", /Test Card/);
});

test("since keeps changes on or after that date", () => {
  assert.deepEqual(changeItems(dataset(), TODAY, { since: "2026-02-01" }).map((i) => i.date), ["2026-02-01"]);
});

test("a since that isn't a real date throws, naming it", () => {
  assert.throws(() => changeItems(dataset(), TODAY, { since: "2026-02-30" }), /"2026-02-30" is not a real YYYY-MM-DD date/);
});

test("limit caps the list", () => {
  assert.equal(changeItems(dataset(), TODAY, { limit: 1 }).length, 1);
});

test("each url is the entity's op.iexj.com page", () => {
  assert.equal(changeItems(dataset(), TODAY, {})[0]?.url, "https://op.iexj.com/cards/test-bank/test-card/");
});
