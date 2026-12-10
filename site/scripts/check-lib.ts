import { xmlProblems } from "../src/lib/xml.js";

const SITE = "https://op.iexj.com";

function count(html: string, pattern: RegExp): number {
  return (html.match(pattern) ?? []).length;
}

export function pageProblems(html: string, path: string, { noindex = false }: { noindex?: boolean } = {}): string[] {
  const problems: string[] = [];
  const head = html.match(/<head[\s>][\s\S]*?<\/head>/)?.[0] ?? "";
  const titles = count(head, /<title[\s>]/g);
  if (titles === 0) problems.push("missing <title>");
  if (titles > 1) problems.push("more than one <title>");
  if (!/<meta\s+name="description"\s+content="[^"]+"/.test(html)) problems.push("missing meta description");
  const canonical = html.match(/<link\s+rel="canonical"\s+href="([^"]*)"/)?.[1];
  if (!noindex && canonical !== `${SITE}${path}`) problems.push(`canonical is ${canonical ?? "missing"}, expected ${SITE}${path}`);
  if (count(html, /<h1[\s>]/g) > 1) problems.push("more than one <h1>");
  for (const [, json] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      JSON.parse(json!);
    } catch {
      problems.push("JSON-LD does not parse");
    }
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

export function missingCardPages(cardIds: string[], pages: Set<string>): string[] {
  return cardIds.filter((id) => {
    const [, , issuer, slug] = id.split("/");
    return !pages.has(`/cards/${issuer}/${slug}/`);
  });
}

export function sitemapGaps(sitemap: string, pages: Set<string>): string[] {
  return [...pages].filter((path) => !sitemap.includes(`<loc>${SITE}${path}</loc>`));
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
