import { test } from "node:test";
import assert from "node:assert/strict";
import type { TimelineEvent } from "../../../src/replay.js";
import { xmlProblems } from "../lib/xml.js";
import { CHANGES_SHOWN, changesIndex } from "./changes.js";
import { atomXml, entityFeed, entityFeedLinks, jsonFeed, SITE_FEED_LINKS, siteFeed, type Feed } from "./feed.js";
import { HOTEL_PROGRAM, programDataset, transfer } from "./program-fixtures.js";
import {
  ALLIANCE, baseEntities, boardDataset, card, cardState, carrier, dataset, entity, event, fee, PREMIER, TRANSFER, withEvents,
} from "./fixtures.js";

const TODAY = "2026-12-09";
const DATA_DATE = "2026-12-08";
const AMP = "us/cards/test-bank/amp";
const BANK = "us/programs/test-points";
const ISSUER = "us/issuers/test-bank";

const feeEvent = (key: string, effective: TimelineEvent["effective"], from: number, to: number) =>
  event(key, effective, [{ op: "set", path: "/annual_fee", from: fee(from), to: fee(to) }]);

function feedDataset() {
  const amp = card(AMP, cardState({ name: { en: `A & B <"Rewards">` }, family: "amp" }), [
    feeEvent("2026-11-annual-fee", { not_before: "2026-11-03", not_after: "2026-11-20" }, 55000, 65000),
  ]);
  const transferEnds = event("2026-11-status", "2026-11-15", [{ op: "set", path: "/status", from: "active", to: "ended" }], { audience: "all" });
  const entities = [...boardDataset().entities.values()].map((e) => (e.id === TRANSFER ? withEvents(e, [transferEnds]) : e));
  return dataset([...entities, amp]);
}

function manyChanges(n: number) {
  const events = Array.from({ length: n }, (_, i) => feeEvent(`fee-${i}`, `2025-${String(Math.floor(i / 28) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`, 50000 + i * 100, 50100 + i * 100));
  return dataset([...baseEntities(), card(PREMIER, cardState(), events)]);
}

function parsedJson(feed: Feed): any {
  return JSON.parse(jsonFeed(feed));
}

test("the site feed lists what /changes/ lists, in the same order and the same words", () => {
  const ds = feedDataset();
  const feed = siteFeed(ds, TODAY, DATA_DATE);
  const listed = changesIndex(ds, TODAY).days.flatMap((d) => d.items);
  assert.ok(listed.length > 3);
  assert.deepEqual(feed.items.map((i) => i.title), listed.map((i) => i.text));
  assert.deepEqual(feed.items.map((i) => i.id), listed.map((i) => `tag:op.iexj.com,2026:${i.entityId}#${i.start}/${i.end}/${i.kind}/${i.audience}`));
});

test("the site feed keeps the latest 50, like /changes/", () => {
  const ds = manyChanges(CHANGES_SHOWN + 10);
  const feed = siteFeed(ds, TODAY, DATA_DATE);
  assert.equal(feed.items.length, CHANGES_SHOWN);
  assert.equal(feed.items[0]!.id, `tag:op.iexj.com,2026:${PREMIER}#2025-03-04/2025-03-04/fee/new`);
});

test("an item has a stable tag id, the entity page as its link and the window end as its date", () => {
  const item = siteFeed(feedDataset(), TODAY, DATA_DATE).items.find((i) => i.id.endsWith(`${PREMIER}#2026-12-05/2026-12-05/fee/new`));
  assert.deepEqual(item, {
    id: `tag:op.iexj.com,2026:${PREMIER}#2026-12-05/2026-12-05/fee/new`,
    title: "Test Bank Premier: Annual fee: $795 → $895",
    url: "https://op.iexj.com/cards/test-bank/premier/",
    date: "2026-12-05",
    content: "Took effect on Dec 5, 2026.\nMore on its page: https://op.iexj.com/cards/test-bank/premier/",
  });
});

test("an item's id stays put when a backfill adds another event to its group", () => {
  const before = siteFeed(manyChanges(1), TODAY, DATA_DATE).items;
  const backfilled = dataset([...baseEntities(), card(PREMIER, cardState(), [feeEvent("fee-0", "2025-01-01", 50000, 50100), feeEvent("fee-0-backfill", "2025-01-01", 50100, 50200)])]);
  const after = siteFeed(backfilled, TODAY, DATA_DATE).items;
  assert.equal(after.length, before.length);
  assert.equal(after[0]!.id, before[0]!.id);
  assert.notEqual(after[0]!.title, before[0]!.title);
});

test("a change with an uncertain date carries its window in the text and dates to the window's end", () => {
  const item = siteFeed(feedDataset(), TODAY, DATA_DATE).items.find((i) => i.id.includes(AMP))!;
  assert.equal(item.date, "2026-11-20");
  assert.match(item.content, /^Took effect between Nov 3, 2026 and Nov 20, 2026 \(date uncertain\)\.\n/);
});

test("existing-cardholder changes keep their label, and no item is dated after today", () => {
  const feed = siteFeed(feedDataset(), TODAY, DATA_DATE);
  assert.ok(feed.items.some((i) => i.title.endsWith("(existing cardholders)")));
  assert.ok(feed.items.every((i) => i.date <= TODAY));
  assert.ok(!feed.items.some((i) => i.title.includes("Test Alliance")), "the alliance exit on Dec 16 hasn't happened");
});

test("the feed's updated date is its newest item's, or the data date when it is empty", () => {
  assert.equal(siteFeed(feedDataset(), TODAY, DATA_DATE).updated, "2026-12-05");
  assert.equal(siteFeed(dataset(baseEntities()), TODAY, DATA_DATE).updated, DATA_DATE);
  assert.equal(siteFeed(dataset(baseEntities()), TODAY, "unknown").updated, TODAY);
});

test("the Atom feed is well-formed, escapes names and says where it lives", () => {
  const feed = siteFeed(feedDataset(), TODAY, DATA_DATE);
  const xml = atomXml(feed);
  assert.deepEqual(xmlProblems(xml), []);
  assert.match(xml, /^<\?xml version="1.0" encoding="utf-8"\?>\n<feed xmlns="http:\/\/www.w3.org\/2005\/Atom"/);
  assert.ok(xml.includes("A &amp; B &lt;&quot;Rewards&quot;&gt;"));
  assert.ok(!xml.includes(`<"Rewards">`));
  assert.equal(xml.match(/<entry>/g)?.length, feed.items.length);
  assert.ok(xml.includes(`<link rel="self" type="application/atom+xml" href="https://op.iexj.com/feed.xml"/>`));
  assert.ok(xml.includes(`<link rel="alternate" type="text/html" href="https://op.iexj.com/changes/"/>`));
  assert.ok(xml.includes("<updated>2026-12-05T00:00:00Z</updated>"));
  assert.ok(xml.includes("<author><name>open-points</name><uri>https://op.iexj.com/</uri></author>"));
});

test("the JSON Feed has the 1.1 shape", () => {
  const feed = siteFeed(feedDataset(), TODAY, DATA_DATE);
  const json = parsedJson(feed);
  assert.equal(json.version, "https://jsonfeed.org/version/1.1");
  assert.equal(json.home_page_url, "https://op.iexj.com/changes/");
  assert.equal(json.feed_url, "https://op.iexj.com/feed.json");
  assert.equal(json.language, "en");
  assert.deepEqual(json.authors, [{ name: "open-points", url: "https://op.iexj.com/" }]);
  assert.equal(json.items.length, feed.items.length);
  assert.deepEqual(Object.keys(json.items[0]).sort(), ["content_text", "date_published", "id", "title", "url"]);
  assert.equal(json.items[0].date_published, "2026-12-05T00:00:00Z");
  assert.ok(json.items.some((i: any) => i.title === `Test Bank A & B <"Rewards">: Annual fee: $550 → $650`));
});

test("a card's feed has only that card's changes, newest first", () => {
  const ds = feedDataset();
  const feed = entityFeed(ds, PREMIER, TODAY, DATA_DATE)!;
  assert.ok(feed.items.length > 0);
  assert.ok(feed.items.every((i) => i.id.startsWith(`tag:op.iexj.com,2026:${PREMIER}#`)));
  assert.deepEqual(feed.items.map((i) => i.title), siteFeed(ds, TODAY, DATA_DATE).items.filter((i) => i.id.includes(`${PREMIER}#`)).map((i) => i.title));
  assert.equal(feed.title, "Test Bank Premier · open-points");
  assert.equal(parsedJson(feed).feed_url, "https://op.iexj.com/cards/test-bank/premier/feed.json");
  assert.ok(atomXml(feed).includes(`href="https://op.iexj.com/cards/test-bank/premier/feed.xml"`));
});

test("a program's feed includes the changes to its transfers, linked to the program page", () => {
  const feed = entityFeed(feedDataset(), BANK, TODAY, DATA_DATE)!;
  assert.deepEqual(feed.items.map((i) => [i.title, i.url]), [["Test Points → Test Air transfers end", "https://op.iexj.com/programs/test-points/"]]);
});

test("an airline's feed includes its alliance moves", () => {
  const alliance = entity(ALLIANCE, { members: { ta: true }, members_complete: true, name: { en: "Test Alliance" } }, [
    event("2026-11-tb-joins", "2026-11-10", [{ op: "set", path: "/members", from: { ta: true }, to: { ta: true, tb: true } }], { audience: "all" }),
  ]);
  const ds = dataset([...baseEntities(), carrier("ta", "Test Airways A"), carrier("tb", "Test Airways B"), alliance]);
  assert.deepEqual(entityFeed(ds, "global/carriers/tb", TODAY, DATA_DATE)!.items.map((i) => i.title), ["Test Airways B joins Test Alliance"]);
  assert.deepEqual(entityFeed(ds, "global/carriers/ta", TODAY, DATA_DATE)!.items, []);
});

test("an entity with no listable change gets a valid empty feed", () => {
  const feed = entityFeed(feedDataset(), ALLIANCE, TODAY, DATA_DATE)!;
  assert.deepEqual(feed.items, []);
  assert.equal(feed.updated, DATA_DATE);
  const xml = atomXml(feed);
  assert.deepEqual(xmlProblems(xml), []);
  assert.ok(!xml.includes("<entry>"));
  assert.deepEqual(parsedJson(feed).items, []);
});

test("an entity not yet recorded as of today has no feed, as it has no page", () => {
  const future = entity("us/issuers/later-bank", { links: { official: "https://example.com" }, name: { en: "Later Bank" }, parent: "none" }, [], "2027-01-01");
  assert.equal(entityFeed(dataset([...baseEntities(), future]), "us/issuers/later-bank", TODAY, DATA_DATE), null);
});

test("feed links name what the reader follows", () => {
  assert.deepEqual(entityFeedLinks("/airlines/ua/", "carrier", "United Airlines"), {
    label: "Follow this airline",
    title: "United Airlines · open-points",
    atom: "/airlines/ua/feed.xml",
    json: "/airlines/ua/feed.json",
  });
  assert.equal(entityFeedLinks("/charts/hotels/x/", "hotel-chart", "X").label, "Follow this chart");
  assert.deepEqual(SITE_FEED_LINKS, { label: "Follow all changes", title: "open-points changes", atom: "/feed.xml", json: "/feed.json" });
});

test("a transfer change is in both programs' feeds and once in the site feed", () => {
  const ratio = event("2026-10-ratio", "2026-10-01", [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 2, to: 1 } }], { audience: "all" });
  const ds = programDataset([transfer(BANK, HOTEL_PROGRAM, {}, [ratio])]);
  const title = "Test Points → Test Hotel: ratio 1:1 → 2:1";
  assert.equal(siteFeed(ds, TODAY, DATA_DATE).items.filter((i) => i.title === title).length, 1);
  assert.deepEqual(entityFeed(ds, BANK, TODAY, DATA_DATE)!.items.filter((i) => i.title === title).map((i) => i.url), ["https://op.iexj.com/programs/test-points/"]);
  assert.deepEqual(entityFeed(ds, HOTEL_PROGRAM, TODAY, DATA_DATE)!.items.filter((i) => i.title === title).map((i) => i.url), ["https://op.iexj.com/programs/test-hotel/"]);
});

test("an issuer's feed carries its own changes and its cards', newest first", () => {
  const renamed = event("2026-11-name", "2026-11-30", [{ op: "set", path: "/name", from: { en: "Test Bank" }, to: { en: "Test Bancorp" } }], { audience: "all" });
  const other = card("us/cards/other-bank/plain", cardState({ issuer: "us/issuers/other-bank", name: { en: "Plain" }, family: "plain" }), [feeEvent("2026-11-annual-fee", "2026-11-12", 55000, 60000)]);
  const otherIssuer = entity("us/issuers/other-bank", { links: { official: "https://example.com/o" }, name: { en: "Other Bank" }, parent: "none" });
  const ds = dataset([...[...feedDataset().entities.values()].map((e) => (e.id === ISSUER ? withEvents(e, [renamed]) : e)), other, otherIssuer]);
  const site = siteFeed(ds, TODAY, DATA_DATE).items;
  const feed = entityFeed(ds, ISSUER, TODAY, DATA_DATE)!;
  assert.ok(feed.items.some((i) => i.id === `tag:op.iexj.com,2026:${ISSUER}#2026-11-30/2026-11-30/other/all`));
  assert.ok(!feed.items.some((i) => i.id.includes("other-bank")));
  assert.deepEqual(feed.items.map((i) => i.id), site.filter((i) => i.id.includes("us/cards/test-bank/") || i.id.includes(`${ISSUER}#`)).map((i) => i.id));
  assert.equal(entityFeed(manyChanges(CHANGES_SHOWN + 10), ISSUER, TODAY, DATA_DATE)!.items.length, CHANGES_SHOWN);
});
