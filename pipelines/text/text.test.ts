import { test } from "node:test";
import assert from "node:assert/strict";
import { compactForMatch, decodeEntities, htmlToText, looksBlank, normalizeForMatch } from "./text.js";

test("scripts, styles and comments are removed", () => {
  const html = "<p>Fee</p><script>var x = '$1';</script><style>p{}</style><!-- $2 --><p>$795</p>";
  assert.equal(htmlToText(html), "Fee\n$795");
});

test("block elements become line breaks and inline tags join text", () => {
  assert.equal(htmlToText("<div>Earn <b>3X</b> points</div><div>on dining</div>"), "Earn 3X points\non dining");
});

test("named and numeric entities are decoded", () => {
  assert.equal(decodeEntities("AT&amp;T &#36;95 &#x24;5 &rsquo;s&nbsp;fee"), "AT&T $95 $5 ’s fee");
});

test("an entity outside Unicode is left as written", () => {
  assert.equal(decodeEntities("x &#99999999; y"), "x &#99999999; y");
});

test("a page with almost no text looks blank", () => {
  assert.equal(looksBlank(htmlToText("<div id='root'></div><script>app()</script>")), true);
  assert.equal(looksBlank("x".repeat(400)), false);
});

test("normalizeForMatch ignores whitespace and case differences", () => {
  assert.equal(normalizeForMatch("  $795\n Annual FEE "), "$795 annual fee");
});

test("compactForMatch ignores spaces that inline tags insert", () => {
  assert.equal(compactForMatch(htmlToText("Reserve<sup>&reg;</sup> <span>5</span><span>X</span>")), compactForMatch("Reserve® 5X"));
});
