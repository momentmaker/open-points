const SITE = "https://op.iexj.com";

function count(html: string, pattern: RegExp): number {
  return (html.match(pattern) ?? []).length;
}

export function pageProblems(html: string, path: string): string[] {
  const problems: string[] = [];
  const head = html.match(/<head[\s>][\s\S]*?<\/head>/)?.[0] ?? "";
  const titles = count(head, /<title[\s>]/g);
  if (titles === 0) problems.push("missing <title>");
  if (titles > 1) problems.push("more than one <title>");
  if (!/<meta\s+name="description"\s+content="[^"]+"/.test(html)) problems.push("missing meta description");
  const canonical = html.match(/<link\s+rel="canonical"\s+href="([^"]*)"/)?.[1];
  if (canonical !== `${SITE}${path}`) problems.push(`canonical is ${canonical ?? "missing"}, expected ${SITE}${path}`);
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
