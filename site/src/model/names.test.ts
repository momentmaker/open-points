import { test } from "node:test";
import assert from "node:assert/strict";
import { categoryNames, displayName } from "./names.js";
import type { Entity } from "../../../src/dataset.js";
import { dataset } from "./fixtures.js";

test("a card name that names its issuer anywhere isn't prefixed again", () => {
  assert.equal(displayName("American Express", "Hilton Honors American Express Surpass® Card"), "Hilton Honors American Express Surpass® Card");
  assert.equal(displayName("American Express", "Marriott Bonvoy Bevy® American Express® Card"), "Marriott Bonvoy Bevy® American Express® Card");
  assert.equal(displayName("Chase", "Sapphire Reserve"), "Chase Sapphire Reserve");
  assert.equal(displayName("Citi", "Citigold"), "Citi Citigold");
});

test("earn categories read by their taxonomy names", () => {
  const json = { id: "global/taxonomy/categories", categories: { dining: { name: { en: "Dining", ja: "飲食" } } } };
  const taxonomy: Entity = { id: json.id, kind: "categories", file: "data/global/taxonomy/categories.json", text: JSON.stringify(json), json };
  const ds = dataset([taxonomy]);
  assert.deepEqual(categoryNames(ds), { dining: "Dining" });
  assert.deepEqual(categoryNames(dataset([])), {});
});
