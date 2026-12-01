const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function monthNames(month: number): string {
  const name = MONTHS[month - 1];
  return `(?:${name}|${name.slice(0, 3)}\\.?)`;
}

export function statesDate(text: string, date: string): boolean {
  const flat = text.replace(/\s+/g, " ").toLowerCase();
  const [y, m, d] = date.split("-").map(Number);
  const month = monthNames(m);
  const mm = String(m).padStart(2, "0");
  if (!d) return new RegExp(`${month} ${y}(?!\\d)|(?<!\\d)${y}-${mm}(?!-?\\d)`).test(flat);
  const dd = String(d).padStart(2, "0");
  const yy = String(y).slice(2);
  const ordinal = `${d}(?:st|nd|rd|th)?`;
  const patterns = [
    `${month} ${ordinal},? ${y}`,
    `(?<!\\d)${ordinal} ${month},? ${y}`,
    `(?<!\\d)0?${m}/0?${d}/(?:${y}|${yy})(?!\\d)`,
    `(?<!\\d)${y}-${mm}-${dd}(?!\\d)`,
  ];
  return patterns.some((p) => new RegExp(p).test(flat));
}
