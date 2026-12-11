export type DateSpec = string | { not_before: string; not_after: string };

export interface Window {
  start: string;
  end: string;
}

const FULL = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const MONTH_DAY = /^(\d{2})-(\d{2})$/;
const YEAR = /^\d{4}$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidFullDate(s: string): boolean {
  const match = FULL.exec(s);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function realDate(date: string): string {
  if (!isValidFullDate(date)) throw new Error(`"${date}" is not a real YYYY-MM-DD date`);
  return date;
}

export function isValidMonthDay(s: string): boolean {
  const match = MONTH_DAY.exec(s);
  if (!match) return false;
  const month = Number(match[1]);
  const day = Number(match[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(2000, month);
}

export function toWindow(spec: DateSpec): Window {
  if (typeof spec === "object") {
    if (!isValidFullDate(spec.not_before) || !isValidFullDate(spec.not_after)) {
      throw new Error(`Invalid date window ${JSON.stringify(spec)}: both ends must be real YYYY-MM-DD dates`);
    }
    if (spec.not_before > spec.not_after) {
      throw new Error(`Invalid date window ${JSON.stringify(spec)}: not_before is after not_after`);
    }
    return { start: spec.not_before, end: spec.not_after };
  }
  if (isValidFullDate(spec)) return { start: spec, end: spec };
  const month = MONTH.exec(spec);
  if (month) {
    const monthNumber = Number(month[2]);
    if (monthNumber < 1 || monthNumber > 12) {
      throw new Error(`Invalid date "${spec}": month must be 01 to 12`);
    }
    const last = String(daysInMonth(Number(month[1]), monthNumber)).padStart(2, "0");
    return { start: `${spec}-01`, end: `${spec}-${last}` };
  }
  if (YEAR.test(spec)) return { start: `${spec}-01-01`, end: `${spec}-12-31` };
  throw new Error(`Invalid date "${spec}": use YYYY, YYYY-MM, YYYY-MM-DD or a {not_before, not_after} window`);
}

export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
