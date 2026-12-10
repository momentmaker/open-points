import { test } from "node:test";
import assert from "node:assert/strict";
import { boardDate, boardWindow, dateWindow, daysShort, daysUntil, flapDate, inDays, money, monthDay, monthName, monthYear, shiftMonth, percentChange, plural, points, pointsShort, date } from "./format.js";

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

test("a board date leaves out the year only when it is this year", () => {
  assert.equal(boardDate("2026-12-16", "2026-12-09"), "Dec 16");
  assert.equal(boardDate("2027-01-13", "2026-12-09"), "Jan 13, 2027");
  assert.equal(boardDate("2025-12-01", "2026-01-02"), "Dec 1, 2025");
});

test("a board window splits into its two ends, with the year when it isn't this year", () => {
  const today = "2026-12-09";
  assert.deepEqual(boardWindow("2026-12-01", "2026-12-07", today), { from: "Dec 1", to: "7", separator: "–" });
  assert.deepEqual(boardWindow("2026-11-28", "2026-12-03", today), { from: "Nov 28", to: "Dec 3", separator: " – " });
  assert.deepEqual(boardWindow("2027-01-04", "2027-01-10", today), { from: "Jan 4", to: "10, 2027", separator: "–" });
  assert.deepEqual(boardWindow("2027-01-25", "2027-02-03", today), { from: "Jan 25", to: "Feb 3, 2027", separator: " – " });
  assert.deepEqual(boardWindow("2026-12-28", "2027-01-03", today), { from: "Dec 28, 2026", to: "Jan 3, 2027", separator: " – " });
});

test("the flap date is the month and a two-digit day, upper-cased", () => {
  assert.equal(flapDate("2026-12-09"), "DEC 09");
  assert.equal(flapDate("2027-01-13"), "JAN 13");
});

test("a month reads as its name and year", () => {
  assert.equal(monthYear("2020-01"), "Jan 2020");
  assert.equal(monthYear("2026-11"), "Nov 2026");
});

test("months shift across year ends", () => {
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2027-01", -1), "2026-12");
  assert.equal(shiftMonth("2026-03", -15), "2024-12");
});

test("a month reads in full where it is a heading", () => {
  assert.equal(monthName("2026-12"), "December 2026");
  assert.equal(monthName("2013-05"), "May 2013");
});

test("days ahead read short on the board and in words aloud", () => {
  assert.deepEqual([0, 1, 34].map(daysShort), ["today", "1d", "34d"]);
  assert.deepEqual([0, 1, 34].map(inDays), ["today", "in 1 day", "in 34 days"]);
});

test("a percent change carries its sign, with a true minus", () => {
  assert.equal(percentChange(12), "+12%");
  assert.equal(percentChange(-3.5), "−3.5%");
  assert.equal(percentChange(0), "0%");
});

test("plural adds an s except for one", () => {
  assert.deepEqual([plural(0, "card"), plural(1, "card"), plural(2, "member airline")], ["0 cards", "1 card", "2 member airlines"]);
  assert.deepEqual([plural(1, "category", "categories"), plural(14, "category", "categories")], ["1 category", "14 categories"]);
});
