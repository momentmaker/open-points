import { test } from "node:test";
import assert from "node:assert/strict";
import type { Lead } from "../leads/types.js";
import type { FeedItem } from "./feeds.js";
import { BudgetExceededError } from "../extract/budget.js";
import { ScriptedClassifier, type Classification } from "./feeds.js";
import { formatJson } from "../../src/canonical.js";
import { CARD, CARD2, deps, GOLD_STATE, NEW_PAGE, OLD_PAGE, seen, TIMELINE } from "./fixtures.js";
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
  assert.equal(await handlePost(POST, { in_scope: false, kind: "other", card_ids: [], skip: "none" }, d), "ignored");
  assert.equal(page.forge.issues.length + page.forge.prs.size, 0);
});

test("a post about a tracked card re-checks its page, then its lead narrows the watcher's window", async () => {
  const { d, page } = postDeps();
  await seen(page, OLD_PAGE, "2026-11-30");
  assert.equal(await handlePost(POST, { in_scope: true, kind: "card-change", card_ids: ["us/cards/amex/gold"], skip: "none" }, d), "pr");
  const timeline = JSON.parse(page.forge.prs.get("watch/us-cards-amex-gold")?.content ?? "{}");
  assert.equal(timeline.events[0].effective, "2026-12-03");
  assert.equal(timeline.events[0].sources.at(-1).url, POST.link);
});

test("a post whose leads apply to nothing becomes a lead issue with the reasons", async () => {
  const { d, page } = postDeps({ leads: { extract: async () => [{ ...LEAD, date: "2020-01-01" }] } });
  await seen(page, OLD_PAGE, "2026-11-30");
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  assert.equal(await handlePost(POST, { in_scope: true, kind: "card-change", card_ids: ["us/cards/amex/gold"], skip: "none" }, d), "issue");
  assert.equal(page.forge.issues[0].title, "Lead: Amex Gold fee going to $350");
  assert.deepEqual(page.forge.issues[0].labels, ["watcher", "lead"]);
});

test("a new-card post becomes a lead issue without any page check", async () => {
  const { d, page } = postDeps();
  assert.equal(await handlePost({ ...POST, title: "New Citi card" }, { in_scope: true, kind: "new-card", card_ids: [], skip: "none" }, d), "issue");
  assert.equal(page.extractCalls.length, 0);
});

test("the same post handled twice opens one issue and adds no duplicate events", async () => {
  const { d, page } = postDeps({ leads: { extract: async () => [{ ...LEAD, date: "2020-01-01" }] } });
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  await seen(page, OLD_PAGE, "2026-11-30");
  const verdict = { in_scope: true, kind: "card-change" as const, card_ids: ["us/cards/amex/gold"], skip: "none" as const };
  await handlePost(POST, verdict, d);
  const prsAfterFirst = JSON.stringify([...page.forge.prs.entries()]);
  await handlePost(POST, verdict, d);
  assert.equal(page.forge.issues.length, 1);
  assert.equal(JSON.stringify([...page.forge.prs.entries()]), prsAfterFirst);
});

test("ids the classifier made up are ignored", async () => {
  const { d, page } = postDeps();
  assert.equal(await handlePost(POST, { in_scope: true, kind: "card-change", card_ids: ["us/cards/amex/made-up"], skip: "none" }, d), "ignored");
  assert.equal(page.extractCalls.length, 0);
  assert.equal(page.forge.issues.length, 0);
});

const MR: WatchTarget = { kind: "program", id: "us/programs/amex-mr", file: "data/us/programs/amex-mr.json", name: "Amex Membership Rewards", url: "https://www.americanexpress.com/mr/", render: false, program: null };

test("a transfer-bonus post naming no tracked program is ignored", async () => {
  const { d, page } = postDeps({ targets: [CARD, MR] });
  assert.equal(await handlePost(POST, { in_scope: true, kind: "transfer-bonus", card_ids: [], skip: "none" }, d), "ignored");
  assert.equal(page.forge.issues.length, 0);
});

test("a transfer-bonus post naming a tracked program opens a lead issue", async () => {
  const { d, page } = postDeps({ targets: [CARD, MR] });
  assert.equal(await handlePost(POST, { in_scope: true, kind: "transfer-bonus", card_ids: ["us/programs/amex-mr"], skip: "none" }, d), "issue");
  assert.equal(page.forge.issues.length, 1);
});

test("a post naming a tracked program whose page isn't watched still opens a lead issue", async () => {
  const { d, page } = postDeps({ targets: [CARD], tracked: [{ id: CARD.id, name: CARD.name }, { id: MR.id, name: MR.name }] });
  assert.equal(await handlePost(POST, { in_scope: true, kind: "devaluation", card_ids: [MR.id], skip: "none" }, d), "issue");
  assert.equal(page.forge.issues.length, 1);
});

test("a blog summary naming a user is shown in a fenced block", async () => {
  const { d, page } = postDeps();
  await handlePost({ ...POST, summary: "thanks @someone ```evil``` ok" }, { in_scope: true, kind: "new-card", card_ids: [], skip: "none" }, d);
  const body = page.forge.issues[0].body;
  assert.match(body, /```text\nthanks @someone evil ok\n```/);
});

const GOLD_VERDICT = { in_scope: true, kind: "card-change" as const, card_ids: ["us/cards/amex/gold"], skip: "none" as const };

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
  const verdict = { in_scope: true, kind: "card-change" as const, card_ids: ["us/cards/amex/gold", "us/cards/amex/green"], skip: "none" as const };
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
const IGNORE: Classification = { in_scope: false, kind: "other", card_ids: [], skip: "none" };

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

interface TriagedLead {
  issue: number;
  title: string;
  link: string;
  verdict: Classification;
}

const GOLD = CARD.id;
const UNITED = "global/programs/united-mileageplus";
const change = (skip: Classification["skip"]): Classification => ({ in_scope: true, kind: "card-change", card_ids: [GOLD], skip });
const noise = (skip: Classification["skip"], card_ids = [GOLD]): Classification => ({ in_scope: true, kind: "other", card_ids, skip });
const offerTier = (points: number) => ({ spend: { amount: 100000, currency: "USD" }, months: 3, rewards: [{ type: "points", points, program: "us/programs/amex-mr" }] });
const recordedOffers = (...points: number[]) => () => formatJson({ ...TIMELINE, initial: { ...TIMELINE.initial, state: { ...GOLD_STATE(), offers: { public: { tiers: points.map(offerTier), eligibility_text: null, via: null } } } } });

const TRIAGED_LEADS: TriagedLead[] = [
  { issue: 220, title: "Hilton Honors Amex Card Bonus: Points + Free Night Award Welcome Offers", link: "https://onemileatatime.com/reviews/credit-cards/american-express/hilton-amex-card-bonus/", verdict: change("none") },
  { issue: 153, title: "Chase Sapphire Reserve Card Bonus: 100K Points Welcome Offer", link: "https://onemileatatime.com/reviews/credit-cards/chase/chase-sapphire-reserve-bonus/", verdict: change("none") },
  { issue: 291, title: "Southwest Plus card: Increased 80K welcome offer (Last Call)", link: "https://frequentmiler.com/southwest-plus-card-increased-80k-welcome-offer/", verdict: noise("offer-ending") },
  { issue: 373, title: "Southwest Priority and Premier cards: Increased welcome offers of up to 90K points (Last Call)", link: "https://frequentmiler.com/southwest-priority-and-premier-cards-increased-welcome-offers/", verdict: noise("offer-ending") },
  { issue: 161, title: "Last Chance Deals: Virgin & Venture Rewards increased welcome offers, Marriott & IHG points sales, & more", link: "https://frequentmiler.com/last-chance-deals/", verdict: change("none") },
  { issue: 157, title: "Delta Amex Cards: Targeted Offers for up to 150K points with No Lifetime Language", link: "https://frequentmiler.com/delta-amex-cards-targeted-offers-for-up-to-150k-points-with-no-lifetime-language/", verdict: noise("targeted-offer") },
  { issue: 159, title: "[Rumor] Chase To Launch New Card ‘Chase Sapphire Vista’ (Mid Tier)", link: "https://www.doctorofcredit.com/rumor-chase-to-launch-new-card-chase-sapphire-vista-mid-tier/", verdict: { in_scope: true, kind: "new-card", card_ids: [], skip: "none" } },
  { issue: 370, title: "Is A New Chase Sapphire Vista Card In The Works? Here’s What’s Rumored", link: "https://onemileatatime.com/reviews/credit-cards/chase/chase-sapphire-vista/", verdict: noise("rumor", []) },
  { issue: 221, title: "United increases saver award pricing across many destinations", link: "https://frequentmiler.com/united-increases-saver-award-pricing-across-many-destinations/", verdict: noise("dynamic-pricing", [UNITED]) },
  { issue: 372, title: "United increases saver international business class award pricing within 30 days of departure", link: "https://frequentmiler.com/united-increases-saver-award-pricing-across-many-destinations/?republish", verdict: noise("dynamic-pricing", [UNITED]) },
  { issue: 222, title: "Southwest introductory bonus offers count toward Companion Pass when you apply by 12/14/26", link: "https://frequentmiler.com/southwest-introductory-bonus-offers-count-toward-companion-pass-when-you-apply-by-12-14-26/", verdict: noise("program-promo") },
  { issue: 371, title: "Earn 10K-20K bonus miles when joining AAdvantage Business", link: "https://frequentmiler.com/earn-10k-bonus-miles-when-joining-aadvantage-business-with-promo-code-bns10k/", verdict: noise("program-promo") },
];

const leadFeed = (leads: TriagedLead[]) => `<rss><channel>${leads.map((l) => `<item><title>${l.title}</title><link>${l.link}</link><guid>issue-${l.issue}</guid></item>`).join("")}</channel></rss>`;

async function runTriagedLeads() {
  const classified: string[] = [];
  const classifier = {
    classify: async (item: FeedItem): Promise<Classification> => {
      classified.push(item.guid);
      const lead = TRIAGED_LEADS.find((l) => `issue-${l.issue}` === item.guid);
      if (!lead) throw new Error(`no verdict for ${item.guid}`);
      return lead.verdict;
    },
  };
  const { page, d } = feedDeps(classifier as unknown as ScriptedClassifier, async () => leadFeed(TRIAGED_LEADS));
  const checked: string[] = [];
  page.pages = { read: async (target) => (checked.push(target.url), { ok: true, text: OLD_PAGE }) };
  await seen(page, OLD_PAGE, "2026-11-30");
  page.readMain = recordedOffers(80_000, 90_000);
  const logged: string[] = [];
  page.log = (line) => logged.push(line);
  await runFeeds([{ name: "Blogs", url: "https://blog.test/feed" }], { ...d, tracked: [{ id: GOLD, name: CARD.name }, { id: UNITED, name: "United MileagePlus" }], leads: { extract: async () => [] } }, CONFIG);
  return { page, classified, checked, logged };
}

test("of the 12 triaged lead posts, only the public offers open issues", async () => {
  const { page } = await runTriagedLeads();
  assert.deepEqual(page.forge.issues.map((i) => i.title).sort(), [
    "Lead: Chase Sapphire Reserve Card Bonus: 100K Points Welcome Offer",
    "Lead: Hilton Honors Amex Card Bonus: Points + Free Night Award Welcome Offers",
  ]);
});

test("rumor and roundup titles are skipped by rule before any model call", async () => {
  const { classified } = await runTriagedLeads();
  assert.ok(!classified.includes("issue-159"));
  assert.ok(!classified.includes("issue-161"));
  assert.equal(classified.length, 10);
});

test("every skipped post is recorded on the status branch with the kind and what decided it", async () => {
  const { page } = await runTriagedLeads();
  const skipped = Object.fromEntries(Object.entries(page.status.feedsSkipped).map(([guid, s]) => [guid, `${s.skip} by ${s.by}`]));
  assert.deepEqual(skipped, {
    "issue-291": "offer-ending by classifier",
    "issue-373": "offer-ending by classifier",
    "issue-161": "roundup by title",
    "issue-157": "targeted-offer by classifier",
    "issue-159": "rumor by title",
    "issue-370": "rumor by classifier",
    "issue-221": "dynamic-pricing by classifier",
    "issue-372": "dynamic-pricing by classifier",
    "issue-222": "program-promo by classifier",
    "issue-371": "program-promo by classifier",
  });
  assert.deepEqual(page.status.feedsSkipped["issue-159"], { seen: "2026-12-07", title: TRIAGED_LEADS[6].title, link: TRIAGED_LEADS[6].link, published: null, skip: "rumor", by: "title" });
  assert.equal(page.status.feedsSeen["issue-159"], undefined);
});

test("every skipped post is logged with its reason", async () => {
  const { logged } = await runTriagedLeads();
  assert.ok(logged.includes("skipped  [Rumor] Chase To Launch New Card ‘Chase Sapphire Vista’ (Mid Tier) (rumor, from the title)"));
  assert.ok(logged.includes("skipped  United increases saver award pricing across many destinations (dynamic-pricing, from the classifier)"));
  assert.equal(logged.filter((l) => l.startsWith("skipped ")).length, 10);
});

test("a skipped post re-checks the pages of the cards and programs it names, and opens nothing", async () => {
  const { d, page } = postDeps({ targets: [CARD, MR], leads: { extract: async () => assert.fail("no leads for a skipped post") } });
  const checked: string[] = [];
  page.pages = { read: async (target) => (checked.push(target.url), { ok: true, text: OLD_PAGE }) };
  assert.equal(await handlePost(POST, noise("program-promo", [GOLD, MR.id]), d), "skipped");
  assert.deepEqual(checked, [CARD.url, MR.url]);
  assert.equal(page.forge.issues.length, 0);
});

test("a skip is never honored on a post the classifier calls a real change", async () => {
  for (const kind of ["card-change", "new-card", "transfer-bonus", "transfer-partner", "devaluation"] as const) {
    const { d, page } = postDeps({ targets: [CARD, MR], leads: { extract: async () => [] } });
    await seen(page, OLD_PAGE, "2026-11-30");
    page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
    const verdict: Classification = { in_scope: true, kind, card_ids: kind === "card-change" ? [GOLD] : [MR.id], skip: kind === "transfer-bonus" ? "program-promo" : "targeted-offer" };
    assert.equal(await handlePost(POST, verdict, d), "issue", kind);
  }
});

test("an offer-ending post naming the recorded offer is skipped", async () => {
  const { d, page } = postDeps();
  page.readMain = recordedOffers(80_000);
  await seen(page, OLD_PAGE, "2026-11-30");
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  const item = { ...POST, title: "Amex Gold: Increased 80K welcome offer (Last Call)", summary: "now offers 80,000 points after you spend $1,000" };
  assert.equal(await handlePost(item, noise("offer-ending"), d), "skipped");
  assert.equal(page.forge.issues.length, 0);
});

test("an offer-ending post naming an offer we haven't recorded opens a lead issue", async () => {
  const { d, page } = postDeps();
  page.readMain = recordedOffers(60_000);
  await seen(page, OLD_PAGE, "2026-11-30");
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  assert.equal(await handlePost({ ...POST, title: "Amex Gold: Increased 80K welcome offer (Last Call)" }, noise("offer-ending"), d), "issue");
  assert.equal(page.forge.issues[0].title, "Lead: Amex Gold: Increased 80K welcome offer (Last Call)");
});

test("an offer-ending post with the recorded points but a different spend opens a lead issue", async () => {
  const { d, page } = postDeps();
  page.readMain = recordedOffers(80_000);
  await seen(page, OLD_PAGE, "2026-11-30");
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  const item = { ...POST, title: "Amex Gold: 80K welcome offer (Last Call)", summary: "80,000 points after you spend $6,000 in 6 months" };
  assert.equal(await handlePost(item, noise("offer-ending"), d), "issue");
});

test("an offer-ending post naming a dollar amount we don't hold, such as a new credit, opens a lead issue", async () => {
  const { d, page } = postDeps();
  page.readMain = recordedOffers(80_000);
  await seen(page, OLD_PAGE, "2026-11-30");
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  const item = { ...POST, title: "Amex Gold: 80K + $300 dining credit (Last Call)", summary: "80,000 points after you spend $1,000" };
  assert.equal(await handlePost(item, noise("offer-ending"), d), "issue");
});

test("an offer-ending post that names no amount opens a lead issue", async () => {
  const { d, page } = postDeps();
  page.readMain = recordedOffers(80_000);
  await seen(page, OLD_PAGE, "2026-11-30");
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  assert.equal(await handlePost({ ...POST, title: "Amex Gold offer ending soon" }, noise("offer-ending"), d), "issue");
});

test("an offer-ending post still turns a changed card page into a PR", async () => {
  const { d, page } = postDeps();
  await seen(page, OLD_PAGE, "2026-11-30");
  page.pages = { read: async () => ({ ok: true, text: NEW_PAGE }) };
  await handlePost({ ...POST, title: "Amex Gold: 80K offer (Last Call)" }, noise("offer-ending"), d);
  assert.ok(page.forge.prs.has("watch/us-cards-amex-gold"));
});

test("a skip verdict on a post the classifier calls out of scope is just ignored", async () => {
  const { d } = postDeps();
  assert.equal(await handlePost(POST, { in_scope: false, kind: "other", card_ids: [], skip: "rumor" }, d), "ignored");
});

test("a skipped post is read again when its title or date changes, and not otherwise", async () => {
  const feed = (title: string, date: string) => `<rss><channel><item><title>${title}</title><link>https://blog.test/r</link><guid>r1</guid><pubDate>${date}</pubDate></item></channel></rss>`;
  const classified: string[] = [];
  const classifier = { classify: async (item: FeedItem): Promise<Classification> => (classified.push(item.title), IGNORE) };
  let xml = feed("[Rumor] Chase Sapphire Vista", "Mon, 07 Dec 2026 10:00:00 +0000");
  const { page, d } = feedDeps(classifier as unknown as ScriptedClassifier, async () => xml);
  await runFeeds([{ name: "Blog", url: "https://blog.test/feed" }], d, CONFIG);
  await runFeeds([{ name: "Blog", url: "https://blog.test/feed" }], d, CONFIG);
  assert.deepEqual(classified, []);
  xml = feed("[Rumor] Chase Sapphire Vista", "Tue, 08 Dec 2026 10:00:00 +0000");
  await runFeeds([{ name: "Blog", url: "https://blog.test/feed" }], d, CONFIG);
  assert.equal(page.status.feedsSkipped.r1.published, "2026-12-08");
  xml = feed("Chase launches the Sapphire Vista", "Tue, 08 Dec 2026 10:00:00 +0000");
  await runFeeds([{ name: "Blog", url: "https://blog.test/feed" }], d, CONFIG);
  assert.deepEqual(classified, ["Chase launches the Sapphire Vista"]);
  assert.equal(page.status.feedsSeen.r1, "2026-12-07");
});
