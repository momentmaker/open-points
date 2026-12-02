import { test } from "node:test";
import assert from "node:assert/strict";
import { triageMessage } from "./triage.js";

const INPUT = { name: "Gold Card", url: "https://x/gold", diff: { removed: ["Annual Fee $325"], added: ["Annual Fee $350"] }, state: { annual_fee: { amount: 32500 } } };

test("the triage message carries the card, the diff and the current state", () => {
  const message = triageMessage(INPUT);
  assert.match(message, /Card: Gold Card/);
  assert.match(message, /- Annual Fee \$325\n\+ Annual Fee \$350/);
  assert.match(message, /"amount":32500/);
});

test("a very long diff is cut to 200 lines each way", () => {
  const long = { ...INPUT, diff: { removed: Array.from({ length: 500 }, (_, i) => `old ${i}`), added: [] } };
  const message = triageMessage(long);
  assert.match(message, /old 199\n/);
  assert.doesNotMatch(message, /old 200\n/);
  assert.match(message, /300 more removed lines/);
});
