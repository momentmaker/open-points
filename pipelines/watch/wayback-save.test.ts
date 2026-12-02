import { test } from "node:test";
import assert from "node:assert/strict";
import { savePage } from "./wayback-save.js";

const response = (status: number, headers: Record<string, string>) => ({ status, headers: { get: (n: string) => headers[n.toLowerCase()] ?? null } });

test("a save returns the archived copy's URL from the redirect", async () => {
  const url = await savePage("https://x/gold", async () => response(302, { location: "https://web.archive.org/web/20261207060102/https://x/gold" }));
  assert.equal(url, "https://web.archive.org/web/20261207060102/https://x/gold");
});

test("a relative content-location is made absolute", async () => {
  const url = await savePage("https://x/gold", async () => response(200, { "content-location": "/web/20261207060102/https://x/gold" }));
  assert.equal(url, "https://web.archive.org/web/20261207060102/https://x/gold");
});

test("a refused or failed save returns null", async () => {
  assert.equal(await savePage("https://x", async () => response(429, {})), null);
  assert.equal(await savePage("https://x", async () => { throw new Error("timeout"); }), null);
});

test("a save is given a timeout signal so it cannot hang", async () => {
  let signal: AbortSignal | undefined;
  await savePage("https://x", async (_url, init) => {
    signal = init.signal;
    return response(302, {});
  });
  assert.ok(signal instanceof AbortSignal);
});
