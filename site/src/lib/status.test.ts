import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readVerified } from "./status.js";

function statusDir(contents: string): string {
  const dir = mkdtempSync(join(tmpdir(), "status-"));
  writeFileSync(join(dir, "last-verified.json"), contents);
  return dir;
}

test("verified dates are read from the status directory", () => {
  assert.deepEqual(readVerified(statusDir(JSON.stringify({ "us/cards/a/b": "2026-12-07" }))), { "us/cards/a/b": "2026-12-07" });
});

test("no status directory, a missing file or bad JSON means no marks", () => {
  assert.equal(readVerified(undefined), null);
  assert.equal(readVerified(""), null);
  assert.equal(readVerified(mkdtempSync(join(tmpdir(), "status-"))), null);
  assert.equal(readVerified(statusDir("{ nope")), null);
});

test("anything but an object of id to date means no marks", () => {
  for (const bad of ["[]", "null", '"2026-12-07"', '{ "us/cards/a/b": 20261207 }', '{ "us/cards/a/b": "Dec 7" }', '{ "us/cards/a/b": "2026-12-07T10:00:00Z" }']) {
    assert.equal(readVerified(statusDir(bad)), null, bad);
  }
});
