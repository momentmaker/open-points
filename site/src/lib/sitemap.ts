import { escapeXml } from "./xml.js";

const CRAWLERS = ["*", "GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "CCBot", "Applebot-Extended"];


export function sitemapXml(entries: { url: string; lastmod: string }[]): string {
  const urls = entries.map((e) => `<url><loc>${escapeXml(e.url)}</loc><lastmod>${escapeXml(e.lastmod)}</lastmod></url>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
}

export function robotsTxt(siteUrl: string): string {
  const blocks = CRAWLERS.map((bot) => `User-agent: ${bot}\nAllow: /`).join("\n\n");
  return `# For language models: ${siteUrl}/llms.txt\n\n${blocks}\n\nSitemap: ${siteUrl}/sitemap.xml\n`;
}
