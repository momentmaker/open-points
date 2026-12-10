import { test } from "node:test";
import assert from "node:assert/strict";
import { packIco } from "./ico.js";

test("an ICO file holds each PNG with a correct directory", () => {
  const a = Buffer.from([1, 2, 3]);
  const b = Buffer.from([4, 5]);
  const ico = packIco([{ size: 16, data: a }, { size: 256, data: b }]);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 2);
  assert.equal(ico.readUInt8(6), 16);
  assert.equal(ico.readUInt8(6 + 16), 0, "256 is written as 0");
  assert.equal(ico.readUInt32LE(6 + 8), 3, "first image length");
  assert.equal(ico.readUInt32LE(6 + 12), 6 + 2 * 16, "first image offset");
  assert.deepEqual([...ico.subarray(38, 41)], [1, 2, 3]);
  assert.deepEqual([...ico.subarray(41)], [4, 5]);
});
