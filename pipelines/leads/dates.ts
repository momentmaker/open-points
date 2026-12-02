const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function monthNames(month: number): string {
  const name = MONTHS[month - 1];
  return `(?:${name}|${name.slice(0, 3)}\\.?)`;
}

export function flatten(text: string): string {
  return text.replace(/\s+/g, " ").toLowerCase();
}

export function statesDate(text: string, date: string): boolean {
  return dateIndices(flatten(text), date).length > 0;
}

export function dateIndices(flat: string, date: string): number[] {
  const [y, m, d] = date.split("-").map(Number);
  const month = monthNames(m);
  const mm = String(m).padStart(2, "0");
  const found = (pattern: string) => [...flat.matchAll(new RegExp(pattern, "g"))].map((m) => m.index ?? 0);
  if (!d) return found(`${month} ${y}(?!\\d)|(?<!\\d)${y}-${mm}(?!-?\\d)`);
  const dd = String(d).padStart(2, "0");
  const yy = String(y).slice(2);
  const ordinal = `${d}(?:st|nd|rd|th)?`;
  const patterns = [
    `${month} ${ordinal},? ${y}`,
    `(?<!\\d)${ordinal} ${month},? ${y}`,
    `(?<!\\d)0?${m}/0?${d}/(?:${y}|${yy})(?!\\d)`,
    `(?<!\\d)${y}-${mm}-${dd}(?!\\d)`,
  ];
  return patterns.flatMap(found);
}
