import type { AwardQuote } from "../../awards.js";
import type { Eligibility, Verdict } from "../../rules.js";
import type { Route } from "../../routes.js";
import type { Dataset } from "../../state.js";
import { CHART_PRICE_LABEL, type QuoteRow } from "../../../site/src/model/award-tool.js";
import { NO_BLOCK, RESULT_LABEL } from "../../../site/src/model/eligibility-tool.js";
import { entityName } from "../../../site/src/model/names.js";
import { date, money as siteMoney } from "../../../site/src/lib/format.js";
import { UNNAMED_KINDS, type ChangeItem, type Found, type SearchResult } from "../open-points.js";

const UNKNOWN_STATE = "open-points has no recorded state for this date.";

function money(amount: number, currency: string): string | null {
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  if (currency === "USD") return siteMoney(amount);
  try {
    const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
    const fractionDigits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(amount / 10 ** fractionDigits);
  } catch {
    return null;
  }
}

function leafText(value: unknown): string {
  if (value === null) return "unknown";
  if (value === "none") return "none";
  return String(value);
}

const pointerSegment = (key: string) => key.replaceAll("~", "~0").replaceAll("/", "~1");

function isMoneyHolder(value: Record<string, unknown>): value is { amount: number; currency: string } {
  return typeof value.amount === "number" && typeof value.currency === "string";
}

// A line is [its pointer, its text, the pointers it stands for]; a money line also stands for its currency.
type Line = [string, string, string[]];

function leaves(value: unknown, pointer: string, out: Line[]): void {
  if (Array.isArray(value) && value.length > 0) {
    value.forEach((item, index) => leaves(item, `${pointer}/${index}`, out));
    return;
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length > 0) {
    const record = value as Record<string, unknown>;
    const holder = isMoneyHolder(record);
    for (const [key, child] of Object.entries(record)) {
      if (holder && key === "currency") continue;
      if (holder && key === "amount") {
        out.push([`${pointer}/amount`, money(record.amount as number, record.currency as string) ?? `${record.amount} ${record.currency}`, [`${pointer}/amount`, `${pointer}/currency`]]);
        continue;
      }
      leaves(child, `${pointer}/${pointerSegment(key)}`, out);
    }
    return;
  }
  const empty = Array.isArray(value) ? "[]" : typeof value === "object" && value !== null ? "{}" : null;
  out.push([pointer, empty ?? leafText(value), [pointer]]);
}

const isUncertain = (pointer: string, uncertain: string[]) =>
  uncertain.some((path) => pointer === path || pointer.startsWith(`${path}/`) || path.startsWith(`${pointer}/`));

export function stateLines(state: unknown, uncertain: string[]): string[] {
  const out: Line[] = [];
  leaves(state, "", out);
  return out.map(([pointer, text, covers]) => `${pointer === "" ? "/" : pointer}: ${text}${covers.some((p) => isUncertain(p, uncertain)) ? " (uncertain)" : ""}`);
}

export function foundLines(dataset: Dataset, found: Found<unknown>): string[] {
  const head = [
    UNNAMED_KINDS.has(found.kind) ? found.id : entityName(dataset, found.id, found.asOf, found.id),
    found.id,
    `As of ${date(found.asOf)} · ${found.audience} applicants`,
  ];
  const moved = found.movedFrom === undefined ? [] : [`Moved from ${found.movedFrom}`];
  if (found.state === null) return [...head, ...moved, `Unknown on ${date(found.asOf)}: ${UNKNOWN_STATE}`];
  return [...head, found.verified ? "Verified" : "Not verified", ...moved, ...stateLines(found.state, found.uncertain)];
}

export function unknownToolLine(asOf: string, what: string): string {
  return `Unknown on ${date(asOf)}: open-points has no record of ${what} on this date.`;
}

export function routeLines(dataset: Dataset, routes: Route[], asOf: string): string[] {
  if (routes.length === 0) return [`No routes found on ${date(asOf)}.`];
  const name = (id: string) => entityName(dataset, id, asOf, id);
  return routes.map((route) => {
    const steps = route.hops.map((hop) => {
      const ratio = hop.ratio === null ? "(ratio unknown)" : `(${hop.ratio.from}:${hop.ratio.to})`;
      return `${name(hop.to)} ${ratio}`;
    });
    const start = name(route.hops[0]?.from ?? route.bookWith);
    return `${[start, ...steps].join(" → ")}; book with ${name(route.bookWith)}`;
  });
}

export function awardLines(row: QuoteRow, quote: AwardQuote): string[] {
  const verified = row.verified ?? (quote.status === "priced" ? "unverified chart" : null);
  const lines = [`${row.program.name}: ${row.price}`, ...row.detail, ...(verified === null ? [] : [verified])];
  return row.kind === "unknown" ? lines : [...lines, CHART_PRICE_LABEL];
}

function verdictLines(label: string, verdict: Verdict, dataset: Dataset, asOf: string): string[] {
  const reasons = verdict.reasons.map((reason) => {
    const until = reason.until === null ? "" : ` (until ${date(reason.until)})`;
    const unverified = reason.verified ? "" : " [not verified]";
    const name = entityName(dataset, reason.rule, asOf, reason.rule);
    const said = name === reason.summary ? reason.summary : `${name}: ${reason.summary}`;
    return `  - ${said}${until}${unverified}`;
  });
  const none = reasons.length === 0 && verdict.status === "likely" ? [`  - ${NO_BLOCK}`] : [];
  return [`${label}: ${verdict.status}`, ...reasons, ...none];
}

export function eligibilityLines(dataset: Dataset, result: Eligibility, asOf: string): string[] {
  return [...verdictLines("Approval", result.approval, dataset, asOf), ...verdictLines("Bonus", result.bonus, dataset, asOf), RESULT_LABEL];
}

export function searchLines(results: SearchResult[]): string[] {
  return results.map((result) => `${result.id}  ${result.kind}  ${result.name}`);
}

export function changeLines(items: ChangeItem[]): string[] {
  return items.map((item) => `${date(item.date)}  ${item.text}`);
}
