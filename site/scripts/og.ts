import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import satori, { type SatoriNode } from "satori";
import sharp from "sharp";
import { siteData } from "../src/lib/data.js";
import { cardOg, chartOg, OG_HEIGHT, OG_MANIFEST, OG_WIDTH, ogHash, ogPath, ogVersion, programOg, SITE_OG, type OgCard, type OgManifest } from "../src/lib/og-card.js";
import { cardView } from "../src/model/card.js";
import { awardChartView, hotelChartView } from "../src/model/chart.js";
import { programView } from "../src/model/program.js";
import { fontCharacters } from "./woff.js";

export const WIDTH = OG_WIDTH;
export const HEIGHT = OG_HEIGHT;
const TITLE_SIZES = [64, 52, 44];
const MAX_TITLE_LINES = 2;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const INK = "#141a18";
const INK_2 = "#5e6864";
const GROUND = "#f4f5f3";
const LINE = "#e0e3df";
const SIGNAL = "#b7791f";
const SIGNAL_INK = "#8a5a12";
const SIGNAL_BG = "#fbf1de";

function fontFile(pkg: string, file: string): Buffer {
  return readFileSync(join(dirname(require.resolve(`${pkg}/package.json`)), "files", file));
}

const TITLE_FONT = "Space Grotesk";
const TEXT_FONT = "JetBrains Mono";

const FONTS = [
  { name: TITLE_FONT, data: fontFile("@fontsource/space-grotesk", "space-grotesk-latin-500-normal.woff"), weight: 500 as const, style: "normal" as const },
  { name: TITLE_FONT, data: fontFile("@fontsource/space-grotesk", "space-grotesk-latin-700-normal.woff"), weight: 700 as const, style: "normal" as const },
  { name: TEXT_FONT, data: fontFile("@fontsource/jetbrains-mono", "jetbrains-mono-latin-500-normal.woff"), weight: 500 as const, style: "normal" as const },
  { name: TEXT_FONT, data: fontFile("@fontsource/jetbrains-mono", "jetbrains-mono-latin-600-normal.woff"), weight: 600 as const, style: "normal" as const },
];

const RAISED: Record<string, string> = { "\u2120": "SM" };
const RAISED_MARK = new RegExp(`([${Object.keys(RAISED).join("")}])`);
const NO_BREAK_SPACE = "\u00a0";

function familyCharacters(name: string): Set<number> {
  const sets = FONTS.filter((font) => font.name === name).map((font) => fontCharacters(font.data));
  return new Set([...sets[0]!].filter((code) => sets.every((set) => set.has(code))));
}

const CHARACTERS: Record<string, Set<number>> = { [TITLE_FONT]: familyCharacters(TITLE_FONT), [TEXT_FONT]: familyCharacters(TEXT_FONT) };

function texts(card: OgCard): [what: string, text: string, font: string][] {
  return [
    ["the title's", card.title, TITLE_FONT],
    ["the eyebrow's", card.eyebrow.toUpperCase(), TEXT_FONT],
    ...card.lines.map((line): [string, string, string] => ["a line's", line, TEXT_FONT]),
    ...(card.badge ? [["the badge's", card.badge, TEXT_FONT] as [string, string, string]] : []),
  ];
}

export function missingGlyphs(cards: OgCard[]): string[] {
  const problems: string[] = [];
  for (const card of cards) {
    for (const [what, text, font] of texts(card)) {
      const drawn = [...text].map((ch) => RAISED[ch] ?? ch).join("") + (RAISED_MARK.test(text) ? NO_BREAK_SPACE : "");
      for (const ch of new Set(drawn)) {
        const code = ch.codePointAt(0)!;
        if (!CHARACTERS[font]!.has(code)) problems.push(`${card.path}: ${what} "${ch}" (U+${code.toString(16).toUpperCase().padStart(4, "0")}) has no glyph in ${font}`);
      }
    }
  }
  return problems;
}

function sharpVersion(): string {
  const pkg = JSON.parse(readFileSync(join(dirname(require.resolve("sharp")), "..", "package.json"), "utf8")) as { name: string; version: string };
  if (pkg.name !== "sharp") throw new Error(`Expected sharp's package.json, found ${pkg.name}'s`);
  return pkg.version;
}

export function rendererVersion(satoriVersion: string, sharpVersion: string, sources: string[], fonts: Buffer[]): string {
  const hash = createHash("sha256");
  for (const part of [...sources, ...fonts]) hash.update(part).update("\0");
  return `satori-${satoriVersion}-sharp-${sharpVersion}-${hash.digest("hex").slice(0, 16)}`;
}

export const RENDERER_VERSION = rendererVersion(
  require("satori/package.json").version,
  sharpVersion(),
  [fileURLToPath(import.meta.url), join(root, "src/lib/og-card.ts"), join(root, "scripts/woff.ts")].map((file) => readFileSync(file, "utf8")),
  FONTS.map((font) => font.data),
);

type Style = Record<string, string | number>;
interface El {
  type: string;
  key?: string;
  props: { style: Style; children: (El | string)[] | string };
}

function el(style: Style, ...children: (El | string)[]): El {
  return { type: "div", props: { style: { display: "flex", ...style }, children: children.length === 1 && typeof children[0] === "string" ? children[0] : children } };
}

function raised(mark: string, size: number): El {
  return el({ fontSize: Math.round(size * 0.42), lineHeight: 1, marginTop: Math.round(size * 0.14), marginLeft: Math.round(size * 0.03) }, RAISED[mark]!);
}

function textEl(style: Style, text: string, size: number): El {
  if (!RAISED_MARK.test(text)) return el(style, text);
  const words = text.split(" ");
  const word = (w: string, i: number) => {
    const pieces = w.split(RAISED_MARK).filter((p) => p !== "").map((p) => (RAISED[p] ? raised(p, size) : p));
    return el({ alignItems: "flex-start" }, ...pieces, ...(i < words.length - 1 ? [NO_BREAK_SPACE] : []));
  };
  return el({ ...style, flexWrap: "wrap" }, ...words.map(word));
}

function wordmark(): El {
  const style = { fontSize: 34, fontWeight: 700, color: INK, letterSpacing: -0.4 };
  return el({ ...style }, "open", el({ ...style, color: SIGNAL }, "/"), "points");
}

function layout(card: OgCard, titleSize: number): El {
  const mono = { fontFamily: TEXT_FONT, fontWeight: 500, fontSize: 28, color: INK };
  const title = { ...textEl({ fontFamily: TITLE_FONT, fontWeight: 700, fontSize: titleSize, lineHeight: 1.1, letterSpacing: -titleSize * 0.015, color: INK, width: WIDTH - 128 }, card.title, titleSize), key: "title" };
  const badge = card.badge
    ? textEl({ ...mono, fontWeight: 600, fontSize: 26, color: SIGNAL_INK, background: SIGNAL_BG, border: `2px solid ${SIGNAL}`, borderRadius: 8, padding: "8px 18px", marginTop: 22, alignSelf: "flex-start" }, card.badge, 26)
    : null;
  const rows = card.lines.map((line, i) => textEl({ ...mono, padding: "14px 28px", borderTop: i === 0 ? "none" : `2px solid ${LINE}` }, line, 28));
  return el(
    { flexDirection: "column", boxSizing: "border-box", width: WIDTH, height: HEIGHT, background: GROUND, padding: "48px 64px", fontFamily: TITLE_FONT },
    el(
      { justifyContent: "space-between", alignItems: "center" },
      wordmark(),
      textEl({ ...mono, fontSize: 24, color: INK_2, textTransform: "uppercase", letterSpacing: 1.5 }, card.eyebrow, 24),
    ),
    el({ flexDirection: "column", flexGrow: 1, justifyContent: "center", paddingTop: 12, paddingBottom: 12 }, title, ...(badge ? [badge] : [])),
    el({ flexDirection: "column", boxSizing: "border-box", background: "#ffffff", border: `2px solid ${LINE}`, borderRadius: 12 }, ...rows),
  );
}

export interface OgRender {
  png: Buffer;
  titleSize: number;
  titleLines: number;
  outOfFrame: string[];
  drawnText: string;
}

function inFrame(n: SatoriNode): boolean {
  return n.left >= 0 && n.top >= 0 && n.left + n.width <= WIDTH && n.top + n.height <= HEIGHT;
}

async function draw(card: OgCard, titleSize: number): Promise<{ svg: string; nodes: SatoriNode[] }> {
  const nodes: SatoriNode[] = [];
  const svg = await satori(layout(card, titleSize) as never, { width: WIDTH, height: HEIGHT, fonts: FONTS, onNodeDetected: (n) => nodes.push({ ...n }) });
  return { svg, nodes };
}

export async function renderOg(card: OgCard): Promise<OgRender> {
  let last: Awaited<ReturnType<typeof draw>> | undefined;
  let size = TITLE_SIZES[0]!;
  let lines = 0;
  for (const candidate of TITLE_SIZES) {
    last = await draw(card, candidate);
    size = candidate;
    const title = last.nodes.find((n) => n.key === "title");
    lines = title ? Math.round(title.height / (candidate * 1.1)) : 0;
    if (lines <= MAX_TITLE_LINES) break;
  }
  const { svg, nodes } = last!;
  const outOfFrame = nodes.filter((n) => !inFrame(n)).map((n) => n.textContent ?? n.type);
  const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
  const drawnText = nodes.map((n) => n.textContent ?? "").filter((t) => t !== "").join(" ");
  return { png, titleSize: size, titleLines: lines, outOfFrame, drawnText };
}

const IEND = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

async function readValidPng(file: string): Promise<Buffer | null> {
  try {
    const bytes = readFileSync(file);
    if (!bytes.subarray(-IEND.length).equals(IEND)) return null;
    const { width, height, format } = await sharp(bytes).metadata();
    return format === "png" && width === WIDTH && height === HEIGHT ? bytes : null;
  } catch {
    return null;
  }
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function writeAtomically(file: string, bytes: Buffer): void {
  mkdirSync(dirname(file), { recursive: true });
  const partial = `${file}.partial`;
  writeFileSync(partial, bytes);
  renameSync(partial, file);
}

function filesUnder(dir: string): string[] {
  try {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? filesUnder(full) : [full];
    });
  } catch {
    return [];
  }
}

export interface WriteOptions {
  cacheDir: string;
  outDir: string;
  render?: (card: OgCard) => Promise<OgRender>;
}

export interface WriteResult {
  drawn: number;
  reused: number;
  written: number;
  warnings: string[];
}

export async function writeImages(cards: OgCard[], { cacheDir, outDir, render = renderOg }: WriteOptions): Promise<WriteResult> {
  const missing = missingGlyphs(cards);
  if (missing.length > 0) throw new Error(`Preview image text has characters no loaded font draws. Add a stand-in to RAISED in og.ts or a font that has them:\n${missing.join("\n")}`);
  const result: WriteResult = { drawn: 0, reused: 0, written: 0, warnings: [] };
  const wantedOut = new Map<string, string>();
  const wantedCache = new Set<string>();
  const manifest: OgManifest = {};
  for (const card of cards) {
    const target = join(outDir, ogPath(card.path).slice("/og/".length));
    if (wantedOut.has(target)) throw new Error(`two preview images are for ${ogPath(card.path)}: ${wantedOut.get(target)} and ${card.path}`);
    wantedOut.set(target, card.path);
    const hash = ogHash(card, RENDERER_VERSION);
    manifest[ogPath(card.path)] = ogVersion(hash);
    const cached = join(cacheDir, `${hash}.png`);
    wantedCache.add(cached);
    let png = await readValidPng(cached);
    if (png) {
      result.reused++;
    } else {
      const drawn = await render(card);
      if (drawn.outOfFrame.length > 0) result.warnings.push(`${card.path}: ${drawn.outOfFrame.join(", ")} falls outside the frame`);
      if (drawn.titleLines > MAX_TITLE_LINES) result.warnings.push(`${card.path}: the title takes ${drawn.titleLines} lines at ${drawn.titleSize}px`);
      png = drawn.png;
      writeAtomically(cached, png);
      result.drawn++;
    }
    const existing = await readValidPng(target);
    if (!existing || !existing.equals(png)) {
      writeAtomically(target, png);
      result.written++;
    }
  }
  const manifestFile = join(outDir, OG_MANIFEST);
  const manifestText = `${JSON.stringify(Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`;
  if (readText(manifestFile) !== manifestText) writeAtomically(manifestFile, Buffer.from(manifestText));
  wantedOut.set(manifestFile, OG_MANIFEST);
  for (const file of filesUnder(cacheDir)) if (!wantedCache.has(file)) rmSync(file);
  for (const file of filesUnder(outDir)) if (!wantedOut.has(file)) rmSync(file);
  return result;
}

export function allOgCards(): OgCard[] {
  const { dataset, today } = siteData();
  const cards: OgCard[] = [SITE_OG];
  for (const { id, kind } of dataset.entities.values()) {
    if (kind === "card") {
      const v = cardView(dataset, id, today, null);
      if (v) cards.push(cardOg(v));
    } else if (kind === "program") {
      const v = programView(dataset, id, today);
      if (v) cards.push(programOg(v));
    } else if (kind === "award-chart") {
      const v = awardChartView(dataset, id, today);
      if (v) cards.push(chartOg(v));
    } else if (kind === "hotel-chart") {
      const v = hotelChartView(dataset, id, today);
      if (v) cards.push(chartOg(v));
    }
  }
  return cards;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const started = Date.now();
  const result = await writeImages(allOgCards(), { cacheDir: join(root, ".cache/og"), outDir: join(root, "public/og") });
  for (const warning of result.warnings) console.warn(`og: ${warning}`);
  console.log(`og: ${result.drawn} drawn, ${result.reused} from cache, ${result.written} written in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}
