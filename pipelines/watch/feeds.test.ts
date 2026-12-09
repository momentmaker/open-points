import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyStatus } from "./status.js";
import type { Dataset, Entity } from "../../src/dataset.js";
import { CLASSIFY_SYSTEM_PROMPT, classifyMessage, dynamicallyPriced, newItems, dollarAmounts, offerAmounts, parseFeed, SKIP_KINDS, titleSkip, type FeedItem } from "./feeds.js";

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>DoC</title>
<item><title>Amex Gold Annual Fee Going To $350</title><link>https://www.doctorofcredit.com/amex-gold-350/</link>
<guid isPermaLink="false">https://www.doctorofcredit.com/?p=1</guid><pubDate>Mon, 07 Dec 2026 14:00:00 +0000</pubDate>
<description><![CDATA[<p>The fee goes up &amp; more.</p>]]></description></item>
<item><title>Bank bonus</title><link>https://www.doctorofcredit.com/bank/</link><description>x</description></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">Chase Sapphire news</title>
<link rel="alternate" href="https://example.com/csr"/><id>tag:example.com,2026:csr</id><updated>2026-12-07T10:00:00Z</updated><summary>Summary text</summary></entry></feed>`;

test("RSS items are parsed with guid, link, plain-text summary and date", () => {
  const [first, second] = parseFeed(RSS);
  assert.deepEqual(first, { guid: "https://www.doctorofcredit.com/?p=1", title: "Amex Gold Annual Fee Going To $350", link: "https://www.doctorofcredit.com/amex-gold-350/", summary: "The fee goes up & more.", published: "2026-12-07" });
  assert.equal(second.guid, "https://www.doctorofcredit.com/bank/");
});

test("Atom entries are parsed", () => {
  assert.deepEqual(parseFeed(ATOM), [{ guid: "tag:example.com,2026:csr", title: "Chase Sapphire news", link: "https://example.com/csr", summary: "Summary text", published: "2026-12-07" }]);
});

test("posts already seen are skipped", () => {
  const status = emptyStatus();
  status.feedsSeen["https://www.doctorofcredit.com/?p=1"] = "2026-12-06";
  assert.deepEqual(newItems(parseFeed(RSS), status).map((i) => i.title), ["Bank bonus"]);
});

test("the classification message lists the tracked cards with their ids", () => {
  const message = classifyMessage(parseFeed(RSS)[0], [{ id: "us/cards/amex/gold", name: "American Express Gold Card" }]);
  assert.match(message, /us\/cards\/amex\/gold: American Express Gold Card/);
  assert.match(message, /Title: Amex Gold Annual Fee Going To \$350/);
});

const post = (title: string, link = "https://blog.test/post"): FeedItem => ({ guid: link, title, link, summary: "", published: "2026-12-07" });

test("a title tagged as a rumor is skipped by rule", () => {
  assert.equal(titleSkip(post("[Rumor] Chase To Launch New Card ‘Chase Sapphire Vista’ (Mid Tier)")), "rumor");
  assert.equal(titleSkip(post("Rumor: Amex Platinum refresh coming")), "rumor");
});

test("weekly deal roundups are skipped by rule", () => {
  assert.equal(titleSkip(post("Last Chance Deals: Virgin & Venture Rewards increased welcome offers, Marriott & IHG points sales, & more", "https://frequentmiler.com/last-chance-deals/")), "roundup");
  assert.equal(titleSkip(post("Week in Review: Sapphire news and more")), "roundup");
  assert.equal(titleSkip(post("Weekly Deals Roundup")), "roundup");
});

test("titles that may carry real news are left to the classifier", () => {
  for (const title of [
    "Hilton Honors Amex Card Bonus: Points + Free Night Award Welcome Offers",
    "Chase Sapphire Reserve Card Bonus: 100K Points Welcome Offer",
    "Amex Gold Annual Fee Going To $350",
    "Rumor confirmed: Chase launches the Sapphire Vista with a 75K offer",
    "Southwest Plus card: Increased 80K welcome offer (Last Call)",
    "Delta Amex Cards: Targeted Offers for up to 150K points with No Lifetime Language",
    "Is A New Chase Sapphire Vista Card In The Works? Here’s What’s Rumored",
    "United increases saver award pricing across many destinations",
    "Earn 10K-20K bonus miles when joining AAdvantage Business",
    "This week only: Capital One Venture X 100K offer",
    "Amex Platinum 175K offer: our week in review of the new benefits",
    "The best posts last week said the Venture X fee would rise; it did",
  ]) {
    assert.equal(titleSkip(post(title)), null, title);
  }
});

test("offer amounts are read from 80K and 80,000 forms, not from dollar amounts", () => {
  assert.deepEqual(offerAmounts("Increased 80K welcome offer (Last Call)"), [80_000]);
  assert.deepEqual(offerAmounts("now offers 80,000 Rapid Rewards points after you spend $1,000 and 2.5K bonus"), [80_000, 2_500]);
  assert.deepEqual(offerAmounts("ends 12/15/26 at 7 am; $95 fee"), []);
});

test("the classifier is told every skip kind and to keep the post when unsure", () => {
  for (const kind of SKIP_KINDS) assert.match(CLASSIFY_SYSTEM_PROMPT, new RegExp(`- ${kind}:`));
  assert.match(CLASSIFY_SYSTEM_PROMPT, /When you are not sure, answer "none"/);
  assert.match(CLASSIFY_SYSTEM_PROMPT, /new or changed public welcome offer/);
  assert.match(CLASSIFY_SYSTEM_PROMPT, /skip applies only to posts of kind "other"/);
});

test("the classification message marks programs whose awards are priced dynamically", () => {
  const tracked = [
    { id: "global/programs/united-mileageplus", name: "United MileagePlus", dynamic: true },
    { id: "global/programs/aeroplan", name: "Aeroplan" },
  ];
  const message = classifyMessage(post("United increases saver award pricing"), tracked);
  assert.match(message, /- global\/programs\/united-mileageplus: United MileagePlus \(awards priced dynamically\)\n/);
  assert.match(message, /- global\/programs\/aeroplan: Aeroplan\n/);
});

function chart(slug: string, pricing: string): Entity {
  const id = `global/award-charts/${slug}`;
  const json = { $schema: "x", id, initial: { effective: "2026-12-07", state: { program: `global/programs/${slug}`, pricing }, sources: [] }, events: [] };
  return { id, kind: "award-chart", file: `data/${id}.json`, text: JSON.stringify(json), json };
}

test("charts priced dynamically name both the chart and its program", () => {
  const dataset: Dataset = { entities: new Map([chart("united-mileageplus", "dynamic"), chart("aeroplan", "chart")].map((e) => [e.id, e])) };
  assert.deepEqual([...dynamicallyPriced(dataset)].sort(), ["global/award-charts/united-mileageplus", "global/programs/united-mileageplus"]);
});

test("a skipped post stays out of the new posts until its title or date changes", () => {
  const status = emptyStatus();
  const [item] = parseFeed(RSS);
  status.feedsSkipped[item.guid] = { seen: "2026-12-07", title: item.title, link: item.link, published: item.published, skip: "rumor", by: "title" };
  assert.ok(!newItems([item], status).includes(item));
  assert.equal(newItems([{ ...item, title: "Amex Gold Annual Fee Now $350" }], status).length, 1);
  assert.equal(newItems([{ ...item, published: "2026-12-08" }], status).length, 1);
});

test("dollar amounts are read as plain dollars, written out or in thousands", () => {
  assert.deepEqual(dollarAmounts("spend $4,000 in 3 months, $95 annual fee, a $300 credit and $1.5K more").sort((a, b) => a - b), [95, 300, 1500, 4000]);
  assert.deepEqual(dollarAmounts("80,000 points or 80K"), []);
});
