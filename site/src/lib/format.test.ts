import { test } from "node:test";
import assert from "node:assert/strict";
import { daysUntil, money, monthDay, points, pointsShort, date } from "./format.js";

test("money formats cents as whole dollars and says when it's unknown", () => {
  assert.equal(money(79500), "$795");
  assert.equal(money(600000), "$6,000");
  assert.equal(money(9950), "$99.50");
  assert.equal(money(null), "Not recorded");
});

test("points and short points", () => {
  assert.equal(points(125000), "125,000");
  assert.equal(pointsShort(125000), "125K");
  assert.equal(pointsShort(1500), "1.5K");
  assert.equal(pointsShort(900), "900");
});

test("dates read the US way, in UTC", () => {
  assert.equal(date("2026-12-09"), "Dec 9, 2026");
  assert.equal(monthDay("2027-01-13"), "Jan 13");
  assert.equal(daysUntil("2026-12-09", "2026-12-16"), 7);
});
