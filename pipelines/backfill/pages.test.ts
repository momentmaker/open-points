import { test } from "node:test";
import assert from "node:assert/strict";
import { snap } from "./fixtures.js";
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
