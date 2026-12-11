import { test } from "node:test";
import assert from "node:assert/strict";
import { isValidFullDate, realDate, toWindow } from "./dates.js";

test("a full date is a one-day window", () => {
  assert.deepEqual(toWindow("2020-01-12"), { start: "2020-01-12", end: "2020-01-12" });
});

test("a month covers every day of that month", () => {
  assert.deepEqual(toWindow("2020-01"), { start: "2020-01-01", end: "2020-01-31" });
});

test("February of a leap year ends on the 29th", () => {
  assert.deepEqual(toWindow("2024-02"), { start: "2024-02-01", end: "2024-02-29" });
});

test("February of a common year ends on the 28th", () => {
  assert.deepEqual(toWindow("2023-02"), { start: "2023-02-01", end: "2023-02-28" });
});

test("a year covers January 1 to December 31", () => {
  assert.deepEqual(toWindow("2018"), { start: "2018-01-01", end: "2018-12-31" });
});

test("an explicit window passes through", () => {
  assert.deepEqual(toWindow({ not_before: "2019-12-01", not_after: "2020-02-15" }), {
    start: "2019-12-01",
    end: "2020-02-15",
  });
});

test("a window that ends before it starts is rejected", () => {
  assert.throws(() => toWindow({ not_before: "2020-02-01", not_after: "2020-01-01" }), /not_before is after not_after/);
});

test("an impossible calendar date is rejected", () => {
  assert.equal(isValidFullDate("2023-02-30"), false);
  assert.throws(() => toWindow("2023-02-30"), /Invalid date "2023-02-30"/);
});

test("month 13 is rejected", () => {
  assert.throws(() => toWindow("2020-13"), /Invalid date "2020-13"/);
});

test("realDate returns a real date and throws on one that isn't, naming it", () => {
  assert.equal(realDate("2024-02-29"), "2024-02-29");
  assert.throws(() => realDate("2023-02-29"), /^Error: "2023-02-29" is not a real YYYY-MM-DD date$/);
});
