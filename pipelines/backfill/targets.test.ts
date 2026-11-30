import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createSchemaValidator } from "../../src/schema.js";
import { baseState, type BackfillTarget } from "./assemble.js";

const targets = JSON.parse(readFileSync(join(import.meta.dirname, "targets.json"), "utf-8")) as Record<string, BackfillTarget>;

test("the flagship cards have backfill targets", () => {
  assert.ok(targets["us/cards/chase/sapphire-reserve"]);
  assert.ok(targets["us/cards/chase/sapphire-preferred"]);
});

test("every target is a card id with a name and at least one URL", () => {
  for (const [id, target] of Object.entries(targets)) {
    assert.match(id, /^[a-z]{2}\/cards\/[a-z0-9-]+\/[a-z0-9-]+$/, id);
    assert.ok(target.card.length > 0, id);
    assert.ok(target.urls.length > 0 && target.urls.every((u) => u.startsWith("https://")), id);
  }
});

test("every target's static fields make a valid card state", () => {
  const validator = createSchemaValidator();
  for (const [id, target] of Object.entries(targets)) {
    assert.deepEqual(validator.validateState("card", baseState(target)), [], id);
  }
});

test("a render flag, when present, is a boolean", () => {
  for (const [id, target] of Object.entries(targets)) {
    if ("render" in target) assert.equal(typeof target.render, "boolean", id);
  }
});
