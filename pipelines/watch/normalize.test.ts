import { test } from "node:test";
import assert from "node:assert/strict";
import { diffExcerpt, hashText, lineDiff, normalizePage, stripChrome } from "./normalize.js";

const RULES = { drop_lines: { "*": ["^Offer ends"], "www.americanexpress.com": ["^Apply with confidence"] } };
const PAGE = "Annual Fee $895\nEarn 80,000 points\nUpdated December 1, 2026";

test("dates do not change the normalized text", () => {
  const a = normalizePage(PAGE, "www.americanexpress.com", RULES);
  const b = normalizePage(PAGE.replace("December 1, 2026", "12/08/2026"), "www.americanexpress.com", RULES);
  assert.equal(hashText(a), hashText(b));
});

test("tracking parameters do not change the normalized text", () => {
  const a = normalizePage("See https://x.com/a?utm_source=y&eep=1 for terms", "h", RULES);
  assert.equal(a, "See https://x.com/a for terms");
});

test("lines matching a listed pattern are dropped for that host and for all hosts", () => {
  const text = "Annual Fee $895\nApply with confidence today\nOffer ends 1/5";
  assert.equal(normalizePage(text, "www.americanexpress.com", RULES), "Annual Fee $895");
  assert.equal(normalizePage(text, "creditcards.chase.com", RULES), "Annual Fee $895\nApply with confidence today");
});

test("a fee change changes the hash", () => {
  const a = normalizePage(PAGE, "h", RULES);
  const b = normalizePage(PAGE.replace("$895", "$995"), "h", RULES);
  assert.notEqual(hashText(a), hashText(b));
});

test("navigation, header and footer are stripped from the HTML", () => {
  assert.equal(stripChrome("<nav>Menu</nav><main>Fee $95</main><footer>© Bank</footer><header>Top</header>"), "<main>Fee $95</main>");
});

test("the line diff lists removed and added lines in page order", () => {
  assert.deepEqual(lineDiff("a\nb\nc", "a\nc\nd"), { removed: ["b"], added: ["d"] });
});

test("the excerpt shows at most the given number of lines", () => {
  const diff = { removed: ["1", "2", "3"], added: ["4", "5"] };
  assert.equal(diffExcerpt(diff, 3), "- 1\n- 2\n- 3\n… 2 more changed lines");
});
