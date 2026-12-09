import { test } from "node:test";
import assert from "node:assert/strict";
import { minimalPdf } from "../charts/fixtures.js";
import type { CachedResponse } from "../fetch/cache.js";
import { LivePageReader, looksChallenged, type PageFetcher, type Robots } from "./live.js";
import type { WatchTarget } from "./targets.js";

const LONG = `<p>${"The Gold Card earns 4X points at restaurants. ".repeat(20)}</p>`;
const target = (render: boolean): WatchTarget => ({ kind: "card", id: "us/cards/amex/gold", file: "data/us/cards/amex/gold.json", name: "Gold", url: "https://www.americanexpress.com/gold/", render, program: "us/programs/amex-mr" });
const noBytes = async (): Promise<{ status: number; bytes: Uint8Array }> => { throw new Error("an HTML page must not be fetched as bytes"); };
const fetcher = (status: number, body: string): PageFetcher => ({ get: async (url: string): Promise<CachedResponse> => ({ url, status, fetchedAt: "2026-12-01T00:00:00Z", body }), getBytes: noBytes });
const renderer = (html: string) => ({ renderUrl: async () => html });
const allowAll: Robots = { allowed: async () => true };

test("a plain page is fetched and turned into text", async () => {
  const read = await new LivePageReader(fetcher(200, LONG), renderer(""), allowAll).read(target(false));
  assert.equal(read.ok && read.text.includes("4X points"), true);
});

test("a rendered page goes through the renderer", async () => {
  const read = await new LivePageReader(fetcher(500, ""), renderer(LONG), allowAll).read(target(true));
  assert.equal(read.ok, true);
});

test("an error status is a failed read", async () => {
  assert.deepEqual(await new LivePageReader(fetcher(403, LONG), renderer(""), allowAll).read(target(false)), { ok: false, reason: "status 403" });
});

test("a blank page is a failed read", async () => {
  assert.deepEqual(await new LivePageReader(fetcher(200, "<p>hi</p>"), renderer(""), allowAll).read(target(false)), { ok: false, reason: "blank page" });
});

test("a render error is a failed read", async () => {
  const failing = { renderUrl: async () => { throw new Error("page returned HTTP 403"); } };
  assert.deepEqual(await new LivePageReader(fetcher(200, ""), failing, allowAll).read(target(true)), { ok: false, reason: "render failed: page returned HTTP 403" });
});

test("a bot-challenge page is a failed read, not a page", async () => {
  const challenge = `<h1>Access Denied</h1><p>${"You don't have permission to access this resource. Reference #18.2f3. ".repeat(8)}</p>`;
  assert.deepEqual(await new LivePageReader(fetcher(200, challenge), renderer(""), allowAll).read(target(false)), { ok: false, reason: "blocked: the site served a bot challenge" });
});

test("a long card page that mentions access is not a challenge", () => {
  assert.equal(looksChallenged(`Access Denied\n${"x".repeat(5000)}`), false);
});

test("a network error is a failed read", async () => {
  const broken: PageFetcher = { get: async (): Promise<CachedResponse> => { throw new Error("fetch failed"); }, getBytes: noBytes };
  assert.deepEqual(await new LivePageReader(broken, renderer(""), allowAll).read(target(false)), { ok: false, reason: "fetch failed: fetch failed" });
});

test("navigation and footer text are not part of the page text", async () => {
  const html = `<nav>Personal Business Sign in</nav>${LONG}<footer>Terms apply</footer>`;
  const read = await new LivePageReader(fetcher(200, html), renderer(""), allowAll).read(target(false));
  assert.equal(read.ok && !read.text.includes("Sign in") && !read.text.includes("Terms apply"), true);
});

const PDF_CHART: WatchTarget = { kind: "chart", id: "global/award-charts/air-china-phoenixmiles", file: "data/global/award-charts/air-china-phoenixmiles.json", name: "PhoenixMiles award chart", url: "https://www.airchina.com.cn/chart.pdf", render: true, program: null };
const noRender = { renderUrl: async (): Promise<string> => { throw new Error("a PDF must not be rendered"); } };
const pdfFetcher = (bytes: () => Promise<{ status: number; bytes: Uint8Array }>, fetched: string[] = []): PageFetcher => ({
  get: async (): Promise<CachedResponse> => { throw new Error("a PDF must not go through the HTML fetch"); },
  getBytes: async (url: string) => (fetched.push(url), bytes()),
});

test("a PDF page is fetched as bytes through the polite fetcher and read with pdfText", async () => {
  const fetched: string[] = [];
  const pdf = pdfFetcher(async () => ({ status: 200, bytes: minimalPdf("Business 75,000 miles one way.\n".repeat(15)) }), fetched);
  const read = await new LivePageReader(pdf, noRender, allowAll).read(PDF_CHART);
  assert.equal(read.ok && read.text.includes("Business 75,000 miles"), true);
  assert.deepEqual(fetched, [PDF_CHART.url]);
});

test("a PDF that robots.txt disallows is not fetched and is a failed read", async () => {
  const fetched: string[] = [];
  const asked: string[] = [];
  const robots: Robots = { allowed: async (url) => (asked.push(url), false) };
  const pdf = pdfFetcher(async () => ({ status: 200, bytes: minimalPdf("Business 75,000") }), fetched);
  assert.deepEqual(await new LivePageReader(pdf, noRender, robots).read(PDF_CHART), { ok: false, reason: "robots.txt disallows fetching this PDF" });
  assert.deepEqual([asked, fetched], [[PDF_CHART.url], []]);
});

test("a PDF with an error status is a failed read", async () => {
  const pdf = pdfFetcher(async () => ({ status: 404, bytes: new Uint8Array() }));
  assert.deepEqual(await new LivePageReader(pdf, noRender, allowAll).read(PDF_CHART), { ok: false, reason: "status 404" });
});

test("a file that is not a PDF is a failed read", async () => {
  const pdf = pdfFetcher(async () => ({ status: 200, bytes: new TextEncoder().encode("<html>not a pdf</html>") }));
  const read = await new LivePageReader(pdf, noRender, allowAll).read(PDF_CHART);
  assert.equal(!read.ok && read.reason.startsWith("PDF could not be read:"), true);
});

const disallowAll = (asked: string[] = []): Robots => ({ allowed: async (url) => (asked.push(url), false) });
const neverFetched: PageFetcher = { get: async (): Promise<CachedResponse> => { throw new Error("a disallowed page must not be fetched"); }, getBytes: noBytes };

test("an HTML page that robots.txt disallows is not fetched and is a failed read", async () => {
  const asked: string[] = [];
  const read = await new LivePageReader(neverFetched, renderer(LONG), disallowAll(asked)).read(target(false));
  assert.deepEqual(read, { ok: false, reason: `robots.txt disallows ${target(false).url}` });
  assert.deepEqual(asked, [target(false).url]);
});

test("a rendered page that robots.txt disallows is not rendered and is a failed read", async () => {
  const read = await new LivePageReader(fetcher(200, LONG), noRender, disallowAll()).read(target(true));
  assert.deepEqual(read, { ok: false, reason: `robots.txt disallows ${target(true).url}` });
});

test("an allowed HTML page is checked against robots.txt and then fetched", async () => {
  const asked: string[] = [];
  const robots: Robots = { allowed: async (url) => (asked.push(url), true) };
  const read = await new LivePageReader(fetcher(200, LONG), renderer(""), robots).read(target(false));
  assert.equal(read.ok, true);
  assert.deepEqual(asked, [target(false).url]);
});

test("a robots.txt lookup failure is a failed read", async () => {
  const robots: Robots = { allowed: async () => { throw new Error("fetch failed"); } };
  assert.deepEqual(await new LivePageReader(fetcher(200, LONG), renderer(""), robots).read(target(false)), { ok: false, reason: "fetch failed: fetch failed" });
});
