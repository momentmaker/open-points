const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function money(cents) {
    if (cents === null || cents === undefined)
        return "Not recorded";
    const dollars = cents / 100;
    const whole = Number.isInteger(dollars);
    return `$${dollars.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}
export function points(n) {
    return n.toLocaleString("en-US");
}
export function pointsShort(n) {
    if (n < 1000)
        return String(n);
    const k = n / 1000;
    return `${Number.isInteger(k) ? k : Number(k.toFixed(1))}K`;
}
function parts(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return [y, m, d];
}
export function date(iso) {
    const [y, m, d] = parts(iso);
    return `${MONTHS[m - 1]} ${d}, ${y}`;
}
export function monthDay(iso) {
    const [, m, d] = parts(iso);
    return `${MONTHS[m - 1]} ${d}`;
}
export function daysUntil(fromIso, toIso) {
    return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}
export function shiftMonth(month, by) {
    const [y, m] = month.split("-").map(Number);
    const index = y * 12 + (m - 1) + by;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}
export function dateWindow(start, end) {
    if (start === end)
        return date(start);
    const [sy, sm, sd] = parts(start);
    const [ey, em, ed] = parts(end);
    if (sy !== ey)
        return `${date(start)} – ${date(end)}`;
    if (sm !== em)
        return `${monthDay(start)} – ${monthDay(end)}, ${ey}`;
    return `${MONTHS[sm - 1]} ${sd}–${ed}, ${ey}`;
}
const sameYear = (iso, today) => iso.slice(0, 4) === today.slice(0, 4);
export function boardDate(iso, today) {
    return sameYear(iso, today) ? monthDay(iso) : date(iso);
}
export function boardWindow(start, end, today) {
    const [sy, sm] = parts(start);
    const [ey, em, ed] = parts(end);
    if (sy !== ey)
        return { from: date(start), to: date(end), separator: " – " };
    const year = sameYear(end, today) ? "" : `, ${ey}`;
    if (sm !== em)
        return { from: monthDay(start), to: `${monthDay(end)}${year}`, separator: " – " };
    return { from: monthDay(start), to: `${ed}${year}`, separator: "–" };
}
export function flapDate(iso) {
    const [, m, d] = parts(iso);
    return `${MONTHS[m - 1]} ${String(d).padStart(2, "0")}`.toUpperCase();
}
export function monthYear(month) {
    const [y, m] = month.split("-").map(Number);
    return `${MONTHS[m - 1]} ${y}`;
}
export function monthName(month) {
    const [y, m] = month.split("-").map(Number);
    return `${MONTH_NAMES[m - 1]} ${y}`;
}
export function daysShort(days) {
    return days === 0 ? "today" : `${days}d`;
}
export function inDays(days) {
    if (days === 0)
        return "today";
    return days === 1 ? "in 1 day" : `in ${days} days`;
}
export function percentChange(pct) {
    if (pct === 0)
        return "0%";
    return `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`;
}
export function listText(parts) {
    return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
export function plural(n, word, pluralWord = `${word}s`) {
    return `${n} ${n === 1 ? word : pluralWord}`;
}
