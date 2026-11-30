import { test } from "node:test";
import assert from "node:assert/strict";
import { BudgetExceededError } from "../extract/budget.js";
import { sampleExtraction } from "../extract/fixtures.js";
import type { ExtractedCard } from "../extract/schema.js";
import { snap } from "./fixtures.js";
import { SnapshotObserver, type Extractor } from "./observe.js";

const CARD_PAGE = `<p>${"Chase Sapphire Reserve card terms. ".repeat(20)}</p>`;

function harness(body: string, extracted: ExtractedCard = sampleExtraction()) {
  const counts = { fetches: 0, extractions: 0 };
  const fetcher = {
    get: async (url: string) => {
      counts.fetches += 1;
      return { url, status: 200, fetchedAt: "", body };
    },
  };
  const extractor: Extractor = {
    extract: async () => {
      counts.extractions += 1;
      return { extracted, dropped: [], rejected: [], fromCache: false };
    },
  };
  const observer = new SnapshotObserver({
    fetcher,
    extractor,
    cardName: "Chase Sapphire Reserve",
    program: "us/programs/chase-ur",
    categories: ["dining", "travel", "other"],
  });
  return { observer, counts };
}

test("an observation holds the page's values and quotes by state path", async () => {
  const { observer } = harness(CARD_PAGE);
  const o = await observer.observe(snap("20200114181737"));
  assert.equal((o?.values.get("/annual_fee") as { amount: number }).amount, 55000);
  assert.equal((o?.values.get("/earn/dining") as { points: number }).points, 3);
  assert.equal(o?.quotes.get("/annual_fee"), "$550 Annual Fee");
  assert.equal(o?.date, "2020-01-14");
  assert.equal(o?.earnKnown, true);
});

test("a blank snapshot is skipped without an extraction", async () => {
  const { observer, counts } = harness("<div id='root'></div>");
  assert.equal(await observer.observe(snap("20200114181737")), null);
  assert.equal(counts.extractions, 0);
});

test("a page that isn't about the card is skipped", async () => {
  const { observer } = harness(CARD_PAGE, { ...sampleExtraction(), is_card_page: false });
  assert.equal(await observer.observe(snap("20200114181737")), null);
});

test("a snapshot is fetched and read only once", async () => {
  const { observer, counts } = harness(CARD_PAGE);
  await observer.observe(snap("20200114181737"));
  await observer.observe(snap("20200114181737"));
  assert.deepEqual(counts, { fetches: 1, extractions: 1 });
});

test("a snapshot whose extraction fails is skipped, but a spent budget still stops the run", async () => {
  const failing = (error: Error) =>
    new SnapshotObserver({
      fetcher: { get: async (url: string) => ({ url, status: 200, fetchedAt: "", body: CARD_PAGE }) },
      extractor: { extract: async () => Promise.reject(error) },
      cardName: "Chase Sapphire Reserve",
      program: "us/programs/chase-ur",
      categories: ["dining"],
    });
  assert.equal(await failing(new Error("Extraction refused for x")).observe(snap("20200114181737")), null);
  await assert.rejects(failing(new BudgetExceededError("cap")).observe(snap("20200114181737")), BudgetExceededError);
});

test("trademark marks don't make the card name look changed", async () => {
  const marked = (name: string) => harness(CARD_PAGE, { ...sampleExtraction(), name: { value: name, quote: name } }).observer;
  const a = await marked("Chase Sapphire Reserve℠").observe(snap("20170101000000"));
  const b = await marked("Chase Sapphire Reserve ®").observe(snap("20200101000000"));
  assert.deepEqual(a?.values.get("/name"), { en: "Chase Sapphire Reserve" });
  assert.deepEqual(b?.values.get("/name"), { en: "Chase Sapphire Reserve" });
});
