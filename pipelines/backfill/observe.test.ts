import { test } from "node:test";
import assert from "node:assert/strict";
import { BudgetExceededError } from "../extract/budget.js";
import { sampleExtraction } from "../extract/fixtures.js";
import type { ExtractedCard } from "../extract/schema.js";
import { snap } from "./fixtures.js";
import { factQuotes, SnapshotObserver, type Extractor } from "./observe.js";
import { RawPageSource } from "./pages.js";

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
    pages: new RawPageSource(fetcher),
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
      pages: new RawPageSource({ get: async (url: string) => ({ url, status: 200, fetchedAt: "", body: CARD_PAGE }) }),
      extractor: { extract: async () => Promise.reject(error) },
      cardName: "Chase Sapphire Reserve",
      program: "us/programs/chase-ur",
      categories: ["dining"],
    });
  assert.equal(await failing(new Error("Extraction refused for x")).observe(snap("20200114181737")), null);
  await assert.rejects(failing(new BudgetExceededError("cap")).observe(snap("20200114181737")), BudgetExceededError);
});

test("the card name is not tracked from pages", async () => {
  const { observer } = harness(CARD_PAGE);
  assert.equal((await observer.observe(snap("20200114181737")))?.values.has("/name"), false);
});

test("a rotating bonus's quote isn't used for the base rate", () => {
  const extraction = sampleExtraction();
  const base = { ...extraction.earn[0], category: "other", points: 1, quote: "1% on all other purchases" };
  extraction.earn = [{ ...base, points: 5, rotating: true, quote: "5% in rotating categories" }, base];
  assert.equal(factQuotes(extraction).get("/earn/other"), "1% on all other purchases");
});

test("a skipped page logs the page source's reason", async () => {
  const messages: string[] = [];
  const observer = new SnapshotObserver({
    pages: { read: async () => ({ ok: false, reason: "status 404" }) },
    extractor: { extract: async () => Promise.reject(new Error("must not extract")) },
    cardName: "Chase Sapphire Reserve",
    program: "us/programs/chase-ur",
    categories: ["dining"],
    log: (m) => messages.push(m),
  });
  assert.equal(await observer.observe(snap("20200114181737")), null);
  assert.match(messages[0], /status 404/);
});

test("an observation carries the dates of the data behind it", async () => {
  const observer = new SnapshotObserver({
    pages: { read: async () => ({ ok: true, text: CARD_PAGE.replace(/<[^>]+>/g, ""), dataFrom: "2021-04-11", dataUntil: "2021-05-20" }) },
    extractor: { extract: async () => ({ extracted: sampleExtraction(), dropped: [], rejected: [], fromCache: false }) },
    cardName: "Chase Sapphire Reserve",
    program: "us/programs/chase-ur",
    categories: ["dining"],
  });
  const o = await observer.observe(snap("20210411090428"));
  assert.deepEqual([o?.date, o?.dataFrom, o?.dataUntil], ["2021-04-11", "2021-04-11", "2021-05-20"]);
  const raw = await harness(CARD_PAGE).observer.observe(snap("20200114181737"));
  assert.deepEqual([raw?.dataFrom, raw?.dataUntil], ["2020-01-14", "2020-01-14"]);
});

test("a render built from data captured far from the page's date is skipped", async () => {
  const messages: string[] = [];
  let extractions = 0;
  const observer = (dataUntil: string) =>
    new SnapshotObserver({
      pages: { read: async () => ({ ok: true, text: CARD_PAGE.replace(/<[^>]+>/g, ""), dataFrom: "2016-12-12", dataUntil }) },
      extractor: {
        extract: async () => {
          extractions += 1;
          return { extracted: sampleExtraction(), dropped: [], rejected: [], fromCache: false };
        },
      },
      cardName: "American Express Business Gold Card",
      program: "us/programs/amex-mr",
      categories: ["dining"],
      log: (m) => messages.push(m),
    });
  assert.equal(await observer("2025-12-22").observe(snap("20161212000000")), null);
  assert.equal(extractions, 0);
  assert.match(messages[0], /data captured up to 3297 days from the page/);
  assert.ok(await observer("2017-02-01").observe(snap("20161212000000")));
});
