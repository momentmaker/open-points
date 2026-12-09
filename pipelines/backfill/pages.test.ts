import { test } from "node:test";
import assert from "node:assert/strict";
import { snap } from "./fixtures.js";
import { ArchiveBlockedError } from "../render/render.js";
import { RateLimitedError } from "../fetch/http.js";
import { RawPageSource, RenderedPageSource } from "./pages.js";

test("a raw page that isn't a 200 is skipped with its status", async () => {
  const pages = new RawPageSource({ get: async (url) => ({ url, status: 404, fetchedAt: "", body: "" }) });
  assert.deepEqual(await pages.read(snap("20231001025500")), { ok: false, reason: "status 404" });
});

test("a raw page is read as text from the raw snapshot", async () => {
  const urls: string[] = [];
  const pages = new RawPageSource({
    get: async (url) => {
      urls.push(url);
      return { url, status: 200, fetchedAt: "", body: "<p>Annual fee</p><p>$95</p>" };
    },
  });
  assert.deepEqual(await pages.read(snap("20231001025500")), { ok: true, text: "Annual fee\n$95" });
  assert.match(urls[0], /\/web\/20231001025500id_\//);
});

test("a rendered page is read as text from the renderer", async () => {
  const pages = new RenderedPageSource({ render: async () => "<div>Annual Fee: $695</div><script>x()</script>" });
  assert.deepEqual(await pages.read(snap("20231001025500")), { ok: true, text: "Annual Fee: $695" });
});

test("a rendered page reports the dates of the data it was served", async () => {
  const pages = new RenderedPageSource({
    render: async () => "<p>Annual Fee: $695</p>\n<!-- open-points:data-captures 20210411090428 20210827120000 -->",
  });
  assert.deepEqual(await pages.read(snap("20210411090428")), {
    ok: true,
    text: "Annual Fee: $695",
    dataFrom: "2021-04-11",
    dataUntil: "2021-08-27",
  });
});

test("a render that fails is a skipped page, but an archive block still stops the run", async () => {
  const failing = new RenderedPageSource({ render: async () => Promise.reject(new Error("page.goto: net::ERR_TIMED_OUT")) });
  const read = await failing.read(snap("20231001025500"));
  assert.equal(read.ok, false);
  assert.match(read.ok ? "" : read.reason, /render failed: page.goto: net::ERR_TIMED_OUT/);
  const blocked = new RenderedPageSource({ render: async () => Promise.reject(new ArchiveBlockedError("refused twice")) });
  await assert.rejects(blocked.read(snap("20231001025500")), ArchiveBlockedError);
});

test("a raw page answered with 429 stops the run instead of being skipped", async () => {
  const pages = new RawPageSource({ get: async (url) => ({ url, status: 429, fetchedAt: "", body: "" }) });
  await assert.rejects(pages.read(snap("20231001025500")), RateLimitedError);
});
