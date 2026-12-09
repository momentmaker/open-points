import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiskCache } from "./cache.js";
import { DiskHostClock, MemoryHostClock, PoliteFetcher, USER_AGENT, type FetchLike } from "./http.js";

function harness(statuses: number[], minIntervalMs = 2000, maxRetries = 3, retryAfter?: string, hostClock?: MemoryHostClock) {
  let clock = 0;
  const sleeps: number[] = [];
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const queue = [...statuses];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const status = queue.shift() ?? 200;
    const body = `body ${status} for ${url}`;
    const headers = { get: (name: string) => (retryAfter && name.toLowerCase() === "retry-after" && status !== 200 ? retryAfter : null) };
    return { status, headers, text: async () => body, arrayBuffer: async () => new TextEncoder().encode(body).buffer as ArrayBuffer };
  };
  const cache = new DiskCache(mkdtempSync(join(tmpdir(), "op-cache-")));
  const fetcher = new PoliteFetcher({
    cache,
    fetch,
    minIntervalMs,
    maxRetries,
    hostClock,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  return { fetcher, cache, sleeps, calls, time: () => clock };
}

test("a cached URL is returned without a network request", async () => {
  const { fetcher, cache, calls } = harness([]);
  cache.set({ url: "https://a.test/x", status: 200, fetchedAt: "2026-01-01T00:00:00.000Z", body: "cached" });
  assert.equal((await fetcher.get("https://a.test/x")).body, "cached");
  assert.equal(calls.length, 0);
});

test("a successful response is cached for the next run", async () => {
  const { fetcher, cache } = harness([200]);
  await fetcher.get("https://a.test/x");
  assert.equal(cache.get("https://a.test/x")?.body, "body 200 for https://a.test/x");
});

test("requests send the open-points user agent", async () => {
  const { fetcher, calls } = harness([200]);
  await fetcher.get("https://a.test/x");
  assert.equal(calls[0].headers["user-agent"], USER_AGENT);
});

test("requests to the same host wait the minimum interval", async () => {
  const { fetcher, sleeps } = harness([200, 200]);
  await fetcher.get("https://a.test/1");
  await fetcher.get("https://a.test/2");
  assert.deepEqual(sleeps, [2000]);
});

test("bytes are fetched with the user agent, after the host's minimum interval, and not cached", async () => {
  const { fetcher, sleeps, calls, cache } = harness([200, 200]);
  await fetcher.get("https://a.test/page");
  const response = await fetcher.getBytes("https://a.test/chart.pdf");
  assert.deepEqual({ status: response.status, text: new TextDecoder().decode(response.bytes) }, { status: 200, text: "body 200 for https://a.test/chart.pdf" });
  assert.equal(calls[1].headers["user-agent"], USER_AGENT);
  assert.deepEqual(sleeps, [2000]);
  assert.equal(cache.get("https://a.test/chart.pdf"), null);
});

test("a bytes request that gets a 503 is retried with backoff", async () => {
  const { fetcher, calls } = harness([503, 200]);
  assert.equal((await fetcher.getBytes("https://a.test/chart.pdf")).status, 200);
  assert.equal(calls.length, 2);
});

test("requests to different hosts are not delayed", async () => {
  const { fetcher, sleeps } = harness([200, 200]);
  await fetcher.get("https://a.test/1");
  await fetcher.get("https://b.test/1");
  assert.deepEqual(sleeps, []);
});

test("a 429 is retried with backoff and then succeeds", async () => {
  const { fetcher, sleeps, calls } = harness([429, 200]);
  const response = await fetcher.get("https://a.test/x");
  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
  assert.deepEqual(sleeps, [4000]);
});

test("after the last retry the error is returned and not cached", async () => {
  const { fetcher, cache } = harness([503, 503], 2000, 1);
  assert.equal((await fetcher.get("https://a.test/x")).status, 503);
  assert.equal(cache.get("https://a.test/x"), null);
});

test("a 404 is cached and not retried", async () => {
  const { fetcher, cache, calls } = harness([404]);
  assert.equal((await fetcher.get("https://a.test/gone")).status, 404);
  assert.equal(calls.length, 1);
  assert.equal(cache.get("https://a.test/gone")?.status, 404);
});

function flakyHarness(failures: number, maxRetries = 3) {
  let clock = 0;
  let calls = 0;
  const sleeps: number[] = [];
  const fetch: FetchLike = async () => {
    calls += 1;
    if (calls <= failures) throw new TypeError("fetch failed");
    return { status: 200, text: async () => "ok", arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const cache = new DiskCache(mkdtempSync(join(tmpdir(), "op-cache-")));
  const fetcher = new PoliteFetcher({
    cache,
    fetch,
    minIntervalMs: 2000,
    maxRetries,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  return { fetcher, sleeps, calls: () => calls };
}

test("a refused connection waits a minute, then longer, before retrying", async () => {
  const { fetcher, sleeps, calls } = flakyHarness(2);
  assert.equal((await fetcher.get("https://a.test/x")).body, "ok");
  assert.equal(calls(), 3);
  assert.deepEqual(sleeps, [60_000, 120_000]);
});

test("a connection that keeps failing throws after the last retry", async () => {
  const { fetcher, calls } = flakyHarness(5, 2);
  await assert.rejects(fetcher.get("https://a.test/x"), /fetch failed/);
  assert.equal(calls(), 3);
});

test("the default spacing between requests to one host is five seconds", async () => {
  let clock = 0;
  const sleeps: number[] = [];
  const fetcher = new PoliteFetcher({
    cache: new DiskCache(mkdtempSync(join(tmpdir(), "op-cache-"))),
    fetch: async () => ({ status: 200, text: async () => "ok", arrayBuffer: async () => new ArrayBuffer(0) }),
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  await fetcher.get("https://a.test/1");
  await fetcher.get("https://a.test/2");
  assert.deepEqual(sleeps, [5000]);
});

function clockedFetcher(hostClock: MemoryHostClock | DiskHostClock, time: { now: number }, sleeps: number[]) {
  return new PoliteFetcher({
    cache: new DiskCache(mkdtempSync(join(tmpdir(), "op-cache-"))),
    fetch: async () => ({ status: 200, text: async () => "ok", arrayBuffer: async () => new ArrayBuffer(0) }),
    minIntervalMs: 2000,
    hostClock,
    now: () => time.now,
    sleep: async (ms) => {
      sleeps.push(ms);
      time.now += ms;
    },
  });
}

test("fetchers that share a host clock keep their spacing", async () => {
  const time = { now: 0 };
  const sleeps: number[] = [];
  const shared = new MemoryHostClock();
  await clockedFetcher(shared, time, sleeps).get("https://a.test/1");
  await clockedFetcher(shared, time, sleeps).get("https://a.test/2");
  assert.deepEqual(sleeps, [2000]);
});

test("a disk host clock remembers the last request across instances", () => {
  const dir = mkdtempSync(join(tmpdir(), "op-hosts-"));
  new DiskHostClock(dir).mark("web.archive.org", 1234);
  assert.equal(new DiskHostClock(dir).last("web.archive.org"), 1234);
  assert.equal(new DiskHostClock(dir).last("other.test"), undefined);
});

test("concurrent requests to one host are spaced one after another", async () => {
  const time = { now: 0 };
  const sleeps: number[] = [];
  const fetcher = clockedFetcher(new MemoryHostClock(), time, sleeps);
  await Promise.all(["1", "2", "3"].map((n) => fetcher.get(`https://a.test/${n}`)));
  assert.deepEqual(sleeps, [2000, 2000]);
});

test("a 429 with Retry-After seconds waits that long instead of the backoff", async () => {
  const { fetcher, sleeps } = harness([429, 200], 2000, 3, "90");
  assert.equal((await fetcher.get("https://a.test/x")).status, 200);
  assert.deepEqual(sleeps, [90_000]);
});

test("a 503 with a Retry-After HTTP date waits until that date", async () => {
  const { fetcher, sleeps } = harness([503, 200], 2000, 3, "Thu, 01 Jan 1970 00:02:00 GMT");
  await fetcher.get("https://a.test/x");
  assert.deepEqual(sleeps, [120_000]);
});

test("a Retry-After beyond the cap is cut to fifteen minutes", async () => {
  const { fetcher, sleeps } = harness([429, 200], 2000, 3, "86400");
  await fetcher.get("https://a.test/x");
  assert.deepEqual(sleeps, [15 * 60_000]);
});

test("an unreadable Retry-After falls back to the backoff", async () => {
  const { fetcher, sleeps } = harness([429, 200], 2000, 3, "soon");
  await fetcher.get("https://a.test/x");
  assert.deepEqual(sleeps, [4000]);
});

test("a Retry-After on the final 429 still holds back later requests to that host", async () => {
  const { fetcher, sleeps } = harness([429, 200], 2000, 0, "60");
  assert.equal((await fetcher.get("https://a.test/x")).status, 429);
  await fetcher.get("https://a.test/y");
  assert.deepEqual(sleeps, [60_000]);
});

test("a host with its own interval is spaced by that interval, other hosts by the default", async () => {
  let clock = 0;
  const sleeps: number[] = [];
  const fetch: FetchLike = async () => ({ status: 200, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) });
  const fetcher = new PoliteFetcher({
    cache: new DiskCache(mkdtempSync(join(tmpdir(), "op-cache-"))),
    fetch,
    minIntervalMs: 2000,
    hostIntervalMs: { "slow.test": 15_000 },
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  await fetcher.get("https://slow.test/a");
  await fetcher.get("https://slow.test/b");
  await fetcher.get("https://fast.test/a");
  await fetcher.get("https://fast.test/b");
  assert.deepEqual(sleeps, [15_000, 2000]);
});
