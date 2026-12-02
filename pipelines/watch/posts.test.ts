import { test } from "node:test";
import assert from "node:assert/strict";
import type { Lead } from "../leads/types.js";
import type { FeedItem } from "./feeds.js";
import { CARD, deps, OLD_PAGE, seen } from "./fixtures.js";
import { handlePost, type PostDeps } from "./posts.js";

const POST: FeedItem = { guid: "g1", title: "Amex Gold fee going to $350", link: "https://blog.test/gold-350", summary: "", published: "2026-12-07" };
const POST_TEXT = `${"On December 3, 2026 the Amex Gold annual fee went from $325 to $350 for new applicants. ".repeat(10)}`;
const LEAD: Lead = { path: "/annual_fee", audience: "new", date: "2026-12-03", from: { amount_minor: 32500, points: null, spend_minor: null, months: null, bps: null }, to: { amount_minor: 35000, points: null, spend_minor: null, months: null, bps: null }, source_url: POST.link, source_kind: "blog", quote: null };

function postDeps(over: Partial<PostDeps> = {}) {
  const page = deps();
  const d: PostDeps = { page, targets: [CARD], readPost: async () => POST_TEXT, leads: { extract: async () => [LEAD] }, program: () => "us/programs/amex-mr", ...over };
  return { d, page };
}

test("an out-of-scope post does nothing", async () => {
  const { d, page } = postDeps();
  assert.equal(await handlePost(POST, { in_scope: false, kind: "other", card_ids: [] }, d), "ignored");
  assert.equal(page.forge.issues.length + page.forge.prs.size, 0);
});

test("a post about a tracked card re-checks its page, then its lead narrows the watcher's window", async () => {
  const { d, page } = postDeps();
  await seen(page, OLD_PAGE, "2026-11-30");
  assert.equal(await handlePost(POST, { in_scope: true, kind: "card-change", card_ids: ["us/cards/amex/gold"] }, d), "pr");
  const timeline = JSON.parse(page.forge.prs.get("watch/us-cards-amex-gold")?.content ?? "{}");
  assert.equal(timeline.events[0].effective, "2026-12-03");
  assert.equal(timeline.events[0].sources.at(-1).url, POST.link);
});

test("a post whose leads apply to nothing becomes a lead issue with the reasons", async () => {
  const { d, page } = postDeps({ leads: { extract: async () => [{ ...LEAD, date: "2020-01-01" }] } });
  await seen(page, OLD_PAGE, "2026-11-30");
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  assert.equal(await handlePost(POST, { in_scope: true, kind: "card-change", card_ids: ["us/cards/amex/gold"] }, d), "issue");
  assert.equal(page.forge.issues[0].title, "Lead: Amex Gold fee going to $350");
  assert.deepEqual(page.forge.issues[0].labels, ["watcher", "lead"]);
});

test("a new-card post becomes a lead issue without any page check", async () => {
  const { d, page } = postDeps();
  assert.equal(await handlePost({ ...POST, title: "New Citi card" }, { in_scope: true, kind: "new-card", card_ids: [] }, d), "issue");
  assert.equal(page.extractCalls.length, 0);
});

test("the same post handled twice opens one issue and adds no duplicate events", async () => {
  const { d, page } = postDeps({ leads: { extract: async () => [{ ...LEAD, date: "2020-01-01" }] } });
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  await seen(page, OLD_PAGE, "2026-11-30");
  const verdict = { in_scope: true, kind: "card-change" as const, card_ids: ["us/cards/amex/gold"] };
  await handlePost(POST, verdict, d);
  await handlePost(POST, verdict, d);
  assert.equal(page.forge.issues.length, 1);
});

test("ids the classifier made up are ignored", async () => {
  const { d, page } = postDeps();
  assert.equal(await handlePost(POST, { in_scope: true, kind: "card-change", card_ids: ["us/cards/amex/made-up"] }, d), "issue");
  assert.equal(page.extractCalls.length, 0);
});
