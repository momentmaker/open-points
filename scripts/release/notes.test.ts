import { test } from "node:test";
import assert from "node:assert/strict";
import { allPastItems } from "../../site/src/model/listable.js";
import { boardDataset, dataset, entity, event, fee, cardState, withEvents, PREMIER, baseEntities, card } from "../../site/src/model/fixtures.js";
import type { BreakingReport } from "../../src/breaking.js";
import { releaseNotes } from "./notes.js";

const TODAY = "2026-12-09";
const DATA_ONLY: BreakingReport = { previous: "v0.1.0", changes: [], minimum: "none" };

const input = (overrides: Partial<Parameters<typeof releaseNotes>[1]> = {}) => ({
  version: "0.2.0", date: TODAY, previousDate: "2026-12-01", report: DATA_ONLY, changedEntityIds: [PREMIER], ...overrides,
});

const siteText = (needle: string) => {
  const found = allPastItems(boardDataset(), TODAY).find((i) => i.text.includes(needle));
  assert.ok(found, needle);
  return found;
};

test("the header names the version and the release date like the site", () => {
  assert.match(releaseNotes(boardDataset(), input()), /^## v0\.2\.0 — Dec 9, 2026\n/);
});

test("a fee change and an offer change are worded exactly as the site words them, with links", () => {
  const notes = releaseNotes(boardDataset(), input());
  const fees = siteText("$795 → $895");
  const offers = siteText("100,000 → 130,000");
  assert.ok(notes.includes(`- ${fees.text} ([link](https://op.iexj.com${fees.path}))`), notes);
  assert.ok(notes.includes(`- ${offers.text} ([link](https://op.iexj.com${offers.path}))`), notes);
});

test("changes list newest first and only those after the previous release up to this one", () => {
  const notes = releaseNotes(boardDataset(), input({ previousDate: "2026-12-02", date: "2026-12-05" }));
  assert.ok(notes.includes("$795 → $895"));
  assert.ok(notes.includes("$550 → $999 (existing cardholders)"));
  assert.ok(!notes.includes("100,000 → 130,000"), "the Dec 2 offer belongs to the previous release");
  assert.ok(notes.indexOf("$795 → $895") < notes.indexOf("$550 → $999"), "newest first");
});

test("a window with an uncertain date counts by its end", () => {
  const window = event("fee-window", { not_before: "2026-11-10", not_after: "2026-11-20" }, [{ op: "set", path: "/annual_fee", from: fee(79500), to: fee(89500) }]);
  const ds = dataset([...baseEntities(), withEvents(card(PREMIER, cardState()), [window])]);
  const text = allPastItems(ds, TODAY).find((i) => !i.exact)!.text;
  assert.ok(releaseNotes(ds, input({ previousDate: "2026-11-19", date: "2026-11-20" })).includes(text));
  assert.ok(!releaseNotes(ds, input({ previousDate: "2026-11-01", date: "2026-11-19" })).includes(text));
  assert.ok(!releaseNotes(ds, input({ previousDate: "2026-11-20", date: "2026-12-01" })).includes(text));
});

test("a data-only release says so", () => {
  assert.match(releaseNotes(boardDataset(), input()), /\nData only\n/);
});

test("a format change is listed in the summary instead", () => {
  const report: BreakingReport = { previous: "v0.1.0", minimum: "minor", changes: [{ pointer: "/schemas/card", what: "field added", minimum: "minor" }] };
  const notes = releaseNotes(boardDataset(), input({ report }));
  assert.ok(!notes.includes("Data only"));
  assert.ok(notes.includes("`/schemas/card`: field added"));
});

test("counts: an entity first recorded after the previous release is added, others changed; events count by kind", () => {
  const added = entity("us/cards/test-bank/fresh", cardState({ name: { en: "Fresh" } }), [], "2026-12-04");
  const ds = dataset([...boardDataset().entities.values(), added]);
  const notes = releaseNotes(ds, input({ changedEntityIds: [PREMIER, added.id] }));
  assert.ok(notes.includes("Entities added: 1"), notes);
  assert.ok(notes.includes("Entities changed: 1"), notes);
  assert.ok(notes.includes("Events added: 3 (1 offer, 2 fee)"), notes);
});

test("a week with only corrections says how many entities were corrected", () => {
  const quiet = dataset([...baseEntities(), withEvents(card(PREMIER, cardState()), [])]);
  const notes = releaseNotes(quiet, input({ changedEntityIds: [PREMIER, "us/cards/test-bank/basic"] }));
  assert.ok(notes.includes("Corrections to 2 entities"), notes);
  assert.ok(!notes.includes("What changed"), notes);
});

test("the first release covers the last 30 days and says it is the first", () => {
  const notes = releaseNotes(boardDataset(), input({ previousDate: null, date: "2026-12-09" }));
  assert.ok(notes.includes("This is the first release"));
  assert.ok(notes.includes("$795 → $895"));
  const older = allPastItems(boardDataset(), TODAY).filter((i) => i.date < "2026-11-09");
  assert.ok(older.length > 0);
  for (const i of older) assert.ok(!notes.includes(i.text), i.text);
});
