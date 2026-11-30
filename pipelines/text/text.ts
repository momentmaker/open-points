const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  reg: "®",
  trade: "™",
  copy: "©",
  hellip: "…",
};

const MAX_CODE_POINT = 0x10ffff;
const DROPPED_ELEMENTS = /<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi;
const BLOCK_BREAKS = /<\/(p|div|li|h[1-6]|tr|section|article|header|footer|ul|ol|table)>|<br\s*\/?>/gi;

export const BLANK_THRESHOLD = 400;

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code.startsWith("#")) {
      const value = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value <= MAX_CODE_POINT ? String.fromCodePoint(value) : match;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });
}

export function htmlToText(html: string): string {
  const withoutMarkup = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(DROPPED_ELEMENTS, " ")
    .replace(BLOCK_BREAKS, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(withoutMarkup)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

export function looksBlank(text: string): boolean {
  return text.length < BLANK_THRESHOLD;
}

export function normalizeForMatch(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

export function compactForMatch(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}
