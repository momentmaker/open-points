import { test } from "node:test";
import assert from "node:assert/strict";
import { cardView, displayName } from "./card.js";
import { baseEntities, dataset, entity, fixtureDataset, premierCard } from "./fixtures.js";

test("the summary states fee and offer with the date, answer first", () => {
  const view = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(view.summary, "As of Dec 9, 2026, the Test Bank Premier has a $795 annual fee and a 125,000-point welcome offer after $6,000 in 3 months, the highest of 3 offers we've recorded since Jan 1, 2019. Its points are Test Points, which transfer to 1 program.");
});

test("a card name that already starts with the issuer's name isn't doubled", () => {
  const view = cardView(fixtureDataset({ name: "Test Bank Premier" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.match(view.summary, /^As of Dec 9, 2026, the Test Bank Premier has /);
  assert.equal(displayName("Chase", "Chase Sapphire Reserve"), "Chase Sapphire Reserve");
  assert.equal(displayName("Citi", "Citigold"), "Citi Citigold");
});

test("a card with no public offer says so and has no standing", () => {
  const view = cardView(fixtureDataset({ offers: null }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(view.offer, null);
  assert.equal(view.standing, null);
  assert.match(view.summary, /no public welcome offer recorded/);
});

test("extra rewards and an end date appear on the offer", () => {
  const view = cardView(fixtureDataset({ withFreeNight: true, ends: "2027-01-13" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.deepEqual(view.offer?.extras, ["Free Night Reward"]);
  assert.equal(view.offer?.ends, "2027-01-13");
  assert.match(view.summary, /plus a Free Night Reward/);
  assert.match(view.summary, /ends Jan 13, 2027/);
});

test("a closed card says so first", () => {
  const view = cardView(fixtureDataset({ status: "closed-to-new" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.match(view.summary, /^The Test Bank Premier is closed to new applicants\./);
});

test("a discontinued card says so first", () => {
  const view = cardView(fixtureDataset({ status: "discontinued" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.match(view.summary, /^The Test Bank Premier is discontinued\./);
});

test("an event pending today is on the timeline as uncertain, not in the current terms", () => {
  const view = cardView(fixtureDataset({ pendingFee: { not_before: "2026-12-01", not_after: "2026-12-31", cents: 89500 } }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(view.fee.cents, 79500);
  const pending = view.timeline.find((t) => t.kind === "fee" && !t.exact);
  assert.ok(pending);
  assert.equal(pending.end, "2026-12-31");
});

test("future events stay off the timeline", () => {
  const view = cardView(fixtureDataset({ pendingFee: { not_before: "2027-01-01", not_after: "2027-01-31", cents: 89500 } }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.ok(!view.timeline.some((t) => t.start > "2026-12-09"));
});

test("existing-cardholder events are on the timeline with their audience", () => {
  const view = cardView(fixtureDataset({ existingFee: "2025-10-26" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.ok(view.timeline.some((t) => t.audience === "existing" && t.kind === "fee"));
});

test("the timeline is newest first, with words for each change", () => {
  const view = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.deepEqual(view.timeline.map((t) => [t.end, t.text]), [
    ["2026-10-01", "Welcome offer: 60,000 → 125,000 points"],
    ["2025-06-23", "Annual fee: $550 → $795"],
    ["2021-01-01", "Welcome offer: 50,000 → 60,000 points"],
  ]);
  assert.equal(view.lastChanged, "2026-10-01");
});

test("the watcher's last check is shown when known", () => {
  const view = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", { "us/cards/test-bank/premier": "2026-12-07" });
  assert.equal(view.verified, "2026-12-07");
});

test("current terms, series, earn and transfers come from the data", () => {
  const view = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.deepEqual(
    [view.issuer, view.slug, view.name, view.issuerName, view.network, view.programId, view.programName, view.status, view.fxBps],
    ["test-bank", "premier", "Premier", "Test Bank", "visa", "us/programs/test-points", "Test Points", "active", 0],
  );
  assert.deepEqual(view.fee, { cents: 79500, firstYearWaived: false });
  assert.deepEqual(view.offer, { points: 125000, extras: [], spendCents: 600000, months: 3, upTo: false, ends: null });
  assert.deepEqual(view.standing, { kind: "highest", count: 3, since: "2019-01-01" });
  assert.deepEqual(view.feeSeries, [{ date: "2019-01-01", cents: 55000 }, { date: "2025-06-23", cents: 79500 }]);
  assert.deepEqual(view.earn.map((e) => [e.category, e.points, e.channel]), [["dining", 3, "any"], ["other", 1, "any"]]);
  assert.deepEqual(view.transfers, [{ programId: "global/programs/test-air", programName: "Test Air", ratio: "1:1" }]);
});

test("rules that govern the card come with their summaries", () => {
  const rule = entity("us/rules/test-bank/five-in-24", {
    issuer: "us/issuers/test-bank", effect: "no-approval", applies_to: { issuer: true }, type: "discretionary", params: {},
    summary: { en: "Test Bank may deny applicants with many recent accounts." }, status: "active",
  });
  const view = cardView(dataset([...baseEntities(), premierCard(), rule]), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.deepEqual(view.rules, [{ id: "us/rules/test-bank/five-in-24", summary: "Test Bank may deny applicants with many recent accounts." }]);
});

test("an unknown card id fails loudly", () => {
  assert.throws(() => cardView(fixtureDataset(), "us/cards/test-bank/nope", "2026-12-09", null), /us\/cards\/test-bank\/nope/);
});
