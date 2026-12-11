import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHistory } from "./history.js";

const entry = (overrides: Record<string, unknown> = {}) => ({
  card: "us/cards/test-bank/test-card",
  opened: "2025-01-15",
  closed: null,
  bonus_received: "2025-04-01",
  authorized_user: false,
  ...overrides,
});

const error = (value: unknown) => {
  const parsed = parseHistory(JSON.stringify(value));
  assert.ok("error" in parsed, "expected an error");
  return parsed.error;
};

test("a valid file parses", () => {
  const entries = [entry(), entry({ closed: "2026-01-01", bonus_received: "none" }), entry({ bonus_received: null })];
  assert.deepEqual(parseHistory(JSON.stringify(entries)), { entries });
});

test("a card given as an object passes", () => {
  const card = { issuer: "us/issuers/test-bank", segment: "business", reports_to_personal_credit: null };
  assert.deepEqual(parseHistory(JSON.stringify([entry({ card })])), { entries: [entry({ card })] });
});

test("text that is not JSON is an error", () => {
  const parsed = parseHistory("{nope");
  assert.ok("error" in parsed);
  assert.match(parsed.error, /JSON/);
});

test("a non-array is an error", () => {
  assert.match(error({ card: "x" }), /array/);
});

test("entry 2's bad opened names the entry and the field", () => {
  const message = error([entry(), entry({ opened: "2025-02-30" })]);
  assert.match(message, /entry 2/);
  assert.match(message, /opened/);
});

test("a bad bonus_received names the field", () => {
  assert.match(error([entry({ bonus_received: "yes" })]), /bonus_received/);
});

test("a bad closed, authorized_user or card names the field", () => {
  assert.match(error([entry({ closed: "June" })]), /closed/);
  assert.match(error([entry({ authorized_user: "no" })]), /authorized_user/);
  assert.match(error([entry({ card: 7 })]), /card/);
  assert.match(error([entry({ card: { issuer: "i", segment: "gold", reports_to_personal_credit: null } })]), /card/);
});

test("a missing field is an error naming it", () => {
  const { opened: _opened, ...rest } = entry();
  assert.match(error([rest]), /opened/);
});

test("an entry that is not an object is an error", () => {
  assert.match(error([entry(), 5]), /entry 2/);
});
