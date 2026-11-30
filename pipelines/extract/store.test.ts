import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sampleExtraction } from "./fixtures.js";
import { DiskExtractionStore, extractionKey } from "./store.js";

const PARTS = { model: "claude-opus-5-5", prompt: "p", cardName: "Card", categories: ["dining"], pageText: "text" };

test("a disk store returns what was saved", () => {
  const dir = mkdtempSync(join(tmpdir(), "op-extract-"));
  new DiskExtractionStore(dir).set("k", sampleExtraction());
  assert.deepEqual(new DiskExtractionStore(dir).get("k"), sampleExtraction());
  assert.equal(new DiskExtractionStore(dir).get("other"), null);
});

test("the key changes with the prompt, card or page text and nothing else", () => {
  const key = extractionKey(PARTS);
  assert.equal(extractionKey({ ...PARTS }), key);
  assert.notEqual(extractionKey({ ...PARTS, prompt: "q" }), key);
  assert.notEqual(extractionKey({ ...PARTS, cardName: "Other" }), key);
  assert.notEqual(extractionKey({ ...PARTS, pageText: "new text" }), key);
});
