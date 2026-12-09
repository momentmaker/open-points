import { test } from "node:test";
import assert from "node:assert/strict";
import { BudgetExceededError } from "../extract/budget.js";
import { sampleExtraction } from "../extract/fixtures.js";
import type { ExtractedCard } from "../extract/schema.js";
import { RateLimitedError } from "../fetch/http.js";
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
    pages: { read: async () => ({ ok: true, text: CARD_PAGE.replace(/<[^>]+>/g, ""), dataFrom: "2021-04-11", dataUntil: "2021-08-27" }) },
    extractor: { extract: async () => ({ extracted: sampleExtraction(), dropped: [], rejected: [], fromCache: false }) },
    cardName: "Chase Sapphire Reserve",
    program: "us/programs/chase-ur",
    categories: ["dining"],
  });
  const o = await observer.observe(snap("20210411090428"));
  assert.deepEqual([o?.date, o?.dataFrom, o?.dataUntil], ["2021-04-11", "2021-04-11", "2021-08-27"]);
  const raw = await harness(CARD_PAGE).observer.observe(snap("20200114181737"));
  assert.deepEqual([raw?.dataFrom, raw?.dataUntil], ["2020-01-14", "2020-01-14"]);
});

test("a rate-limited snapshot read stops the observer instead of skipping", async () => {
  const observer = new SnapshotObserver({
    pages: new RawPageSource({ get: async (url) => ({ url, status: 429, fetchedAt: "", body: "" }) }),
    extractor: { extract: async () => Promise.reject(new Error("must not extract")) },
    cardName: "Chase Sapphire Reserve",
    program: "us/programs/chase-ur",
    categories: ["dining"],
  });
  await assert.rejects(observer.observe(snap("20200114181737")), RateLimitedError);
});

const LIVE_URL = "https://card.test/page";
const LIVE_TEXT = "Chase Sapphire Reserve card terms. ".repeat(20);

function liveObserver(extract: Extractor["extract"], messages: string[] = []) {
  return new SnapshotObserver({
    pages: { read: async () => Promise.reject(new Error("the live reading must not read an archived page")) },
    extractor: { extract },
    cardName: "Chase Sapphire Reserve",
    program: "us/programs/chase-ur",
    categories: ["dining"],
    log: (m) => messages.push(m),
  });
}

test("the live page is read like a snapshot and dated today", async () => {
  const contexts: unknown[] = [];
  const observer = liveObserver(async (_text, ctx) => {
    contexts.push(ctx);
    return { extracted: sampleExtraction(), dropped: [], rejected: [], fromCache: false };
  });
  const o = await observer.observeLive(LIVE_URL, LIVE_TEXT, "2026-12-09");
  assert.equal(o?.live, true);
  assert.deepEqual([o?.date, o?.dataFrom, o?.dataUntil], ["2026-12-09", "2026-12-09", "2026-12-09"]);
  assert.equal(o?.snapshot.original, LIVE_URL);
  assert.equal((o?.values.get("/annual_fee") as { amount: number }).amount, 55000);
  assert.equal(o?.quotes.get("/earn/dining"), "3X points on dining");
  assert.deepEqual(contexts, [{ cardName: "Chase Sapphire Reserve", pageUrl: LIVE_URL, snapshotDate: "2026-12-09", categories: ["dining"] }]);
});

test("a live page that isn't about the card, or can't be extracted, is left out and logged", async () => {
  const messages: string[] = [];
  const notCard = liveObserver(async () => ({ extracted: { ...sampleExtraction(), is_card_page: false }, dropped: [], rejected: [], fromCache: false }), messages);
  assert.equal(await notCard.observeLive(LIVE_URL, LIVE_TEXT, "2026-12-09"), null);
  const failing = liveObserver(async () => Promise.reject(new Error("Extraction refused")), messages);
  assert.equal(await failing.observeLive(LIVE_URL, LIVE_TEXT, "2026-12-09"), null);
  assert.deepEqual(messages, [
    `skip live page ${LIVE_URL}: not a page about this card`,
    `skip live page ${LIVE_URL}: extraction failed (Extraction refused)`,
  ]);
});

test("a spent budget during the live reading still stops the run", async () => {
  const observer = liveObserver(async () => Promise.reject(new BudgetExceededError("cap")));
  await assert.rejects(observer.observeLive(LIVE_URL, LIVE_TEXT, "2026-12-09"), BudgetExceededError);
});

test("a rate given only as a total with the program's points is unknown on that page, not a value", async () => {
  const extraction = sampleExtraction();
  extraction.earn = [extraction.earn[0], { ...extraction.earn[0], category: "travel", points: 26, includes_program_points: true, quote: "up to 26 points total" }];
  const o = await harness(CARD_PAGE, extraction).observer.observe(snap("20200114181737"));
  assert.equal(o?.values.has("/earn/travel"), false);
  assert.equal(o?.quotes.has("/earn/travel"), false);
  assert.deepEqual([...(o?.unknown ?? [])], ["/earn/travel"]);
});
