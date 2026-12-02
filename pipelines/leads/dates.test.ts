import { test } from "node:test";
import assert from "node:assert/strict";
import { statesDate } from "./dates.js";

test("a full date is found in the common written forms", () => {
  for (const text of ["Effective June 23, 2025 the fee", "on Jun. 23rd 2025,", "from 23 June 2025", "as of 6/23/2025", "starting 06/23/25", "2025-06-23"]) {
    assert.equal(statesDate(text, "2025-06-23"), true, text);
  }
});

test("a different day in the same month doesn't count", () => {
  assert.equal(statesDate("June 23, 2025", "2025-06-03"), false);
  assert.equal(statesDate("6/23/2025", "2025-06-03"), false);
});

test("a month-only date matches the month and year written out", () => {
  assert.equal(statesDate("The new fee arrives in June 2025 for applicants", "2025-06"), true);
  assert.equal(statesDate("The new fee arrives in July 2025", "2025-06"), false);
});
