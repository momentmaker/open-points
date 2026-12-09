import { test } from "node:test";
import assert from "node:assert/strict";
import type { Lead } from "../leads/types.js";
import type { FeedItem } from "./feeds.js";
import { BudgetExceededError } from "../extract/budget.js";
import { ScriptedClassifier, type Classification } from "./feeds.js";
import { CARD, CARD2, deps, OLD_PAGE, seen } from "./fixtures.js";
import { handlePost, runFeeds, type PostDeps } from "./posts.js";
import type { WatchConfig } from "./status.js";
import type { WatchTarget } from "./targets.js";

const POST: FeedItem = { guid: "g1", title: "Amex Gold fee going to $350", link: "https://blog.test/gold-350", summary: "", published: "2026-12-07" };
const POST_TEXT = `${"On December 3, 2026 the Amex Gold annual fee went from $325 to $350 for new applicants. ".repeat(10)}`;
const LEAD: Lead = { path: "/annual_fee", audience: "new", date: "2026-12-03", from: { amount_minor: 32500, points: null, spend_minor: null, months: null, bps: null }, to: { amount_minor: 35000, points: null, spend_minor: null, months: null, bps: null }, source_url: POST.link, source_kind: "blog", quote: null };

function postDeps(over: Partial<PostDeps> = {}) {
  const page = deps();
  const targets = over.targets ?? [CARD];
  const tracked = targets.map((t) => ({ id: t.id, name: t.name }));
  const d: PostDeps = { page, targets, tracked, readPost: async () => POST_TEXT, leads: { extract: async () => [LEAD] }, program: () => "us/programs/amex-mr", ...over };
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
  const prsAfterFirst = JSON.stringify([...page.forge.prs.entries()]);
  await handlePost(POST, verdict, d);
  assert.equal(page.forge.issues.length, 1);
  assert.equal(JSON.stringify([...page.forge.prs.entries()]), prsAfterFirst);
});

test("ids the classifier made up are ignored", async () => {
  const { d, page } = postDeps();
  assert.equal(await handlePost(POST, { in_scope: true, kind: "card-change", card_ids: ["us/cards/amex/made-up"] }, d), "ignored");
  assert.equal(page.extractCalls.length, 0);
  assert.equal(page.forge.issues.length, 0);
});

const MR: WatchTarget = { kind: "program", id: "us/programs/amex-mr", file: "data/us/programs/amex-mr.json", name: "Amex Membership Rewards", url: "https://www.americanexpress.com/mr/", render: false, program: null };

test("a transfer-bonus post naming no tracked program is ignored", async () => {
  const { d, page } = postDeps({ targets: [CARD, MR] });
  assert.equal(await handlePost(POST, { in_scope: true, kind: "transfer-bonus", card_ids: [] }, d), "ignored");
  assert.equal(page.forge.issues.length, 0);
});

test("a transfer-bonus post naming a tracked program opens a lead issue", async () => {
  const { d, page } = postDeps({ targets: [CARD, MR] });
  assert.equal(await handlePost(POST, { in_scope: true, kind: "transfer-bonus", card_ids: ["us/programs/amex-mr"] }, d), "issue");
  assert.equal(page.forge.issues.length, 1);
});

test("a post naming a tracked program whose page isn't watched still opens a lead issue", async () => {
  const { d, page } = postDeps({ targets: [CARD], tracked: [{ id: CARD.id, name: CARD.name }, { id: MR.id, name: MR.name }] });
  assert.equal(await handlePost(POST, { in_scope: true, kind: "devaluation", card_ids: [MR.id] }, d), "issue");
  assert.equal(page.forge.issues.length, 1);
});

test("a blog summary naming a user is shown in a fenced block", async () => {
  const { d, page } = postDeps();
  await handlePost({ ...POST, summary: "thanks @someone ```evil``` ok" }, { in_scope: true, kind: "new-card", card_ids: [] }, d);
  const body = page.forge.issues[0].body;
  assert.match(body, /```text\nthanks @someone evil ok\n```/);
});

const GOLD_VERDICT = { in_scope: true, kind: "card-change" as const, card_ids: ["us/cards/amex/gold"] };

test("the same applied post handled twice changes nothing the second time", async () => {
  const { d, page } = postDeps();
  await seen(page, OLD_PAGE, "2026-11-30");
  assert.equal(await handlePost(POST, GOLD_VERDICT, d), "pr");
  const first = page.forge.prs.get("watch/us-cards-amex-gold")?.content;
  const events = JSON.parse(first ?? "{}").events.length;
  assert.equal(await handlePost(POST, GOLD_VERDICT, d), "pr");
  assert.equal(page.forge.issues.length, 0);
  assert.equal(page.forge.prs.get("watch/us-cards-amex-gold")?.content, first);
  assert.equal(JSON.parse(page.forge.prs.get("watch/us-cards-amex-gold")?.content ?? "{}").events.length, events);
});

test("a post naming two cards opens a PR for one and a lead issue naming the other", async () => {
  const { d, page } = postDeps({
    targets: [CARD, CARD2],
    leads: { extract: async (_post, card) => [card.name.includes("Green") ? { ...LEAD, date: "2020-01-01" } : LEAD] },
  });
  await seen(page, OLD_PAGE, "2026-11-30");
  const verdict = { in_scope: true, kind: "card-change" as const, card_ids: ["us/cards/amex/gold", "us/cards/amex/green"] };
  assert.equal(await handlePost(POST, verdict, d), "pr");
  assert.ok(page.forge.prs.has("watch/us-cards-amex-gold"));
  const issue = page.forge.issues.find((i) => i.title === "Lead: Amex Gold fee going to $350");
  assert.match(issue?.body ?? "", /us\/cards\/amex\/green/);
});

test("a card whose post yields no leads is named in the lead issue", async () => {
  const { d, page } = postDeps({ leads: { extract: async () => [] } });
  await seen(page, OLD_PAGE, "2026-11-30");
  assert.equal(await handlePost(POST, GOLD_VERDICT, d), "issue");
  assert.match(page.forge.issues[0].body, /no dated change for us\/cards\/amex\/gold was found in the post/);
});

const CONFIG: WatchConfig = { monthly_cap_usd: 30, pages_run_usd: 10, feeds_run_usd: 3, stale_days: 14, feeds_seen_days: 90 };
const rss = (...guids: string[]) => `<rss><channel>${guids.map((g) => `<item><title>Post ${g}</title><link>https://blog.test/${g}</link><guid>${g}</guid></item>`).join("")}</channel></rss>`;
const IGNORE: Classification = { in_scope: false, kind: "other", card_ids: [] };

const seenGuids = (page: { status: { feedsSeen: Record<string, string> } }) => Object.keys(page.status.feedsSeen).filter((g) => g !== "seed");

function feedDeps(classifier: ScriptedClassifier, fetchFeed: (url: string) => Promise<string | null>) {
  const { d, page } = postDeps();
  page.status.feedsSeen = { seed: "2026-12-01" };
  return { page, d: { ...d, classifier, fetchFeed } };
}

test("posts are marked seen only after they are handled, and a budget stop leaves the rest unseen", async () => {
  const classifier = { classify: async (item: { guid: string }): Promise<Classification> => { if (item.guid === "b") throw new BudgetExceededError("cap"); return IGNORE; } };
  const { page, d } = feedDeps(classifier as unknown as ScriptedClassifier, async () => rss("a", "b", "c"));
  await runFeeds([{ name: "Blog", url: "https://blog.test/feed" }], d, CONFIG);
  assert.deepEqual(seenGuids(page), ["a"]);
  assert.deepEqual(page.forge.issues.map((i) => i.title), ["Model budget reached for 2026-12"]);
});

test("one post failing does not stop the others", async () => {
  const classifier = { classify: async (item: { guid: string }): Promise<Classification> => { if (item.guid === "a") throw new Error("boom"); return IGNORE; } };
  const { page, d } = feedDeps(classifier as unknown as ScriptedClassifier, async () => rss("a", "b"));
  await runFeeds([{ name: "Blog", url: "https://blog.test/feed" }], d, CONFIG);
  assert.deepEqual(seenGuids(page), ["b"]);
});

test("a post that fails opens a feed post failure issue and stays unseen", async () => {
  const classifier = { classify: async (): Promise<Classification> => { throw new Error("boom"); } };
  const { page, d } = feedDeps(classifier as unknown as ScriptedClassifier, async () => rss("a"));
  await runFeeds([{ name: "Blog", url: "https://blog.test/feed" }], d, CONFIG);
  assert.deepEqual(seenGuids(page), []);
  assert.equal(page.forge.issues[0].title, "Feed post failed: Post a");
  assert.match(page.forge.issues[0].body, /https:\/\/blog.test\/a could not be handled: boom/);
});

test("a feed that cannot be fetched opens a feed failure issue and the next feed is still read", async () => {
  const { page, d } = feedDeps(new ScriptedClassifier([IGNORE]), async (url) => {
    if (url.endsWith("/a")) throw new Error("socket hang up");
    return rss("x");
  });
  await runFeeds([{ name: "Feed A", url: "https://blog.test/a" }, { name: "Feed B", url: "https://blog.test/b" }], d, CONFIG);
  assert.equal(page.forge.issues[0].title, "Feed failure: Feed A");
  assert.match(page.forge.issues[0].body, /socket hang up/);
  assert.deepEqual(seenGuids(page), ["x"]);
});

test("seen posts older than the limit are pruned", async () => {
  const { page, d } = feedDeps(new ScriptedClassifier([]), async () => rss());
  page.status.feedsSeen = { old: "2026-01-01", recent: "2026-12-01" };
  await runFeeds([{ name: "Blog", url: "https://blog.test/feed" }], d, CONFIG);
  assert.deepEqual(Object.keys(page.status.feedsSeen), ["recent"]);
});

test("the first feed run marks every current post seen without classifying any", async () => {
  let calls = 0;
  const classifier = { classify: async (): Promise<Classification> => { calls++; return IGNORE; } };
  const { page, d } = feedDeps(classifier as unknown as ScriptedClassifier, async () => rss("a", "b"));
  page.status.feedsSeen = {};
  const logged: string[] = [];
  page.log = (line) => logged.push(line);
  await runFeeds([{ name: "Blog", url: "https://blog.test/feed" }], d, CONFIG);
  assert.equal(calls, 0);
  assert.deepEqual(Object.keys(page.status.feedsSeen).sort(), ["a", "b"]);
  assert.equal(page.status.feedsSeen.a, "2026-12-07");
  assert.ok(logged.includes("first feed run: marked 2 posts as seen"));
});
