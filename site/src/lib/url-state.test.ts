import { test } from "node:test";
import assert from "node:assert/strict";
import { listParam, readParams, writeParams } from "./url-state.js";

test("known parameters round trip through writeParams in a stable order", () => {
  const { params, unknown } = readParams("?to=HND&from=JFK&carrier=JL", ["from", "to", "carrier"]);
  assert.deepEqual(unknown, []);
  assert.equal(writeParams(params), "?carrier=JL&from=JFK&to=HND");
  assert.deepEqual(readParams(writeParams(params), ["from", "to", "carrier"]).params, params);
});

test("unknown keys are reported once, in order, and not returned as params", () => {
  const { params, unknown } = readParams("?from=JFK&zzz=1&aaa=2&zzz=3", ["from"]);
  assert.deepEqual(params, { from: "JFK" });
  assert.deepEqual(unknown, ["zzz", "aaa"]);
});

test("a repeated key uses its first value", () => {
  assert.deepEqual(readParams("?from=JFK&from=LAX", ["from"]).params, { from: "JFK" });
});

test("encoded commas decode, and writing encodes them again", () => {
  const { params } = readParams("?carrier=JL%2CNH", ["carrier"]);
  assert.equal(params.carrier, "JL,NH");
  assert.equal(writeParams(params), "?carrier=JL%2CNH");
});

test("an empty search reads as no params, and no params write as an empty string", () => {
  assert.deepEqual(readParams("", ["from"]), { params: {}, unknown: [] });
  assert.equal(writeParams({}), "");
  assert.equal(writeParams({ from: "" }), "");
});

test("listParam trims, drops blanks and duplicates, and keeps order", () => {
  assert.deepEqual(listParam("a,b,,b"), ["a", "b"]);
  assert.deepEqual(listParam(" JL , NH,JL"), ["JL", "NH"]);
  assert.deepEqual(listParam(undefined), []);
  assert.deepEqual(listParam(""), []);
});
