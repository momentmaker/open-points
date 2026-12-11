import { test } from "node:test";
import assert from "node:assert/strict";
import { datasetFileText, datasetFromFile } from "./dataset-file.js";
import { localToday } from "./dates.js";
import { kindOfId } from "./kinds.js";
import { smallWorld } from "./test-fixtures.js";

const base = { version: "0.0.0", today: "2026-12-01" };

test("every id becomes an entity with its kind, file and json", () => {
  const world = smallWorld();
  const { entities } = datasetFromFile({ ...base, entities: world, redirects: {} });
  assert.equal(entities.size, Object.keys(world).length);
  for (const [id, json] of Object.entries(world)) {
    const entity = entities.get(id);
    assert.equal(entity?.kind, kindOfId(id));
    assert.equal(entity?.file, `data/${id}.json`);
    assert.deepEqual(entity?.json, json);
  }
});

test("an id in an unknown folder throws a message naming it", () => {
  assert.throws(
    () => datasetFromFile({ ...base, entities: { "us/widgets/thing": {} }, redirects: {} }),
    /us\/widgets\/thing/,
  );
});

test("the file text sorts entity and redirect keys, ends with a newline and parses back", () => {
  const file = {
    ...base,
    entities: { "us/cards/b/z": { n: 1 }, "us/cards/a/y": { n: 2 } },
    redirects: { "us/cards/old-b": "us/cards/b/z", "us/cards/old-a": "us/cards/a/y" },
  };
  const text = datasetFileText(file);
  assert.ok(text.endsWith("\n"));
  assert.ok(text.indexOf("us/cards/a/y") < text.indexOf("us/cards/b/z"));
  assert.ok(text.indexOf("us/cards/old-a") < text.indexOf("us/cards/old-b"));
  assert.deepEqual(JSON.parse(text), file);
});

test("localToday reads the local calendar day", () => {
  assert.equal(localToday(new Date(2026, 11, 31, 23, 30)), "2026-12-31");
});
