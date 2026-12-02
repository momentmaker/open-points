import { createHash } from "node:crypto";

export interface NormalizeRules {
  drop_lines: Record<string, string[]>;
}

export interface LineDiff {
  removed: string[];
  added: string[];
}

const CHROME = /<(nav|header|footer)\b[\s\S]*?<\/\1>/gi;
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";
const DATES = new RegExp(
  [`\\b(${MONTHS})\\.? \\d{1,2}(st|nd|rd|th)?,? \\d{4}\\b`, `\\b\\d{1,2} (${MONTHS}) \\d{4}\\b`, "\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b", "\\b\\d{4}-\\d{2}-\\d{2}\\b"].join("|"),
  "gi",
);
const QUERY = /(https?:\/\/[^\s?#]+)[?#][^\s]*/g;

export function stripChrome(html: string): string {
  return html.replace(CHROME, "");
}

export function normalizePage(text: string, host: string, rules: NormalizeRules): string {
  const patterns = [...(rules.drop_lines["*"] ?? []), ...(rules.drop_lines[host] ?? [])].map((p) => new RegExp(p, "i"));
  return text
    .split("\n")
    .map((line) => line.replace(DATES, "").replace(QUERY, "$1").replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0 && !patterns.some((p) => p.test(line)))
    .join("\n");
}

export function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function lineDiff(previous: string, next: string): LineDiff {
  const before = previous.split("\n");
  const after = next.split("\n");
  const kept = new Set(after);
  const had = new Set(before);
  return { removed: before.filter((l) => !kept.has(l)), added: after.filter((l) => !had.has(l)) };
}

export function diffExcerpt(diff: LineDiff, maxLines = 20): string {
  const lines = [...diff.removed.map((l) => `- ${l}`), ...diff.added.map((l) => `+ ${l}`)];
  const shown = lines.slice(0, maxLines);
  const rest = lines.length - shown.length;
  return rest > 0 ? `${shown.join("\n")}\n… ${rest} more changed lines` : shown.join("\n");
}
