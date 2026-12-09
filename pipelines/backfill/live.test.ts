import { test } from "node:test";
import assert from "node:assert/strict";
import type { LivePages, LiveRead } from "../watch/live.js";
import type { WatchTarget } from "../watch/targets.js";
import { LIVE_BLOCKED, liveBlock } from "./live.js";

const ID = "us/cards/barclays/jetblue-plus";
const OLD = "https://cards.example.com/old-card/";
const NEW = "https://cards.example.com/card/";

function pages(reads: Record<string, LiveRead>, seen: WatchTarget[] = []): LivePages {
  return {
    read: async (target) => {
      seen.push(target);
      return reads[target.url];
    },
  };
}

const ok: LiveRead = { ok: true, text: "JetBlue Plus Card earns 6X points" };
const failed = (reason: string): LiveRead => ({ ok: false, reason });

test("a card whose pages read normally is not blocked", async () => {
  assert.equal(await liveBlock(pages({ [OLD]: ok, [NEW]: ok }), ID, [OLD, NEW], false), null);
});

test("a page robots.txt disallows stops the card", async () => {
  const message = await liveBlock(pages({ [NEW]: failed(`robots.txt disallows ${NEW}`) }), ID, [NEW], false);
  assert.match(message ?? "", new RegExp(LIVE_BLOCKED));
});

test("a 403 stops the card and names the page and the reason", async () => {
  const message = await liveBlock(pages({ [NEW]: failed("status 403") }), ID, [NEW], false);
  assert.equal(message, `${ID}: ${LIVE_BLOCKED}. ${NEW} could not be read (status 403), so no history is built from its archived copies.`);
});

test("a bot challenge stops the card", async () => {
  const message = await liveBlock(pages({ [NEW]: failed("blocked: the site served a bot challenge") }), ID, [NEW], false);
  assert.match(message ?? "", new RegExp(LIVE_BLOCKED));
});

test("a reset connection stops the card", async () => {
  const message = await liveBlock(pages({ [NEW]: failed("fetch failed: fetch failed") }), ID, [NEW], false);
  assert.match(message ?? "", new RegExp(LIVE_BLOCKED));
});

test("a failed render stops the card", async () => {
  const message = await liveBlock(pages({ [NEW]: failed("render failed: page returned HTTP 403") }), ID, [NEW], true);
  assert.match(message ?? "", new RegExp(LIVE_BLOCKED));
});

test("a retired page (404 or 410) is not a block", async () => {
  assert.equal(await liveBlock(pages({ [OLD]: failed("status 404"), [NEW]: failed("status 410") }), ID, [OLD, NEW], false), null);
});

test("one blocked page among several stops the card", async () => {
  const message = await liveBlock(pages({ [OLD]: failed("status 404"), [NEW]: failed("status 403") }), ID, [OLD, NEW], false);
  assert.match(message ?? "", new RegExp(NEW.replace(/[.]/g, "\\.")));
});

test("each page is read live with the target's render flag", async () => {
  const seen: WatchTarget[] = [];
  await liveBlock(pages({ [NEW]: ok }, seen), ID, [NEW], true);
  assert.deepEqual(seen.map((t) => [t.url, t.render, t.id]), [[NEW, true, ID]]);
});
