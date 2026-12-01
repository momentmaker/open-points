import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BudgetExceededError } from "../extract/budget.js";
import { DiskCache } from "../fetch/cache.js";
import { MemoryHostClock } from "../fetch/http.js";
import { ArchiveBlockedError, PacedRenderer, type Renderer } from "./render.js";

const PAGE = `<p>${"Annual Fee: $695. ".repeat(40)}</p>`;
const snap = (timestamp: string) => ({ timestamp, original: "https://www.americanexpress.com/us/credit-cards/card/platinum/", digest: timestamp });

function harness(results: (string | Error)[], hostClock = new MemoryHostClock(), time = { now: 0 }) {
  const sleeps: number[] = [];
  let calls = 0;
  const inner: Renderer = {
    render: async () => {
      calls += 1;
      const next = results.shift() ?? PAGE;
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const renderer = new PacedRenderer({
    inner,
    cache: new DiskCache(mkdtempSync(join(tmpdir(), "op-render-"))),
    hostClock,
    now: () => time.now,
    sleep: async (ms) => {
      sleeps.push(ms);
      time.now += ms;
    },
  });
  return { renderer, sleeps, calls: () => calls };
}

test("a cached render is returned without rendering or waiting", async () => {
  const { renderer, sleeps, calls } = harness([PAGE]);
  await renderer.render(snap("20231001025500"));
  assert.equal(await renderer.render(snap("20231001025500")), PAGE);
  assert.equal(calls(), 1);
  assert.deepEqual(sleeps, []);
  assert.equal(renderer.isCached(snap("20231001025500")), true);
  assert.equal(renderer.isCached(snap("20251001000147")), false);
});

test("renders are spaced a minute apart", async () => {
  const { renderer, sleeps } = harness([]);
  await renderer.render(snap("20231001025500"));
  await renderer.render(snap("20251001000147"));
  assert.deepEqual(sleeps, [60_000]);
  assert.equal(renderer.renders, 2);
});

test("spacing holds across renderers that share a clock", async () => {
  const clock = new MemoryHostClock();
  const time = { now: 0 };
  const a = harness([], clock, time);
  const b = harness([], clock, time);
  await a.renderer.render(snap("20231001025500"));
  await b.renderer.render(snap("20251001000147"));
  assert.deepEqual(b.sleeps, [60_000]);
});

test("a refused connection waits five minutes and retries once", async () => {
  const { renderer, sleeps, calls } = harness([new Error("page.goto: net::ERR_CONNECTION_REFUSED at https://web.archive.org/web/x"), PAGE]);
  assert.equal(await renderer.render(snap("20231001025500")), PAGE);
  assert.equal(calls(), 2);
  assert.ok(sleeps.includes(300_000));
});

test("a second refusal stops the run like a spent budget", async () => {
  const refused = () => new Error("net::ERR_CONNECTION_REFUSED");
  const { renderer } = harness([refused(), refused()]);
  await assert.rejects(renderer.render(snap("20231001025500")), (error: Error) => {
    assert.ok(error instanceof ArchiveBlockedError);
    assert.ok(error instanceof BudgetExceededError);
    return true;
  });
});

test("other render errors are passed on without a retry", async () => {
  const { renderer, calls } = harness([new Error("Target page, context or browser has been closed")]);
  await assert.rejects(renderer.render(snap("20231001025500")), /has been closed/);
  assert.equal(calls(), 1);
});

test("a render that comes back blank is not cached, so the next run tries again", async () => {
  const { renderer, calls } = harness(["<div id='root'></div>", PAGE]);
  await renderer.render(snap("20211109142945"));
  assert.equal(renderer.isCached(snap("20211109142945")), false);
  await renderer.render(snap("20211109142945"));
  assert.equal(calls(), 2);
  assert.equal(renderer.isCached(snap("20211109142945")), true);
});

test("a page that rendered blank twice is not rendered again", async () => {
  const blank = "<div id='root'></div>";
  const { renderer, calls } = harness([blank, blank, PAGE]);
  await renderer.render(snap("20231001025500"));
  await renderer.render(snap("20231001025500"));
  assert.equal(await renderer.render(snap("20231001025500")), blank);
  assert.equal(calls(), 2);
  assert.equal(renderer.isCached(snap("20231001025500")), true);
});

test("an archive 429 or 5xx is retried like a refused connection", async () => {
  const { renderer, sleeps } = harness([new Error("archive returned HTTP 429"), PAGE]);
  assert.equal(await renderer.render(snap("20231001025500")), PAGE);
  assert.ok(sleeps.includes(300_000));
});
