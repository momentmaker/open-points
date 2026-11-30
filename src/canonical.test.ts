import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalize, formatJson } from "./canonical.js";

test("$schema and id come first and the other keys are sorted", () => {
  assert.equal(
    formatJson({ zeta: 1, id: "x", alpha: 2, $schema: "s" }),
    '{\n  "$schema": "s",\n  "id": "x",\n  "alpha": 2,\n  "zeta": 1\n}\n',
  );
});

test("nested keys are sorted and arrays keep their order", () => {
  assert.equal(JSON.stringify(canonicalize({ b: { d: 1, c: 2 }, a: [3, 1] })), '{"a":[3,1],"b":{"c":2,"d":1}}');
});

test("formatting is stable", () => {
  const once = formatJson({ b: 1, a: { y: 2, x: 1 } });
  assert.equal(formatJson(JSON.parse(once)), once);
});
