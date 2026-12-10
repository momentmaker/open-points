import { test } from "node:test";
import assert from "node:assert/strict";
import { dateWindow, daysUntil, money, monthDay, monthDayWindow, percentChange, points, pointsShort, date } from "./format.js";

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

test("a date window reads as one range, shortest form first", () => {
  assert.equal(dateWindow("2026-12-01", "2026-12-31"), "Dec 1–31, 2026");
  assert.equal(dateWindow("2026-11-15", "2026-12-31"), "Nov 15 – Dec 31, 2026");
  assert.equal(dateWindow("2025-12-15", "2026-01-15"), "Dec 15, 2025 – Jan 15, 2026");
  assert.equal(dateWindow("2026-12-09", "2026-12-09"), "Dec 9, 2026");
});

test("a short date window leaves out the year", () => {
  assert.equal(monthDayWindow("2026-12-09", "2026-12-09"), "Dec 9");
  assert.equal(monthDayWindow("2026-12-01", "2026-12-07"), "Dec 1–7");
  assert.equal(monthDayWindow("2026-11-28", "2026-12-03"), "Nov 28 – Dec 3");
});

test("a percent change carries its sign, with a true minus", () => {
  assert.equal(percentChange(12), "+12%");
  assert.equal(percentChange(-3.5), "−3.5%");
  assert.equal(percentChange(0), "0%");
});
