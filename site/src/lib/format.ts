const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function money(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "Not recorded";
  const dollars = cents / 100;
  const whole = Number.isInteger(dollars);
  return `$${dollars.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function points(n: number): string {
  return n.toLocaleString("en-US");
}

export function pointsShort(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  return `${Number.isInteger(k) ? k : Number(k.toFixed(1))}K`;
}

function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.split("-").map(Number);
  return [y, m, d];
}

export function date(iso: string): string {
  const [y, m, d] = parts(iso);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

export function monthDay(iso: string): string {
  const [, m, d] = parts(iso);
  return `${MONTHS[m - 1]} ${d}`;
}

export function daysUntil(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

export function dateWindow(start: string, end: string): string {
  if (start === end) return date(start);
  const [sy, sm, sd] = parts(start);
  const [ey, em, ed] = parts(end);
  if (sy !== ey) return `${date(start)} – ${date(end)}`;
  if (sm !== em) return `${monthDay(start)} – ${monthDay(end)}, ${ey}`;
  return `${MONTHS[sm - 1]} ${sd}–${ed}, ${ey}`;
}

export function monthDayWindow(start: string, end: string): string {
  if (start === end) return monthDay(start);
  const [, sm, sd] = parts(start);
  const [, em, ed] = parts(end);
  if (sm === em) return `${MONTHS[sm - 1]} ${sd}–${ed}`;
  return `${monthDay(start)} – ${monthDay(end)}`;
}

export function percentChange(pct: number): string {
  if (pct === 0) return "0%";
  return `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`;
}
