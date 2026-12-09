import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryHostClock } from "../fetch/http.js";
import type { LivePages, LiveRead } from "../watch/live.js";
import type { WatchTarget } from "../watch/targets.js";
import { obs, snap } from "./fixtures.js";
import { liveUrlFor, PacedLiveRenderer, readLive } from "./live.js";

const ID = "us/cards/barclays/jetblue-plus";
const OLD = "https://cards.example.com/old-card/";
const NEW = "https://cards.example.com/card/";
const STOP = /live page unavailable \(.+\); add current state by hand/;

function pages(reads: Record<string, LiveRead>, seen: WatchTarget[] = []): LivePages {
  return {
    read: async (target) => {
      seen.push(target);
      return reads[target.url];
    },
  };
}

async function liveBlock(...args: Parameters<typeof readLive>): Promise<string | null> {
  const read = await readLive(...args);
  return read.ok ? null : read.message;
}

const ok: LiveRead = { ok: true, text: "JetBlue Plus Card earns 6X points" };
const failed = (reason: string): LiveRead => ({ ok: false, reason });

test("a card whose pages read normally is not stopped", async () => {
  assert.equal(await liveBlock(pages({ [OLD]: ok, [NEW]: ok }), ID, [OLD, NEW], false), null);
});

test("a 403 stops the card and names the reason and the page", async () => {
  const message = await liveBlock(pages({ [NEW]: failed("status 403") }), ID, [NEW], false);
  assert.equal(message, `${ID}: live page unavailable (status 403); add current state by hand. ${NEW} could not be read, so no history is built from its archived copies.`);
});

test("a 404 stops the card", async () => {
  assert.match((await liveBlock(pages({ [NEW]: failed("status 404") }), ID, [NEW], false)) ?? "", STOP);
});

test("a blank page stops the card", async () => {
  assert.match((await liveBlock(pages({ [NEW]: failed("blank page") }), ID, [NEW], false)) ?? "", STOP);
});

test("a page robots.txt disallows stops the card", async () => {
  assert.match((await liveBlock(pages({ [NEW]: failed(`robots.txt disallows ${NEW}`) }), ID, [NEW], false)) ?? "", STOP);
});

test("a bot challenge stops the card", async () => {
  assert.match((await liveBlock(pages({ [NEW]: failed("blocked: the site served a bot challenge") }), ID, [NEW], false)) ?? "", STOP);
});

test("a reset connection stops the card", async () => {
  assert.match((await liveBlock(pages({ [NEW]: failed("fetch failed: fetch failed") }), ID, [NEW], false)) ?? "", STOP);
});

test("a failed render stops the card", async () => {
  assert.match((await liveBlock(pages({ [NEW]: failed("render failed: page returned HTTP 403") }), ID, [NEW], true)) ?? "", STOP);
});

test("one unavailable page among several stops the card", async () => {
  const message = await liveBlock(pages({ [OLD]: ok, [NEW]: failed("status 410") }), ID, [OLD, NEW], false);
  assert.ok(message?.includes(NEW));
});

test("each page is read live with the target's render flag", async () => {
  const seen: WatchTarget[] = [];
  await liveBlock(pages({ [NEW]: ok }, seen), ID, [NEW], true);
  assert.deepEqual(seen.map((t) => [t.url, t.render, t.id]), [[NEW, true, ID]]);
});

test("live renders of one host wait for the host's turn", async () => {
  const clock = new MemoryHostClock();
  const slept: number[] = [];
  let now = 1_000;
  const renderer = new PacedLiveRenderer({
    inner: { renderUrl: async (url) => `<p>${url}</p>` },
    hostClock: clock,
    minIntervalMs: 5000,
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
    now: () => now,
  });
  await renderer.renderUrl(OLD);
  now += 1000;
  assert.equal(await renderer.renderUrl(NEW), `<p>${NEW}</p>`);
  assert.deepEqual(slept, [4000]);
});

test("the live pages' text is kept for the backfill's final reading", async () => {
  const read = await readLive(pages({ [OLD]: ok, [NEW]: { ok: true, text: "JetBlue Plus Card earns 3X points" } }), ID, [OLD, NEW], false);
  assert.deepEqual(read, { ok: true, texts: new Map([[OLD, ok.text], [NEW, "JetBlue Plus Card earns 3X points"]]) });
});

test("an unavailable live page gives the stop message instead of text", async () => {
  const read = await readLive(pages({ [NEW]: failed("status 403") }), ID, [NEW], false);
  assert.equal(read.ok, false);
  assert.match(read.ok ? "" : read.message, STOP);
});

const at = (timestamp: string, original: string) => ({ ...obs(timestamp, {}), snapshot: snap(timestamp, original) });

test("the live reading comes from the page the newest snapshot was taken of", () => {
  const observations = [at("20190101000000", NEW), at("20200101000000", "http://www.cards.example.com/OLD-card?src=x"), at("20210101000000", "https://cards.example.com/old-card")];
  assert.equal(liveUrlFor([OLD, NEW], observations), OLD);
});

test("the live reading falls back to the target's last page when no snapshot matches one", () => {
  assert.equal(liveUrlFor([OLD, NEW], [at("20210101000000", "https://elsewhere.example.com/")]), NEW);
  assert.equal(liveUrlFor([OLD, NEW], []), NEW);
});
