import { test } from "node:test";
import assert from "node:assert/strict";
import { sparklinePath } from "./sparkline.js";

test("a sparkline is drawn to scale inside the padding", () => {
  const s = sparklinePath([0, 50, 100], 100, 20, 2);
  assert.equal(s?.points, "2,18 50,10 98,2");
  assert.deepEqual(s?.last, { x: 98, y: 2 });
});

test("a flat series is a line at mid-height, and one value draws nothing", () => {
  assert.equal(sparklinePath([5, 5], 100, 20, 0)?.points, "0,10 100,10");
  assert.equal(sparklinePath([5], 100, 20), null);
});
