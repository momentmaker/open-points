import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyStatus } from "./status.js";
import { classifyMessage, newItems, parseFeed } from "./feeds.js";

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
