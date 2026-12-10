import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Kind } from "../../src/kinds.js";
import { isValidFullDate } from "../../src/dates.js";
import { date } from "../src/lib/format.js";
import { DANGLING } from "../src/lib/seo.js";
import { OG_HEIGHT, OG_WIDTH, ogPath, type OgManifest } from "../src/lib/og-card.js";
import { xmlProblems } from "../src/lib/xml.js";

const SITE = "https://op.iexj.com";

function count(html: string, pattern: RegExp): number {
  return (html.match(pattern) ?? []).length;
}

const JSON_LD = /<script\b[^>]*(?<![\w-])type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/g;

function jsonLdTypes(blocks: unknown[]): Set<string> {
  const types = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== "object" || node === null) return;
    const { "@type": type, "@graph": graph } = node as Record<string, unknown>;
    for (const t of [type].flat()) if (typeof t === "string") types.add(t);
    visit(graph);
  };
  blocks.forEach(visit);
  return types;
}

export function pageProblems(html: string, path: string, { noindex = false, entity = false, breadcrumb = false }: { noindex?: boolean; entity?: boolean; breadcrumb?: boolean } = {}): string[] {
  const problems: string[] = [];
  const head = html.match(/<head[\s>][\s\S]*?<\/head>/)?.[0] ?? "";
  const titles = count(head, /<title[\s>]/g);
  if (titles === 0) problems.push("missing <title>");
  if (titles > 1) problems.push("more than one <title>");
  if (titles === 1 && !/<title[^>]*>\s*[^\s<][^<]*<\/title>/.test(head)) problems.push("empty <title>");
  if (!/<meta\s+name="description"\s+content="[^"]+"/.test(html)) problems.push("missing meta description");
  const canonical = html.match(/<link\s+rel="canonical"\s+href="([^"]*)"/)?.[1];
  if (!noindex && canonical !== `${SITE}${path}`) problems.push(`canonical is ${canonical ?? "missing"}, expected ${SITE}${path}`);
  const h1s = count(html, /<h1[\s>]/g);
  if (h1s === 0) problems.push("missing <h1>");
  if (h1s > 1) problems.push("more than one <h1>");
  const blocks: unknown[] = [];
  for (const [, json] of html.matchAll(JSON_LD)) {
    try {
      blocks.push(JSON.parse(json!));
    } catch {
      problems.push("JSON-LD does not parse");
    }
  }
  const types = jsonLdTypes(blocks);
  if (entity && !types.has("WebPage")) problems.push("no WebPage JSON-LD");
  if ((entity || breadcrumb) && !types.has("BreadcrumbList")) problems.push("no BreadcrumbList JSON-LD");
  return problems;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function plainText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, dec, name) => {
      if (hex || dec) return String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec));
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

interface FaqQuestion {
  name?: unknown;
  acceptedAnswer?: { text?: unknown };
}

function faqQuestions(blocks: unknown[]): FaqQuestion[] | null {
  let found: FaqQuestion[] | null = null;
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== "object" || node === null) return;
    const { "@type": type, "@graph": graph, mainEntity } = node as Record<string, unknown>;
    if ([type].flat().includes("FAQPage")) found = [...(found ?? []), ...(Array.isArray(mainEntity) ? (mainEntity as FaqQuestion[]) : [])];
    visit(graph);
  };
  blocks.forEach(visit);
  return found;
}

export function faqProblems(html: string): string[] {
  const blocks: unknown[] = [];
  for (const [, json] of html.matchAll(JSON_LD)) {
    try {
      blocks.push(JSON.parse(json!));
    } catch {
      return [];
    }
  }
  const questions = faqQuestions(blocks);
  if (questions === null) return [];
  if (questions.length === 0) return ["FAQPage has no questions"];
  const body = html.match(/<body[\s>][\s\S]*$/)?.[0] ?? html;
  const headings = [...body.matchAll(/<h2[\s>][\s\S]*?<\/h2>/g)].map((h2) => {
    const end = h2.index + h2[0].length;
    const next = body.indexOf("<h2", end);
    return { text: plainText(h2[0]), end, next: next === -1 ? body.length : next };
  });
  const problems: string[] = [];
  for (const { name, acceptedAnswer } of questions) {
    const question = typeof name === "string" ? plainText(name) : "";
    const answer = typeof acceptedAnswer?.text === "string" ? plainText(acceptedAnswer.text) : "";
    const section = headings.find((h) => h.text === question);
    if (question === "" || !section) {
      problems.push(`FAQ question isn't an h2: "${question}"`);
      continue;
    }
    if (answer === "" || !plainText(body.slice(section.end, section.next)).includes(answer)) problems.push(`FAQ answer isn't in the page's visible text under its question: "${answer}"`);
  }
  return problems;
}

export function isNoindex(html: string): boolean {
  return /<meta\s+name="robots"\s+content="[^"]*noindex/.test(html);
}

export function pagefindMetaProblems(html: string): string[] {
  return [...html.matchAll(/data-pagefind-meta="([^"]*)"/g)]
    .map(([, value]) => value!)
    .filter((value) => value.includes(","))
    .map((value) => `Pagefind meta "${value}" has a comma; Pagefind would split it`);
}

export function searchProblems(aliasJson: string | null, files: Set<string>, pages: Set<string>): string[] {
  const problems: string[] = [];
  if (!files.has("/pagefind/pagefind.js")) problems.push("the Pagefind index is missing (run pagefind after astro build)");
  if (aliasJson === null) return [...problems, "the palette's alias index is missing"];
  let targets: { path: string }[];
  try {
    targets = JSON.parse(aliasJson).targets;
  } catch {
    return [...problems, "the palette's alias index does not parse"];
  }
  for (const { path } of targets) if (!pages.has(path)) problems.push(`the palette jumps to ${path}, which has no page`);
  return problems;
}

export function notFoundProblems(html: string | null, indexes: string[]): string[] {
  if (html === null) return ["the 404 page is missing"];
  const linked = new Set([...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((m) => m[1]));
  return indexes.filter((href) => !linked.has(href)).map((href) => `the 404 page doesn't link ${href}`);
}

export function brokenLinks(pages: Map<string, string>, files: Set<string>): string[] {
  const broken: string[] = [];
  for (const [page, html] of pages) {
    for (const [, href] of html.matchAll(/<a\s[^>]*?href="(\/[^"]*)"/g)) {
      if (href!.startsWith("//")) continue;
      const target = href!.split(/[?#]/)[0]!;
      if (!pages.has(target) && !files.has(target)) broken.push(`${page} → ${href}`);
    }
  }
  return broken;
}

export function expectedEntityPaths(
  entities: { id: string; kind: Kind }[],
  live: ReadonlySet<Kind>,
  viewOf: Partial<Record<Kind, (id: string) => unknown>>,
  pathOf: (id: string) => string | null,
): { paths: string[]; problems: string[] } {
  const paths: string[] = [];
  const problems: string[] = [];
  for (const { id, kind } of entities) {
    if (!live.has(kind)) continue;
    const view = viewOf[kind];
    if (!view) problems.push(`no view function checks ${kind} pages (${id})`);
    else if (view(id) !== null) paths.push(pathOf(id) ?? `${id} has no page path`);
  }
  return { paths, problems };
}

export function missingEntityPages(expectedPaths: string[], pages: Set<string>): string[] {
  return expectedPaths.filter((path) => !pages.has(path));
}

const LASTMOD_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function sitemapProblems(sitemap: string, pages: Set<string>, buildDate: string): string[] {
  const problems: string[] = [];
  const listed = new Map<string, string | undefined>();
  for (const [, body] of sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = body!.match(/<loc>([^<]*)<\/loc>/)?.[1];
    if (loc === undefined) continue;
    if (!loc.startsWith(SITE)) problems.push(`sitemap lists ${loc}, which is not on ${SITE}`);
    else if (listed.has(loc.slice(SITE.length))) problems.push(`sitemap lists ${loc.slice(SITE.length)} twice`);
    else listed.set(loc.slice(SITE.length), body!.match(/<lastmod>([^<]*)<\/lastmod>/)?.[1]);
  }
  for (const path of pages) if (!listed.has(path)) problems.push(`sitemap lacks ${path}`);
  for (const [path, lastmod] of listed) {
    if (!pages.has(path)) problems.push(`sitemap lists ${path}, which has no page`);
    if (lastmod === undefined) problems.push(`sitemap has no lastmod for ${path}`);
    else if (!LASTMOD_DATE.test(lastmod) || !isValidFullDate(lastmod)) problems.push(`sitemap lastmod ${lastmod} for ${path} is not a YYYY-MM-DD date`);
    else if (lastmod > buildDate) problems.push(`sitemap lastmod ${lastmod} for ${path} is after the build date ${buildDate}`);
  }
  return problems;
}

const FEED = /^(.*\/)feed\.(xml|json)$/;

function jsonFeedProblems(text: string): string[] {
  try {
    const feed = JSON.parse(text);
    if (feed?.version !== "https://jsonfeed.org/version/1.1") return ["not a JSON Feed 1.1"];
    return Array.isArray(feed.items) ? [] : ["JSON Feed has no items array"];
  } catch {
    return ["JSON Feed does not parse"];
  }
}

export function feedProblems(path: string, text: string): string[] {
  if (path.endsWith(".json")) return jsonFeedProblems(text);
  const problems = xmlProblems(text);
  if (!/^<\?xml[^>]*\?>\s*<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/.test(text)) problems.push("not an Atom feed");
  return problems;
}

export function strayFeeds(files: Set<string>, pages: Set<string>): string[] {
  const dirs = new Set([...files].flatMap((file) => file.match(FEED)?.[1] ?? []));
  return [...dirs].flatMap((dir) => [
    ...["xml", "json"].filter((ext) => !files.has(`${dir}feed.${ext}`)).map((ext) => `${dir}feed.${ext} is missing`),
    ...(pages.has(dir) ? [] : [`${dir} has feeds but no page`]),
  ]);
}

function htmlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return htmlFiles(full);
    return name.endsWith(".html") ? [full] : [];
  });
}

const JS_TYPES = new Set(["", "module", "text/javascript", "application/javascript"]);

function attribute(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\s${name}=["']([^"']*)["']`))?.[1];
}

const STATIC_IMPORT = /(?<![\w$.])(?:import\s*(?:[\w$*{},\s]+?\s*from\s*)?|export\s*[\w$*{},\s]*?\s*from\s*)["']([^"']+)["']/g;

function staticImports(code: string, from: string): string[] {
  return [...code.matchAll(STATIC_IMPORT)]
    .map(([, spec]) => spec!)
    .filter((spec) => spec.startsWith("/") || spec.startsWith("."))
    .map((spec) => new URL(spec, new URL(from, "http://site")).pathname);
}

export function jsBudgetProblems(dist: string, limitBytes: number): string[] {
  const problems: string[] = [];
  for (const file of htmlFiles(dist)) {
    const html = readFileSync(file, "utf8");
    const path = `/${file.slice(dist.length).replace(/^[\\/]+/, "").split("\\").join("/")}`.replace(/index\.html$/, "");
    const queue: string[] = [];
    for (const [tag] of html.matchAll(/<script\b[^>]*\bsrc=[^>]*>/g)) {
      const src = attribute(tag, "src");
      if (src && JS_TYPES.has(attribute(tag, "type") ?? "")) queue.push(src.split(/[?#]/)[0]!);
    }
    for (const [tag] of html.matchAll(/<link\b[^>]*\brel=["']modulepreload["'][^>]*>/g)) {
      const href = attribute(tag, "href");
      if (href) queue.push(href.split(/[?#]/)[0]!);
    }
    let bytes = 0;
    for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (/\bsrc=/.test(attrs!) || !JS_TYPES.has(attribute(attrs!, "type") ?? "")) continue;
      bytes += gzipSync(body!).length;
      queue.push(...staticImports(body!, path));
    }
    const counted = new Set<string>();
    while (queue.length > 0) {
      const src = queue.shift()!;
      if (counted.has(src)) continue;
      counted.add(src);
      const local = join(dist, src);
      if (!existsSync(local)) {
        problems.push(`${path} references ${src}, which is not in the build`);
        continue;
      }
      const code = readFileSync(local);
      bytes += gzipSync(code).length;
      queue.push(...staticImports(code.toString("utf8"), src));
    }
    if (bytes > limitBytes) problems.push(`${path} uses ${bytes} gzipped bytes of JavaScript, over the limit of ${limitBytes}`);
  }
  return problems;
}

export function liveToolProblems(livePaths: string[], pages: Set<string>): string[] {
  return livePaths.filter((path) => !pages.has(path)).map((path) => `the live tool ${path} has no built page`);
}

const TOOL_AS_OF = /id="tool-as-of"[^>]*>([^<]*)</;

export function builtToolDate(data: Record<string, string>, fallback: string): string {
  for (const path of Object.keys(data).sort()) {
    const asOf = (JSON.parse(data[path]!) as { today?: unknown }).today;
    if (typeof asOf === "string") return asOf;
  }
  return fallback;
}

export function toolDateProblems(pages: Map<string, string>, data: Record<string, string>, today: string): string[] {
  const problems: string[] = [];
  for (const [path, html] of pages) {
    const shown = TOOL_AS_OF.exec(html)?.[1]?.trim();
    if (shown !== undefined && shown !== date(today)) problems.push(`${path} shows As of ${shown}, not the build date ${date(today)}`);
  }
  for (const [path, text] of Object.entries(data)) {
    const asOf = (JSON.parse(text) as { today?: unknown }).today;
    if (asOf !== today) problems.push(`${path} is as of ${typeof asOf === "string" ? asOf : "nothing"}, not the build date ${today}`);
  }
  return problems;
}

function ogImageUrl(html: string): string | null {
  const url = html.match(/<meta\s+property="og:image"\s+content="([^"]*)"/)?.[1];
  return url?.startsWith(SITE) ? url.slice(SITE.length) : null;
}

export function ogImagePath(html: string): string | null {
  return ogImageUrl(html)?.split("?")[0] ?? null;
}

function ogImageVersion(html: string): string | null {
  const query = ogImageUrl(html)?.split("?")[1];
  return query === undefined ? null : new URLSearchParams(query).get("v");
}

export function ogImageProblems(pages: Map<string, string>, sizes: Map<string, { width: number; height: number } | null>, ownImagePaths: Set<string>, versions: OgManifest): string[] {
  const problems: string[] = [];
  const users = new Map<string, string[]>();
  for (const [path, html] of pages) {
    const image = ogImagePath(html);
    if (image === null) {
      problems.push(`${path}: og:image is missing or not on ${SITE}`);
      continue;
    }
    const size = sizes.get(image);
    if (!size) problems.push(`${path}: og:image ${image} is not in the build or is not an image`);
    else if (size.width !== OG_WIDTH || size.height !== OG_HEIGHT) problems.push(`${path}: og:image ${image} is ${size.width}x${size.height}, not ${OG_WIDTH}x${OG_HEIGHT}`);
    const version = ogImageVersion(html);
    if (version !== versions[image]) problems.push(`${path}: og:image ${image} has version ${version || "none"}, not the image's current ${versions[image] ?? "(not in the manifest)"}`);
    if (!/<meta\s+name="twitter:card"\s+content="summary_large_image"/.test(html) || !html.includes(`<meta name="twitter:image" content="${SITE}${ogImageUrl(html)}"`)) problems.push(`${path}: twitter:card isn't summary_large_image with the same image`);
    if (ownImagePaths.has(path)) {
      if (image !== ogPath(path) || image === "/og/site.png") problems.push(`${path}: should use its own image ${ogPath(path)}, not ${image}`);
      users.set(image, [...(users.get(image) ?? []), path]);
    }
  }
  for (const [image, paths] of users) if (paths.length > 1) problems.push(`${paths.join(", ")} share the image ${image}`);
  return problems;
}

const LLMS_PLACEHOLDER = /undefined|NaN|\[object Object\]|\bnull\b/;

export function llmsProblems(index: string | null, full: string | null, entityPaths: string[], maxBytes: number): string[] {
  const problems: string[] = [];
  if (index === null) problems.push("llms.txt is missing");
  else if (!index.startsWith("# open-points\n") || !index.includes("\n## Sections\n") || !index.includes(`](${SITE}/llms-full.txt)`)) problems.push("llms.txt isn't the index: it needs the # open-points title, a Sections list and a link to llms-full.txt");
  if (full === null) {
    problems.push("llms-full.txt is missing");
    return problems;
  }
  const lines = full.split("\n");
  for (const path of entityPaths) {
    const times = lines.filter((line) => line === `${SITE}${path}`).length;
    if (times === 0) problems.push(`llms-full.txt has no block for ${path}`);
    else if (times > 1) problems.push(`llms-full.txt lists ${path} ${times} times`);
  }
  for (const [name, text] of [["llms.txt", index], ["llms-full.txt", full]] as const) {
    const bad = text?.match(LLMS_PLACEHOLDER);
    if (bad) problems.push(`${name} contains "${bad[0]}"`);
  }
  const size = Buffer.byteLength(full);
  if (size > maxBytes) problems.push(`llms-full.txt is ${size} bytes, over the ${maxBytes} byte limit`);
  return problems;
}

const LEAKS: { shown: string; pattern: RegExp }[] = [
  { shown: "undefined", pattern: /\bundefined\b/ },
  { shown: "NaN", pattern: /\bNaN\b/ },
  { shown: "[object Object]", pattern: /\[object Object\]/ },
];

const leaksIn = (text: string) => LEAKS.filter(({ pattern }) => pattern.test(text)).map(({ shown }) => shown);

export function leakedTextProblems(pages: Map<string, string>): string[] {
  return [...pages].flatMap(([path, html]) => leaksIn(plainText(html)).map((shown) => `${path}: the page text shows "${shown}"`));
}

function stringLeaks(value: unknown, at: string): string[] {
  if (typeof value === "string") return leaksIn(value).map((shown) => `${at} shows "${shown}"`);
  if (Array.isArray(value)) return value.flatMap((item, i) => stringLeaks(item, `${at}[${i}]`));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) => stringLeaks(item, at === "" ? key : `${at}.${key}`));
}

export function toolDataTextProblems(data: Record<string, string>): string[] {
  return Object.entries(data).flatMap(([path, text]) => {
    try {
      return stringLeaks(JSON.parse(text), "").map((p) => `${path}: ${p}`);
    } catch {
      return [`${path}: is not valid JSON`];
    }
  });
}

export function metaDescription(html: string): string | null {
  const raw = html.match(/<meta\s+name="description"\s+content="([^"]*)"/)?.[1];
  return raw === undefined ? null : plainText(raw);
}

const COMPARISON_CLAUSE = /, (the (highest|lowest|usual)|above|below)\b[^,]*$/i;

export function descriptionProblems(pages: Map<string, string>): string[] {
  const problems: string[] = [];
  for (const [path, html] of pages) {
    const description = metaDescription(html);
    if (description === null) continue;
    const body = description.replace(/[….\s]+$/, "");
    const last = body.split(" ").at(-1)!.replace(/[,;:]+$/, "").toLowerCase();
    if ((body.match(/\(/g) ?? []).length > (body.match(/\)/g) ?? []).length) problems.push(`${path}: the description has an unclosed "("`);
    if (/[\d$%]$/.test(body) && description.endsWith("…")) problems.push(`${path}: the description is cut off after a number`);
    if (DANGLING.has(last) && description.endsWith("…")) problems.push(`${path}: the description ends on "${last}"`);
    if (COMPARISON_CLAUSE.test(body) && description.endsWith("…")) problems.push(`${path}: the description ends inside a comparison clause`);
  }
  return problems;
}
