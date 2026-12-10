import { test } from "node:test";
import assert from "node:assert/strict";
import { buildInfo } from "./data.js";

test("build info comes from the environment when set", () => {
  const info = buildInfo({ OP_TODAY: "2026-12-09", OP_COMMIT: "afa3cf7", OP_DATA_DATE: "2026-12-08" }, () => assert.fail("git not needed"), new Date("2030-01-01"));
  assert.deepEqual(info, { today: "2026-12-09", commit: "afa3cf7", dataDate: "2026-12-08" });
});

test("build info falls back to git and the clock", () => {
  const git = (args: string[]) => (args[0] === "rev-parse" ? "abc1234\n" : "2026-12-07\n");
  assert.deepEqual(buildInfo({}, git, new Date("2026-12-09T23:30:00Z")), { today: "2026-12-09", commit: "abc1234", dataDate: "2026-12-07" });
});

test("an OP_TODAY that isn't a real date is refused", () => {
  assert.throws(() => buildInfo({ OP_TODAY: "2026-13-01" }, () => "x", new Date()), /OP_TODAY/);
});
