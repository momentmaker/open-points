import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { ogHash, ogVersion, SITE_OG, type OgCard } from "../src/lib/og-card.js";
import { HEIGHT, missingGlyphs, RENDERER_VERSION, renderOg, rendererVersion, WIDTH, writeImages, type OgRender } from "./og.js";

const card: OgCard = { kind: "card", title: "Chase Sapphire Reserve", eyebrow: "Chase", lines: ["Annual fee $795", "125,000 points"], badge: "Highest of 3 offers since 2019", path: "/cards/chase/sapphire-reserve/" };
const other: OgCard = { ...card, title: "Chase Freedom", path: "/cards/chase/freedom/" };

const dirs = () => ({ cacheDir: mkdtempSync(join(tmpdir(), "og-cache-")), outDir: mkdtempSync(join(tmpdir(), "og-out-")) });
const countingRender = () => {
  const drawn: string[] = [];
  const render = async (c: OgCard): Promise<OgRender> => {
    drawn.push(c.path);
    return renderOg(c);
  };
  return { drawn, render };
};

test("a card renders to a 1200 by 630 PNG", async () => {
  const { png } = await renderOg(card);
  const meta = await sharp(png).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["png", WIDTH, HEIGHT]);
});

test("a normal title keeps the largest size on one line", async () => {
  const r = await renderOg(card);
  assert.deepEqual([r.titleSize, r.titleLines], [64, 1]);
  assert.deepEqual(r.outOfFrame, []);
});

test("the longest card name wraps to two lines inside the frame", async () => {
  const r = await renderOg({ ...card, title: "Delta SkyMiles® Reserve Business American Express Card", eyebrow: "American Express" });
  assert.ok(r.titleLines <= 2, `${r.titleLines} lines`);
  assert.deepEqual(r.outOfFrame, []);
});

test("a title too long for two lines at 64px steps the size down instead of being cut", async () => {
  const title = "Premier Rewards Signature Travel Business Elite Card from the Bank of Somewhere Special";
  const r = await renderOg({ ...card, title });
  assert.ok(r.titleSize < 64, `size ${r.titleSize}`);
  assert.ok(r.titleLines <= 2, `${r.titleLines} lines`);
  assert.deepEqual(r.outOfFrame, []);
});

test("a title too long even at the smallest size still draws whole, inside the frame", async () => {
  const title = `${"Extraordinarily Long Premier Rewards Signature Travel Business Elite Card ".repeat(2)}from Somewhere`;
  const r = await renderOg({ ...card, title, badge: null });
  assert.equal(r.titleSize, 44);
  assert.deepEqual(r.outOfFrame, []);
});

test("a title with a trademark sign draws inside the frame", async () => {
  const r = await renderOg({ ...card, title: "Hilton Honors™ Aspire Card from American Express®" });
  assert.ok(r.titleLines <= 2);
  assert.deepEqual(r.outOfFrame, []);
});

test("a service mark draws as a raised SM, inside the frame, never as a missing glyph", async () => {
  const r = await renderOg({ ...card, title: "United Club℠ Infinite Card", eyebrow: "Chase", lines: ["Annual fee $525", "Welcome offer: None"] });
  assert.deepEqual([r.titleSize, r.titleLines], [64, 1]);
  assert.deepEqual(r.outOfFrame, []);
  assert.match(r.drawnText, /SM/);
  assert.doesNotMatch(r.drawnText, /℠/);
  const long = await renderOg({ ...card, title: "Wells Fargo Signify Business Cash℠ Card from a Bank With a Long Name" });
  assert.equal(long.titleLines, 2);
  assert.deepEqual(long.outOfFrame, []);
});

test("every character of every image's text has a glyph in its font or a stand-in", () => {
  assert.deepEqual(missingGlyphs([card, { ...card, title: "United℠ Explorer Card", lines: ["Hilton Honors™ · AAdvantage®"] }]), []);
  assert.deepEqual(missingGlyphs([{ ...card, title: "A → B", lines: ["≥ 2"] }]), [
    `/cards/chase/sapphire-reserve/: the title's "→" (U+2192) has no glyph in Space Grotesk`,
    `/cards/chase/sapphire-reserve/: a line's "≥" (U+2265) has no glyph in JetBrains Mono`,
  ]);
});

test("an image with a character no font draws stops the run before anything is written", async () => {
  const { cacheDir, outDir } = dirs();
  await assert.rejects(writeImages([card, { ...other, badge: "Up ↗" }], { cacheDir, outDir }), /"↗" \(U\+2197\)/);
  assert.deepEqual(readdirSync(outDir), []);
});

test("the site image, with two long lines and no badge, fits", async () => {
  const r = await renderOg(SITE_OG);
  assert.deepEqual(r.outOfFrame, []);
});

test("the first run draws and writes every image, the second writes nothing", async () => {
  const { cacheDir, outDir } = dirs();
  const first = countingRender();
  const a = await writeImages([card, other], { cacheDir, outDir, render: first.render });
  assert.deepEqual([a.drawn, a.reused, a.written], [2, 0, 2]);
  const target = join(outDir, "cards/chase/sapphire-reserve.png");
  const manifest = join(outDir, "manifest.json");
  const before = [statSync(target).mtimeMs, statSync(manifest).mtimeMs, ...readdirSync(cacheDir).map((f) => statSync(join(cacheDir, f)).mtimeMs)];
  await new Promise((r) => setTimeout(r, 20));
  const second = countingRender();
  const b = await writeImages([card, other], { cacheDir, outDir, render: second.render });
  assert.deepEqual([b.drawn, b.reused, b.written], [0, 2, 0]);
  assert.deepEqual(second.drawn, []);
  assert.deepEqual([statSync(target).mtimeMs, statSync(manifest).mtimeMs, ...readdirSync(cacheDir).map((f) => statSync(join(cacheDir, f)).mtimeMs)], before);
});

test("the manifest maps each image to its version, and a changed image gets a new one", async () => {
  const { cacheDir, outDir } = dirs();
  await writeImages([SITE_OG, card], { cacheDir, outDir });
  const read = () => JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8"));
  assert.deepEqual(read(), { "/og/cards/chase/sapphire-reserve.png": ogVersion(ogHash(card, RENDERER_VERSION)), "/og/site.png": ogVersion(ogHash(SITE_OG, RENDERER_VERSION)) });
  const changed = { ...card, lines: ["Annual fee $795", "150,000 points"] };
  await writeImages([SITE_OG, changed], { cacheDir, outDir });
  assert.equal(read()["/og/cards/chase/sapphire-reserve.png"], ogVersion(ogHash(changed, RENDERER_VERSION)));
  assert.notEqual(ogVersion(ogHash(changed, RENDERER_VERSION)), ogVersion(ogHash(card, RENDERER_VERSION)));
});

test("an image whose inputs changed is redrawn and the stale one is never served", async () => {
  const { cacheDir, outDir } = dirs();
  await writeImages([card], { cacheDir, outDir });
  const changed = { ...card, lines: ["Annual fee $795", "150,000 points"] };
  const run = countingRender();
  const r = await writeImages([changed], { cacheDir, outDir, render: run.render });
  assert.deepEqual([r.drawn, r.written], [1, 1]);
  const served = readFileSync(join(outDir, "cards/chase/sapphire-reserve.png"));
  assert.ok(served.equals((await renderOg(changed)).png));
  assert.deepEqual(readdirSync(cacheDir), [`${ogHash(changed, RENDERER_VERSION)}.png`]);
});

test("a corrupt or truncated cache file is redrawn, not an error", async () => {
  const { cacheDir, outDir } = dirs();
  await writeImages([card], { cacheDir, outDir });
  const cached = join(cacheDir, `${ogHash(card, RENDERER_VERSION)}.png`);
  for (const bad of [Buffer.from("not a png"), readFileSync(cached).subarray(0, 500)]) {
    writeFileSync(cached, bad);
    const run = countingRender();
    const r = await writeImages([card], { cacheDir, outDir, render: run.render });
    assert.equal(r.drawn, 1);
    assert.equal((await sharp(readFileSync(cached)).metadata()).width, WIDTH);
  }
});

test("a missing or corrupt output file is rewritten from the cache without redrawing", async () => {
  const { cacheDir, outDir } = dirs();
  await writeImages([card], { cacheDir, outDir });
  writeFileSync(join(outDir, "cards/chase/sapphire-reserve.png"), "junk");
  const run = countingRender();
  const r = await writeImages([card], { cacheDir, outDir, render: run.render });
  assert.deepEqual([r.drawn, r.reused, r.written], [0, 1, 1]);
});

test("images for cards that no longer exist are removed", async () => {
  const { cacheDir, outDir } = dirs();
  await writeImages([card, other], { cacheDir, outDir });
  await writeImages([card], { cacheDir, outDir });
  assert.equal(readdirSync(cacheDir).length, 1);
  assert.deepEqual(readdirSync(join(outDir, "cards/chase")), ["sapphire-reserve.png"]);
});

test("two cards for one image path are refused", async () => {
  const { cacheDir, outDir } = dirs();
  await assert.rejects(writeImages([card, { ...other, path: card.path }], { cacheDir, outDir }), /two preview images/);
});

test("pages with no image of their own share site.png", async () => {
  const { cacheDir, outDir } = dirs();
  await writeImages([SITE_OG], { cacheDir, outDir });
  assert.deepEqual(readdirSync(outDir).sort(), ["manifest.json", "site.png"]);
});

test("the renderer version changes with the satori or sharp version, any source text or any font byte", () => {
  const base = rendererVersion("0.63.2", "0.35.5", ["layout", "card"], [Buffer.from("font")]);
  assert.equal(base, rendererVersion("0.63.2", "0.35.5", ["layout", "card"], [Buffer.from("font")]));
  const others = [
    rendererVersion("0.64.0", "0.35.5", ["layout", "card"], [Buffer.from("font")]),
    rendererVersion("0.63.2", "0.35.6", ["layout", "card"], [Buffer.from("font")]),
    rendererVersion("0.63.2", "0.35.5", ["layout2", "card"], [Buffer.from("font")]),
    rendererVersion("0.63.2", "0.35.5", ["layout", "card2"], [Buffer.from("font")]),
    rendererVersion("0.63.2", "0.35.5", ["layout", "card"], [Buffer.from("fonT")]),
  ];
  assert.equal(new Set([base, ...others]).size, 6);
  assert.match(RENDERER_VERSION, /^satori-[\d.]+-sharp-[\d.]+-[0-9a-f]{16}$/);
});
