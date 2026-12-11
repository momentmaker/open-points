import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readDatasetFile } from "../dataset.js";
import type { DatasetFile } from "../dataset-file.js";
import { cardState, chartWorld, event, ruleState, smallWorld, timeline, transferState } from "../test-fixtures.js";
import { createOpenPoints } from "./open-points.js";

const CARD = "us/cards/test-bank/test-card";
const OLD_CARD = "us/cards/test-bank/old-card";
const TODAY = () => "2026-06-15";

function file(entities: Record<string, unknown> = smallWorld(), redirects: Record<string, string> = {}): DatasetFile {
  return { version: "0.0.0-test", today: "2026-12-01", entities, redirects };
}

function worldWithCard(events: unknown[]): Record<string, unknown> {
  return { ...smallWorld(), [CARD]: timeline("card", CARD, cardState(), events) };
}

const annualFee = (state: unknown) => (state as { annual_fee: { amount: number } }).annual_fee.amount;

test("an unknown id gives null", () => {
  const op = createOpenPoints(file(), { today: TODAY });
  assert.equal(op.entity("us/cards/test-bank/nope"), null);
  assert.equal(op.card("us/cards/test-bank/nope"), null);
});

test("a card is found with its state, verification, date and audience", () => {
  const found = createOpenPoints(file(), { today: TODAY }).card(CARD);
  assert.equal(found?.id, CARD);
  assert.equal(found?.kind, "card");
  assert.equal(found?.state?.name.en, "Test Card");
  assert.equal(found?.verified, true);
  assert.equal(found?.asOf, "2026-06-15");
  assert.equal(found?.audience, "new");
  assert.deepEqual(found?.uncertain, []);
  assert.equal(found && "movedFrom" in found, false);
});

test("a date before the initial state gives a found record with a null state", () => {
  const found = createOpenPoints(file(), { asOf: "2019-06-01" }).card(CARD);
  assert.equal(found?.id, CARD);
  assert.equal(found?.state, null);
  assert.equal(found?.verified, false);
});

test("a redirected id answers for its target and says where it moved from", () => {
  const found = createOpenPoints(file(smallWorld(), { [OLD_CARD]: CARD }), { today: TODAY }).card(OLD_CARD);
  assert.equal(found?.id, CARD);
  assert.equal(found?.movedFrom, OLD_CARD);
  assert.equal(found?.state?.name.en, "Test Card");
});

test("card() on a program throws, naming its real kind", () => {
  const op = createOpenPoints(file(), { today: TODAY });
  assert.throws(() => op.card("us/programs/test-points"), /us\/programs\/test-points is a program, not a card/);
  assert.throws(() => op.program(CARD), /is a card, not a program/);
});

test("asOf returns a new view and leaves the original alone", () => {
  const op = createOpenPoints(file(), { today: TODAY });
  const earlier = op.asOf("2025-01-01");
  assert.equal(earlier.asOfDate, "2025-01-01");
  assert.equal(op.asOfDate, "2026-06-15");
  assert.equal(earlier.audience, "new");
  assert.equal(earlier.version, "0.0.0-test");
});

test("a date that isn't real throws, naming it", () => {
  const op = createOpenPoints(file(), { today: TODAY });
  assert.throws(() => op.asOf("2026-02-30"), /"2026-02-30" is not a real YYYY-MM-DD date/);
  assert.throws(() => createOpenPoints(file(), { asOf: "2026-13-01" }), /"2026-13-01" is not a real YYYY-MM-DD date/);
});

test("the default date comes from today()", () => {
  assert.equal(createOpenPoints(file(), { today: TODAY }).asOfDate, "2026-06-15");
});

test("the existing audience sees an existing-only event that new applicants don't", () => {
  const world = worldWithCard([event("fee-up", "2025-01-01", [{ op: "set", path: "/annual_fee/amount", from: 9500, to: 12500 }], { audience: "existing" })]);
  const op = createOpenPoints(file(world), { today: TODAY });
  assert.equal(annualFee(op.card(CARD)?.state), 9500);
  const existing = op.asOf("2026-06-15", { audience: "existing" });
  assert.equal(existing.audience, "existing");
  assert.equal(annualFee(existing.card(CARD)?.state), 12500);
});

test("changing a returned state doesn't change the next answer", () => {
  const op = createOpenPoints(file(), { today: TODAY });
  const card = op.card(CARD)!;
  (card.state as { annual_fee: { amount: number } }).annual_fee.amount = 1;
  assert.equal(annualFee(op.card(CARD)?.state), 9500);

  const categories = op.entity("global/taxonomy/categories")!;
  assert.equal(categories.kind, "categories");
  assert.deepEqual(categories.uncertain, []);
  assert.equal(categories.verified, false);
  (categories.state as { categories: Record<string, unknown> }).categories.dining = "changed";
  assert.deepEqual((op.entity("global/taxonomy/categories")!.state as { categories: Record<string, unknown> }).categories.dining, { name: { en: "Dining" } });
});

test("an event whose window spans the view date puts its paths in uncertain", () => {
  const window = { not_before: "2026-06-01", not_after: "2026-06-30" };
  const world = worldWithCard([event("fee-up", window, [{ op: "set", path: "/annual_fee/amount", from: 9500, to: 12500 }])]);
  const found = createOpenPoints(file(world), { today: TODAY }).card(CARD);
  assert.deepEqual(found?.uncertain, ["/annual_fee/amount"]);
  assert.equal(annualFee(found?.state), 9500);
});

test("a replay error throws with the entity id", () => {
  const world = worldWithCard([event("bad", "2025-01-01", [{ op: "set", path: "/annual_fee/amount", from: 1, to: 2 }])]);
  assert.throws(() => createOpenPoints(file(world), { today: TODAY }).card(CARD), new RegExp(`^Error: ${CARD}: `));
});

test("routes follow redirects for the program, the carrier and the cards held", () => {
  const redirects = { "us/programs/old-points": "us/programs/test-points", "global/carriers/old-xa": "global/carriers/xa", [OLD_CARD]: CARD };
  const transfer = "us/transfers/test-points/xa-miles";
  const forCard = transferState("us/programs/test-points", "global/programs/xa-miles", { requires_any_card: [CARD] });
  const op = createOpenPoints(file({ ...smallWorld(), [transfer]: timeline("transfer", transfer, forCard) }, redirects), { today: TODAY });
  const direct = op.routes("us/programs/test-points", "global/carriers/xa", { holding: [CARD] });
  assert.ok(direct.length > 0);
  assert.deepEqual(op.routes("us/programs/old-points", "global/carriers/old-xa", { holding: [OLD_CARD] }), direct);
});

test("awardPrice follows a redirected program", () => {
  const op = createOpenPoints(file(chartWorld(), { "global/programs/old-miles": "global/programs/xa-miles" }), { today: TODAY });
  const request = { from: "JFK", to: "NRT", cabin: "business" as const, carrier: "global/carriers/xb" };
  const direct = op.awardPrice({ ...request, program: "global/programs/xa-miles" });
  assert.equal(direct.status, "priced");
  assert.deepEqual(op.awardPrice({ ...request, program: "global/programs/old-miles" }), direct);
});

test("eligibility follows a redirected card, in the question and in the history", () => {
  const world = { ...smallWorld(), "us/rules/test-bank/five-24": timeline("rule", "us/rules/test-bank/five-24", ruleState()) };
  const op = createOpenPoints(file(world, { [OLD_CARD]: CARD }), { today: TODAY });
  const entry = { opened: "2026-01-01", closed: null, bonus_received: null, authorized_user: false };
  const direct = op.eligibility(CARD, [{ ...entry, card: CARD }]);
  assert.deepEqual(op.eligibility(OLD_CARD, [{ ...entry, card: OLD_CARD }]), direct);
});

test("list gives the ids of a kind, sorted, with names", () => {
  const op = createOpenPoints(file(), { today: TODAY });
  assert.deepEqual(op.list("carrier"), [
    { id: "global/carriers/xa", name: "Carrier XA" },
    { id: "global/carriers/xb", name: "Carrier XB" },
    { id: "global/carriers/xc", name: "Carrier XC" },
  ]);
});

test("the real dataset answers for the Sapphire Reserve, finds it by name and lists changes", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const op = createOpenPoints(readDatasetFile(root), { today: () => "2026-12-10" });
  assert.notEqual(op.card("us/cards/chase/sapphire-reserve")?.state, null);
  assert.equal(op.search("sapphire reserve")[0]?.id, "us/cards/chase/sapphire-reserve");
  assert.equal(op.changes({ limit: 5 }).length, 5);
});

test("list throws for the kinds without names, before looking at the data", () => {
  const op = createOpenPoints(file({}), { today: TODAY });
  for (const kind of ["categories", "airports", "transfer-bonus"]) {
    assert.throws(() => op.list(kind as never), new RegExp(`^Error: list\\(\\) has no names for "${kind}"$`));
  }
  assert.deepEqual(op.list("card"), []);
});

test("an audience other than new or existing throws, naming it", () => {
  const message = /^Error: audience must be "new" or "existing", got "Existing"$/;
  assert.throws(() => createOpenPoints(file(), { today: TODAY, audience: "Existing" as never }), message);
  assert.throws(() => createOpenPoints(file(), { today: TODAY }).asOf("2026-06-15", { audience: "Existing" as never }), message);
});

test("search and changes need a positive whole-number limit", () => {
  const op = createOpenPoints(file(), { today: TODAY });
  for (const limit of [0, -1, 1.5]) {
    const message = new RegExp(`^Error: limit must be a positive whole number, got ${limit}$`);
    assert.throws(() => op.search("test", { limit }), message);
    assert.throws(() => op.changes({ limit }), message);
  }
  assert.equal(op.search("test", { limit: 1 }).length, 1);
});
