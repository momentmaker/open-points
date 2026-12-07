import { test } from "node:test";
import assert from "node:assert/strict";
import { archiveUrl, cdxUrl, listSnapshots, listSnapshotsForUrls, parseCdx, parseUrlList, prefixCdxUrl, quarterlySample, snapshotDate, snapshotUrl } from "./wayback.js";

const PAGE = "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve";
const CDX = JSON.stringify([
  ["timestamp", "original", "statuscode", "digest"],
  ["20170302120000", PAGE, "200", "B"],
  ["20160901080000", PAGE, "200", "A"],
  ["20170115000000", PAGE, "200", "C"],
  ["20170420000000", PAGE, "200", "D"],
]);

test("cdxUrl asks for de-duplicated 200 snapshots as JSON", () => {
  const url = new URL(cdxUrl(PAGE));
  assert.equal(url.origin + url.pathname, "https://web.archive.org/cdx/search/cdx");
  assert.equal(url.searchParams.get("url"), PAGE);
  assert.equal(url.searchParams.get("output"), "json");
  assert.equal(url.searchParams.get("filter"), "statuscode:200");
  assert.equal(url.searchParams.get("collapse"), "digest");
});

test("parseCdx reads rows by header name and sorts by time", () => {
  assert.deepEqual(
    parseCdx(CDX).map((s) => s.digest),
    ["A", "C", "B", "D"],
  );
});

test("an empty CDX answer is an empty list", () => {
  assert.deepEqual(parseCdx(""), []);
  assert.deepEqual(parseCdx("[]"), []);
});

test("quarterlySample keeps the first snapshot of each quarter", () => {
  assert.deepEqual(
    quarterlySample(parseCdx(CDX)).map((s) => s.digest),
    ["A", "C", "D"],
  );
});

test("snapshot URLs point at the raw page and the viewer page", () => {
  const s = { timestamp: "20200112093000", original: PAGE };
  assert.equal(snapshotUrl(s), `https://web.archive.org/web/20200112093000id_/${PAGE}`);
  assert.equal(archiveUrl(s), `https://web.archive.org/web/20200112093000/${PAGE}`);
  assert.equal(snapshotDate(s), "2020-01-12");
});

test("listSnapshots fails loudly when the CDX query fails", async () => {
  const fetcher = { get: async (url: string) => ({ url, status: 503, fetchedAt: "", body: "" }) };
  await assert.rejects(listSnapshots(fetcher, PAGE), /CDX query failed \(503\)/);
});

test("cdxUrl can bound the query to a day so the cached answer refreshes", () => {
  assert.equal(new URL(cdxUrl(PAGE, "20261130")).searchParams.get("to"), "20261130");
  assert.equal(new URL(cdxUrl(PAGE)).searchParams.has("to"), false);
});

test("a CDX answer that isn't JSON fails with a clear message", () => {
  assert.throws(() => parseCdx("<html>Too many requests</html>"), /CDX response is not JSON/);
});

test("prefixCdxUrl asks for one row per distinct URL under a prefix", () => {
  const url = new URL(prefixCdxUrl("creditcards.chase.com/rewards-credit-cards/sapphire"));
  assert.equal(url.searchParams.get("matchType"), "prefix");
  assert.equal(url.searchParams.get("collapse"), "urlkey");
  assert.equal(url.searchParams.get("filter"), "statuscode:200");
});

test("parseUrlList drops assets and sorts by URL", () => {
  const body = JSON.stringify([
    ["original", "timestamp"],
    ["https://x.test/cards/reserve", "20160901000000"],
    ["https://x.test/cards/app.js", "20160901000000"],
    ["https://x.test/cards/art.png?v=2", "20160901000000"],
    ["https://x.test/cards/preferred", "20150101000000"],
  ]);
  assert.deepEqual(
    parseUrlList(body).map((u) => u.original),
    ["https://x.test/cards/preferred", "https://x.test/cards/reserve"],
  );
});

test("snapshots from several URLs are merged in time order", async () => {
  const answers: Record<string, string> = {
    "https://x.test/old": JSON.stringify([["timestamp", "original", "statuscode", "digest"], ["20170101000000", "https://x.test/old", "200", "A"]]),
    "https://x.test/new": JSON.stringify([["timestamp", "original", "statuscode", "digest"], ["20160101000000", "https://x.test/new", "200", "B"], ["20210101000000", "https://x.test/new", "200", "C"]]),
  };
  const fetcher = {
    get: async (url: string) => ({ url, status: 200, fetchedAt: "", body: answers[new URL(url).searchParams.get("url") ?? ""] }),
  };
  const merged = await listSnapshotsForUrls(fetcher, ["https://x.test/old", "https://x.test/new"]);
  assert.deepEqual(merged.map((s) => s.digest), ["B", "A", "C"]);
});

test("a URL ending in ?* asks for the page with any query string", () => {
  const params = new URL(cdxUrl("https://creditcards.example.com/card/?*")).searchParams;
  assert.equal(params.get("url"), "https://creditcards.example.com/card");
  assert.equal(params.get("matchType"), "prefix");
});

test("a ?* URL keeps captures of that page, with or without a query string, and nothing under it", async () => {
  const rows = [
    ["timestamp", "original", "statuscode", "digest"],
    ["20230101000000", "https://creditcards.example.com/card/?utm=a", "200", "d1"],
    ["20230401000000", "https://creditcards.example.com/card?ref=b", "200", "d2"],
    ["20230701000000", "https://creditcards.example.com/card", "200", "d3"],
    ["20231001000000", "https://creditcards.example.com/card/streaming/", "200", "d4"],
    ["20231101000000", "https://creditcards.example.com/card-business/", "200", "d5"],
  ];
  const fetcher = { get: async (url: string) => ({ url, status: 200, fetchedAt: "", body: JSON.stringify(rows) }) };
  const found = await listSnapshots(fetcher, "https://creditcards.example.com/card/?*");
  assert.deepEqual(found.map((s) => s.digest), ["d1", "d2", "d3"]);
});
