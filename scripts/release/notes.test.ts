import { test } from "node:test";
import assert from "node:assert/strict";
import { allPastItems } from "../../site/src/model/listable.js";
import { boardDataset, dataset, entity, event, fee, cardState, withEvents, PREMIER, baseEntities, card } from "../../site/src/model/fixtures.js";
import { compareTrees, treeFrom, type BreakingReport } from "../../src/breaking.js";
import { releaseNotes } from "./notes.js";

const TODAY = "2026-12-09";
const DATA_ONLY: BreakingReport = { previous: "v0.1.0", changes: [], minimum: "none" };

const input = (overrides: Partial<Parameters<typeof releaseNotes>[1]> = {}) => ({
  version: "0.2.0", date: TODAY, previousDate: "2026-12-01", report: DATA_ONLY, codeChanged: false, changedEntityIds: [PREMIER], previousIds: new Set([PREMIER]) as ReadonlySet<string> | null, ...overrides,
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
  const offers = siteText("100,000 points → 130,000 points");
  assert.ok(notes.includes(`- Took effect on Dec 5, 2026: ${fees.text} ([link](https://op.iexj.com${fees.path}))`), notes);
  assert.ok(notes.includes(`- Took effect on Dec 2, 2026: ${offers.text} ([link](https://op.iexj.com${offers.path}))`), notes);
});

test("changes list newest first and only those after the previous release up to this one", () => {
  const notes = releaseNotes(boardDataset(), input({ previousDate: "2026-12-02", date: "2026-12-05" }));
  assert.ok(notes.includes("$795 → $895"));
  assert.ok(notes.includes("$550 → $999 (existing cardholders)"));
  assert.ok(!notes.includes("100,000 points → 130,000 points"), "the Dec 2 offer belongs to the previous release");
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

test("a release whose code changed doesn't call itself data only, and links the code changes", () => {
  const notes = releaseNotes(boardDataset(), input({ codeChanged: true }));
  assert.ok(!notes.includes("Data only"), notes);
  assert.match(notes, /\nNo format changes\. Code changed: \[v0\.1\.0\.\.\.v0\.2\.0\]\(https:\/\/github\.com\/momentmaker\/open-points\/compare\/v0\.1\.0\.\.\.v0\.2\.0\)\n/);
});

test("a format change and a code change are both listed", () => {
  const report: BreakingReport = { previous: "v0.1.0", minimum: "minor", changes: [{ pointer: "/schemas/card", what: "field added", minimum: "minor" }] };
  const notes = releaseNotes(boardDataset(), input({ report, codeChanged: true }));
  assert.ok(notes.includes("`/schemas/card`: field added"));
  assert.ok(notes.includes("Code changed: [v0.1.0...v0.2.0](https://github.com/momentmaker/open-points/compare/v0.1.0...v0.2.0)"), notes);
});

test("a format change is listed in the summary instead", () => {
  const report: BreakingReport = { previous: "v0.1.0", minimum: "minor", changes: [{ pointer: "/schemas/card", what: "field added", minimum: "minor" }] };
  const notes = releaseNotes(boardDataset(), input({ report }));
  assert.ok(!notes.includes("Data only"));
  assert.ok(notes.includes("`/schemas/card`: field added"));
});

test("an entity missing from the previous release is added, whatever its dates; others are changed", () => {
  const backfilled = entity("us/cards/test-bank/backfilled", cardState({ name: { en: "Backfilled" } }), [], "2015-01-01");
  const airport = entity("global/carriers/zz", { iata: "ZZ", name: { en: "Zed Air" }, program: null });
  const ds = dataset([...boardDataset().entities.values(), backfilled, airport]);
  const notes = releaseNotes(ds, input({ changedEntityIds: [PREMIER, backfilled.id, airport.id] }));
  assert.ok(notes.includes("Entities added: 2"), notes);
  assert.ok(notes.includes("Entities changed: 1"), notes);
});

test("the first release prints one entity count with no split", () => {
  const notes = releaseNotes(boardDataset(), input({ previousIds: null, previousDate: null, changedEntityIds: [PREMIER, "us/cards/test-bank/basic"] }));
  assert.ok(notes.includes("- Entities: 2\n"), notes);
  assert.ok(!notes.includes("Entities added"), notes);
});

test("the change count equals the listed items and is split by their kinds", () => {
  const notes = releaseNotes(boardDataset(), input({ previousDate: "2026-11-30" }));
  const listed = notes.split("### What changed")[1].split("\n").filter((l) => l.startsWith("- "));
  assert.equal(listed.length, 3);
  assert.ok(notes.includes("- Changes: 3 (2 fee, 1 offer)"), notes);
});

test("an exact date and an uncertain window read as the site words them", () => {
  const window = event("fee-window", { not_before: "2026-11-10", not_after: "2026-11-20" }, [{ op: "set", path: "/annual_fee", from: fee(79500), to: fee(89500) }]);
  const ds = dataset([...baseEntities(), withEvents(card(PREMIER, cardState()), [window, event("fee-exact", "2026-11-25", [{ op: "set", path: "/annual_fee", from: fee(89500), to: fee(99500) }])])]);
  const notes = releaseNotes(ds, input({ previousDate: "2026-11-01" }));
  assert.ok(notes.includes("- Took effect between Nov 10, 2026 and Nov 20, 2026 (date uncertain): "), notes);
  assert.ok(notes.includes("- Took effect on Nov 25, 2026: "), notes);
});

test("a version with a v prefix is not prefixed twice, one without gets it", () => {
  assert.match(releaseNotes(boardDataset(), input({ version: "v0.2.0" })), /^## v0\.2\.0 — /);
  assert.match(releaseNotes(boardDataset(), input({ version: "0.2.0" })), /^## v0\.2\.0 — /);
});

test("with no listable change, added entities and corrections are each reported", () => {
  const quiet = dataset([...baseEntities(), withEvents(card(PREMIER, cardState()), [])]);
  const notes = releaseNotes(quiet, input({ changedEntityIds: [PREMIER, "us/cards/test-bank/basic", "us/cards/test-bank/new"], previousIds: new Set([PREMIER, "us/cards/test-bank/basic"]) }));
  assert.ok(notes.includes("1 entity added."), notes);
  assert.ok(notes.includes("Corrections to 2 entities."), notes);
});

test("the first release covers the last 30 days and says it is the first", () => {
  const notes = releaseNotes(boardDataset(), input({ previousDate: null, previousIds: null, date: "2026-12-09" }));
  assert.ok(notes.includes("This is the first release"));
  assert.ok(notes.includes("$795 → $895"));
  const older = allPastItems(boardDataset(), TODAY).filter((i) => i.date < "2026-11-09");
  assert.ok(older.length > 0);
  for (const i of older) assert.ok(!notes.includes(i.text), i.text);
});

const OLD = "us/cards/test-bank/old-name";
const NEW = "us/cards/test-bank/new-name";
const FRESH = "us/cards/test-bank/fresh";

function treeOf(ids: string[], redirects: Record<string, string> = {}) {
  return treeFrom({ schemas: {}, kinds: null, redirects: JSON.stringify(redirects), dataFiles: new Map(ids.map((id) => [`data/${id}.json`, `hash-${id}`])) });
}

function quietWeek(before: ReturnType<typeof treeOf>, after: ReturnType<typeof treeOf>, changedEntityIds: string[]) {
  const quiet = dataset([...baseEntities(), withEvents(card(PREMIER, cardState()), [])]);
  return releaseNotes(quiet, input({ report: compareTrees(before, after, "v0.1.0"), changedEntityIds, previousIds: before.ids }));
}

test("an id moved with its redirect is listed under Moved ids and counted as moved, not added", () => {
  const notes = quietWeek(treeOf([PREMIER, OLD]), treeOf([PREMIER, NEW], { [OLD]: NEW }), [NEW]);
  assert.ok(notes.includes("- Entities added: 0\n"), notes);
  assert.ok(notes.includes("- Entities changed: 0\n"), notes);
  assert.ok(notes.includes("- Entities moved: 1\n"), notes);
  assert.ok(notes.includes(`### Moved ids\n\n- \`${OLD}\` → \`${NEW}\`\n`), notes);
  assert.ok(!notes.includes("entity added."), notes);
});

test("a week that only changes redirects.json says what changed in the redirects", () => {
  const notes = quietWeek(treeOf([PREMIER], { [OLD]: PREMIER }), treeOf([PREMIER], { [FRESH]: PREMIER }), []);
  assert.ok(notes.includes("### Moved ids"), notes);
  assert.ok(notes.includes(`- \`${FRESH}\` → \`${PREMIER}\` (new redirect)`), notes);
  assert.ok(notes.includes(`- \`${OLD}\`: redirect removed`), notes);
});

test("a move and an addition in the same week are counted apart", () => {
  const notes = quietWeek(treeOf([PREMIER, OLD]), treeOf([PREMIER, NEW, FRESH], { [OLD]: NEW }), [FRESH, NEW]);
  assert.ok(notes.includes("- Entities added: 1\n"), notes);
  assert.ok(notes.includes("- Entities moved: 1\n"), notes);
  assert.ok(notes.includes("1 entity added."), notes);
  assert.ok(notes.includes(`- \`${OLD}\` → \`${NEW}\``), notes);
  assert.ok(!notes.includes(`\`${FRESH}\``), notes);
});

test("a week with no move prints no moved count and no Moved ids section", () => {
  const notes = releaseNotes(boardDataset(), input());
  assert.ok(!notes.includes("Entities moved"), notes);
  assert.ok(!notes.includes("### Moved ids"), notes);
});
