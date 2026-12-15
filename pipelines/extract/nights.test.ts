import { test } from "node:test";
import assert from "node:assert/strict";
import { nightCount } from "./nights.js";

test("a count before the free nights is the number of nights", () => {
  assert.equal(nightCount("4 free nights at any Category 1-4 Hyatt hotel"), 4);
  assert.equal(nightCount("Earn 3 Free Night Awards (each worth up to 50,000 points)"), 3);
  assert.equal(nightCount("2 Hyatt Free Nights (Category 1~4)"), 2);
  assert.equal(nightCount("3 × Free Night Awards"), 3);
});

test("a count written as a word is read", () => {
  assert.equal(nightCount("Earn two free nights"), 2);
});

test("free nights without a count are one", () => {
  assert.equal(nightCount("Free Night Reward"), 1);
  assert.equal(nightCount("a Free Night Award"), 1);
});

test("the hotel category's numbers aren't a count", () => {
  assert.equal(nightCount("Free night at a Category 1-4 hotel"), 1);
});

test("a certificate that isn't a free night has no count", () => {
  assert.equal(nightCount("$99 Companion Fare (plus taxes and fees from $23)"), null);
});
