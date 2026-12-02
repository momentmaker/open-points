import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Timeline } from "../../src/replay.js";
import { collectEntries, toAtom, toJsonFeed } from "./changes.js";

const fee = (amount: number) => ({ amount, currency: "USD" });
const source = (type: "primary" | "secondary") => ({ url: "https://x", archive_url: null, type, kind: type === "primary" ? "official-page" : "blog", accessed: "2026-12-01", quote: null });
const PLATINUM: Timeline = {
  $schema: "x",
  id: "us/cards/amex/platinum",
  initial: { effective: "2020-07-02", state: { name: { en: "The Platinum Card from American Express" } }, sources: [] },
  events: [
    { key: "2021-07-annual-fee", announced: null, effective: "2021-07-01", audience: "new", changes: [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(69500) }], sources: [source("primary")], note: null },
    { key: "2022-01-annual-fee-existing", announced: null, effective: "2022-01-01", audience: "existing", changes: [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(69500) }], sources: [source("secondary")], note: null },
    { key: "2025-11-annual-fee", announced: null, effective: { not_before: "2025-05-09", not_after: "2025-09-18" }, audience: "new", changes: [{ op: "set", path: "/annual_fee", from: fee(69500), to: fee(89500) }], sources: [source("primary")], note: null },
  ],
};

test("entries are newest first, with readable titles and audiences", () => {
  assert.deepEqual(collectEntries([PLATINUM]).map((e) => [e.date, e.title]), [
    ["2025-09-18", "The Platinum Card from American Express: annual fee: $695 → $895 (new applicants)"],
    ["2022-01-01", "The Platinum Card from American Express: annual fee: $550 → $695 (existing cardholders)"],
    ["2021-07-01", "The Platinum Card from American Express: annual fee: $550 → $695 (new applicants)"],
  ]);
});

test("an event backed only by secondary sources is marked unverified", () => {
  assert.deepEqual(collectEntries([PLATINUM]).map((e) => e.verified), [true, false, true]);
});

test("entry ids and links point at the event and the data file", () => {
  const [first] = collectEntries([PLATINUM]);
  assert.equal(first.id, "us/cards/amex/platinum#2025-11-annual-fee");
  assert.equal(first.link, "https://github.com/momentmaker/open-points/blob/main/data/us/cards/amex/platinum.json");
});

test("only the latest entries are kept", () => {
  assert.equal(collectEntries([PLATINUM], 2).length, 2);
});

test("the Atom and JSON feeds match the golden files", () => {
  const entries = collectEntries([PLATINUM]);
  const dir = join(import.meta.dirname, "fixtures");
  if (process.env.UPDATE_GOLDEN) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "changes.atom"), toAtom(entries));
    writeFileSync(join(dir, "changes.json"), toJsonFeed(entries));
  }
  assert.equal(toAtom(entries), readFileSync(join(dir, "changes.atom"), "utf-8"));
  assert.equal(toJsonFeed(entries), readFileSync(join(dir, "changes.json"), "utf-8"));
});

test("titles are escaped in Atom", () => {
  assert.match(toAtom([{ id: "a#b", title: "Fee <b> & more", link: "https://x", date: "2026-01-01", verified: true }]), /Fee &lt;b&gt; &amp; more/);
});

const withChange = (change: Timeline["events"][number]["changes"][number]): Timeline => ({
  ...PLATINUM,
  events: [{ key: "k", announced: null, effective: "2026-01-01", audience: "new", changes: [change], sources: [source("primary")], note: null }],
});
const NAME = "The Platinum Card from American Express";

test("an added value reads as new", () => {
  const [e] = collectEntries([withChange({ op: "set", path: "/annual_fee", to: fee(69500) } as never)]);
  assert.equal(e.title, `${NAME}: annual fee: new, $695 (new applicants)`);
});

test("a removed value reads as removed with the old value", () => {
  const [e] = collectEntries([withChange({ op: "remove", path: "/annual_fee", from: fee(69500) } as never)]);
  assert.equal(e.title, `${NAME}: annual fee: removed (was $695) (new applicants)`);
});

test("a change whose descriptions are equal says terms changed", () => {
  const [e] = collectEntries([withChange({ op: "set", path: "/annual_fee", from: fee(69500), to: fee(69500) })]);
  assert.equal(e.title, `${NAME}: annual fee terms changed (new applicants)`);
});

test("the Atom feed has an author and a self link", () => {
  const atom = toAtom(collectEntries([PLATINUM]));
  assert.match(atom, /<author><name>open-points<\/name><\/author>/);
  assert.match(atom, /<link rel="self" href="https:\/\/raw\.githubusercontent\.com\/momentmaker\/open-points\/main\/feeds\/changes\.atom"\/>/);
});

test("the JSON feed has a feed_url and every item has content_text", () => {
  const feed = JSON.parse(toJsonFeed(collectEntries([PLATINUM])));
  assert.equal(feed.feed_url, "https://raw.githubusercontent.com/momentmaker/open-points/main/feeds/changes.json");
  assert.deepEqual(feed.items.map((i: { content_text: string }) => i.content_text), [
    `${NAME}: annual fee: $695 → $895 (new applicants)`,
    `${NAME}: annual fee: $550 → $695 (existing cardholders) (unverified: secondary sources only)`,
    `${NAME}: annual fee: $550 → $695 (new applicants)`,
  ]);
});
