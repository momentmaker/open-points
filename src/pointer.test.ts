import { test } from "node:test";
import assert from "node:assert/strict";
import { applyChange, ChangeError, deepEqual, parsePointer } from "./pointer.js";

const isChangeError = (pattern: RegExp) => (e: unknown) => e instanceof ChangeError && pattern.test(e.message);

test("set replaces a value when from matches", () => {
  assert.deepEqual(applyChange({ fee: 450 }, { op: "set", path: "/fee", from: 450, to: 550 }), { fee: 550 });
});

test("set with a different from value names the likely cause", () => {
  assert.throws(
    () => applyChange({ fee: 450 }, { op: "set", path: "/fee", from: 550, to: 795 }),
    isChangeError(/expected from=550 but state has 450; an earlier event may be missing/),
  );
});

test("from comparison ignores key order", () => {
  const state = { fee: { amount: 450, currency: "USD" } };
  const next = applyChange(state, {
    op: "set",
    path: "/fee",
    from: { currency: "USD", amount: 450 },
    to: { amount: 550, currency: "USD" },
  });
  assert.deepEqual(next.fee, { amount: 550, currency: "USD" });
});

test("add creates a new key", () => {
  assert.deepEqual(applyChange({ earn: {} }, { op: "add", path: "/earn/dining", to: { points: 3 } }), {
    earn: { dining: { points: 3 } },
  });
});

test("add refuses to overwrite an existing key", () => {
  assert.throws(
    () => applyChange({ earn: { dining: 1 } }, { op: "add", path: "/earn/dining", to: 3 }),
    isChangeError(/already exists/),
  );
});

test("remove deletes a key when from matches", () => {
  assert.deepEqual(applyChange({ earn: { dining: 3 } }, { op: "remove", path: "/earn/dining", from: 3 }), { earn: {} });
});

test("a change inside a null map fails with a clear message", () => {
  assert.throws(
    () => applyChange({ earn: null }, { op: "add", path: "/earn/dining", to: { points: 3 } }),
    isChangeError(/parent is null, not an object/),
  );
});

test("a missing intermediate key fails with a clear message", () => {
  assert.throws(() => applyChange({}, { op: "set", path: "/a/b", from: 1, to: 2 }), isChangeError(/"a" does not exist/));
});

test("the input state is not modified", () => {
  const state = { fee: 450 };
  applyChange(state, { op: "set", path: "/fee", from: 450, to: 550 });
  assert.deepEqual(state, { fee: 450 });
});

test("parsePointer unescapes ~1 and ~0", () => {
  assert.deepEqual(parsePointer("/a~1b/c~0d"), ["a/b", "c~d"]);
});

test("deepEqual compares arrays by position", () => {
  assert.equal(deepEqual([1, 2], [1, 2]), true);
  assert.equal(deepEqual([1, 2], [2, 1]), false);
});
