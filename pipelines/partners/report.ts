import { shortQuote } from "../backfill/assemble.js";
import type { DroppedCardRatio, PartnerRow } from "./extract.js";
import type { CardRatio, FieldChange, PartnerReport, SourceKind } from "./records.js";

const UNSTATED = "—";
const VALUE_LIMIT = 60;

const cell = (text: string): string => text.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");
const ratio = (r: PartnerRow): string => `${r.ratio_from}:${r.ratio_to}`;
const describeCardRatios = (cardRatios: CardRatio[]): string => cardRatios.map((c) => `${c.card} ${c.ratio.from}:${c.ratio.to}`).join(", ");
const ratioWithCards = (r: PartnerRow, cardRatios: CardRatio[]): string => (cardRatios.length === 0 ? ratio(r) : `${ratio(r)} (${describeCardRatios(cardRatios)})`);
const sourceLabel = (kind: SourceKind): string => (kind === "blog" ? "blog" : "official");

function describeValue(field: string, value: unknown): string {
  if (field === "ratio" && value !== null && typeof value === "object") {
    const r = value as { from: number; to: number };
    return `${r.from}:${r.to}`;
  }
  if (field === "ratio_by_card" && value !== null && typeof value === "object") {
    return describeCardRatios(Object.entries(value as Record<string, CardRatio["ratio"]>).map(([card, r]) => ({ card, ratio: r })));
  }
  const json = JSON.stringify(value);
  return json.length > VALUE_LIMIT ? `${json.slice(0, VALUE_LIMIT - 1)}…` : json;
}

const describeChange = (c: FieldChange): string => `${c.field} ${describeValue(c.field, c.from)} → ${describeValue(c.field, c.to)}`;

function describeFee(fee: PartnerRow["fee"]): string {
  if (!fee) return UNSTATED;
  const cap = fee.cap_minor === null ? "" : `, cap ${fee.cap_minor}`;
  return `${fee.amount_minor} ${fee.currency} minor units per ${fee.per_points} points${cap}`;
}

function cardRatioQuotes(report: PartnerReport): string[] {
  const rows = [...report.added, ...report.changed, ...report.filled].map((entry) => entry.row);
  return rows.flatMap((row) => row.card_ratios.map((c) => `- ${cell(row.partner)}, ${cell(c.card)}: ${cell(shortQuote(c.quote))}`));
}

export function partnersMarkdown(
  sourceName: string,
  pages: string[],
  report: PartnerReport,
  dropped: { row: PartnerRow; reason: string }[],
  cardRatiosDropped: DroppedCardRatio[] = [],
): string {
  const out: string[] = [`Transfer partners of ${sourceName}, read from ${pages.length === 1 ? "this page" : "these pages"}:`, "", ...pages.map((p) => `- ${p}`), ""];
  if (report.added.length > 0) {
    out.push("### Routes added", "", "| Partner on the page | Program | Ratio | Minimum | Fee | Source | Quote |", "|---|---|---|---|---|---|---|");
    for (const a of report.added) {
      out.push(`| ${cell(a.row.partner)} | \`${a.to}\` | ${ratioWithCards(a.row, a.cardRatios)} | ${a.row.minimum ?? UNSTATED} | ${cell(describeFee(a.row.fee))} | ${sourceLabel(a.sourceKind)} | ${cell(shortQuote(a.row.quote))} |`);
    }
    out.push("");
  }
  if (report.changed.length > 0) {
    out.push("### Routes changed", "", "| Partner | Program | Change | Source |", "|---|---|---|---|");
    for (const c of report.changed) out.push(`| ${cell(c.row.partner)} | \`${c.to}\` | ${cell(c.changes.map(describeChange).join("; "))} | ${sourceLabel(c.sourceKind)} |`);
    out.push("");
  }
  if (report.filled.length > 0) {
    out.push("### Values filled in (unknown before; set in the initial state, not dated)", "", ...report.filled.map((f) => `- \`${f.to}\`: ${f.fields.join(", ")}`), "");
  }
  if (report.reverified.length > 0) {
    out.push("### Routes re-verified (an official page now states every known value; cited as primary)", "", ...report.reverified.map((r) => `- \`${r}\``), "");
  }
  if (report.carriersFilled.length > 0) {
    out.push("### Carriers given their program (unknown before; set in the initial state)", "", ...report.carriersFilled.map((c) => `- \`${c.carrier}\`: \`${c.program}\``), "");
  }
  const quotes = cardRatioQuotes(report);
  if (quotes.length > 0) out.push("### Card ratio quotes", "", ...quotes, "");
  if (report.proposed.length > 0) {
    out.push("### Proposed new programs and carriers (merging this PR accepts them)", "", "| Name on the page | Program | Program name | Carrier |", "|---|---|---|---|");
    for (const p of report.proposed) {
      out.push(`| ${cell(p.name)} | \`global/programs/${p.slug}\` | ${cell(p.programName)} | ${p.iata ? cell(`${p.iata} ${p.carrierName ?? ""}`.trim()) : UNSTATED} |`);
    }
    out.push("");
  }
  if (report.aliasesMatched.length > 0) {
    out.push("### Names matched to existing programs (merging this PR records the alias)", "", "| Name on the page | Program |", "|---|---|");
    for (const a of report.aliasesMatched) out.push(`| ${cell(a.name)} | \`${a.to}\` |`);
    out.push("");
  }
  if (report.missing.length > 0) out.push("### Routes no longer on the page (not removed; decide by hand)", "", ...report.missing.map((m) => `- \`${m}\``), "");
  if (report.conflicts.length > 0) out.push("### Conflicts", "", ...report.conflicts.map((c) => `- ${c}`), "");
  if (dropped.length > 0) out.push("### Rows dropped", "", ...dropped.map((d) => `- ${cell(d.row.partner)}: ${d.reason}`), "");
  if (cardRatiosDropped.length > 0) out.push("### Card ratios dropped", "", ...cardRatiosDropped.map((d) => `- ${cell(d.partner)}, ${cell(d.card)}: ${d.reason}`), "");
  if (report.unchanged.length > 0) out.push(`${report.unchanged.length} route${report.unchanged.length === 1 ? "" : "s"} unchanged.`);
  return out.join("\n");
}
