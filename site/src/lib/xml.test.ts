import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeXml, xmlProblems } from "./xml.js";

test("escaping covers the five XML specials", () => {
  assert.equal(escapeXml(`A & B <C> "D" 'E'`), "A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;");
});

test("a well-formed document has no problems", () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"><title type="text">A &amp; B &#233; &#x263A;</title><link rel="self" href="https://x/?a=1&amp;b=2"/><!-- note --><entry><id>tag:x,2026:a#b</id></entry></feed>\n`;
  assert.deepEqual(xmlProblems(xml), []);
});

test("unbalanced, crossed and unclosed tags are problems", () => {
  assert.notDeepEqual(xmlProblems("<a><b></a></b>"), []);
  assert.notDeepEqual(xmlProblems("<a><b></b>"), []);
  assert.notDeepEqual(xmlProblems("<a></b>"), []);
  assert.notDeepEqual(xmlProblems("</a>"), []);
});

test("a raw ampersand, a stray < and a bad entity are problems", () => {
  assert.notDeepEqual(xmlProblems("<a>A & B</a>"), []);
  assert.notDeepEqual(xmlProblems("<a>1 < 2</a>"), []);
  assert.notDeepEqual(xmlProblems("<a>&nbsp;</a>"), []);
  assert.notDeepEqual(xmlProblems(`<a href="x&y"/>`), []);
});

test("attributes must be quoted and not repeated", () => {
  assert.notDeepEqual(xmlProblems("<a href=x/>"), []);
  assert.notDeepEqual(xmlProblems(`<a href="x" href="y"/>`), []);
  assert.notDeepEqual(xmlProblems(`<a title="say "hi""/>`), []);
});

test("a document needs exactly one root element and nothing else outside it", () => {
  assert.notDeepEqual(xmlProblems(""), []);
  assert.notDeepEqual(xmlProblems("<a/><b/>"), []);
  assert.notDeepEqual(xmlProblems("text<a/>"), []);
  assert.deepEqual(xmlProblems("<a/>\n"), []);
});
