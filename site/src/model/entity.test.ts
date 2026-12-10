import { test } from "node:test";
import assert from "node:assert/strict";
import { entityBasics } from "./entity.js";
import { ALLIANCE, baseEntities, boardDataset, cardState, dataset, entity, fixtureDataset, knownCardView, PREMIER } from "./fixtures.js";
import { dataUrl } from "./paths.js";
import { programDataset } from "./program-fixtures.js";

const TODAY = "2026-12-09";

function basics(...args: Parameters<typeof entityBasics>) {
  const b = entityBasics(...args);
  if (!b) throw new Error(`${args[1]} has no record as of ${args[2]}`);
  return b;
}

test("an entity with no record yet as of today has no basics", () => {
  const ds = dataset([...baseEntities(), entity(PREMIER, cardState(), [], "2027-01-01")]);
  assert.equal(entityBasics(ds, PREMIER, TODAY), null);
});

test("a card's basics carry the same timeline and last change the card page shows", () => {
  for (const ds of [fixtureDataset(), fixtureDataset({ pendingFee: { not_before: "2026-12-01", not_after: "2026-12-31", cents: 89500 } }), boardDataset()]) {
    const view = knownCardView(ds, PREMIER, TODAY, null);
    const b = basics(ds, PREMIER, TODAY);
    assert.deepEqual(b.timeline, view.timeline);
    assert.equal(b.lastChanged, view.lastChanged);
  }
});

test("a card's basics name it the way its page does, link its page and its raw JSON", () => {
  const b = basics(fixtureDataset(), PREMIER, TODAY);
  assert.deepEqual(
    [b.id, b.kind, b.name, b.path, b.rawUrl],
    [PREMIER, "card", "Test Bank Premier", "/cards/test-bank/premier/", dataUrl(PREMIER)],
  );
});

test("an entity's timeline is newest first, without future events", () => {
  const b = basics(boardDataset(), ALLIANCE, TODAY);
  assert.equal(b.name, "Test Alliance");
  assert.deepEqual(b.timeline.map((t) => [t.end, t.kind, t.pending, t.audience]), [["2026-12-03", "partner", false, "all"]]);
  assert.equal(b.lastChanged, "2026-12-03");
});

test("a kind whose pages haven't shipped links to its raw JSON", () => {
  const chartId = "global/award-charts/test-air";
  assert.equal(basics(programDataset(), chartId, TODAY).path, dataUrl(chartId));
});

test("an entity that never changed was last changed when first recorded", () => {
  const b = basics(fixtureDataset(), "us/programs/test-points", TODAY);
  assert.deepEqual([b.name, b.timeline, b.lastChanged], ["Test Points", [], "2019-01-01"]);
});

test("an entity without a timeline, or not in the dataset, is refused", () => {
  const ds = dataset([entity("global/taxonomy/categories", { categories: {} })]);
  assert.throws(() => entityBasics(ds, "global/taxonomy/categories", TODAY), /has no timeline/);
  assert.throws(() => entityBasics(ds, "us/programs/missing", TODAY), /not in the dataset/);
});
