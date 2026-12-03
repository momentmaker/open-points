import type { PartnerRow } from "./extract.js";
import type { PartnerReport } from "./records.js";

const cell = (text: string): string => text.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|");
const ratio = (r: PartnerRow): string => `${r.ratio_from}:${r.ratio_to}`;

export function partnersMarkdown(sourceName: string, pages: string[], report: PartnerReport, dropped: { row: PartnerRow; reason: string }[]): string {
  const out: string[] = [`Transfer partners of ${sourceName}, read from ${pages.length === 1 ? "this page" : "these pages"}:`, "", ...pages.map((p) => `- ${p}`), ""];
  if (report.added.length > 0) {
    out.push("### Routes added", "", "| Partner on the page | Program | Ratio | Quote |", "|---|---|---|---|");
    for (const a of report.added) out.push(`| ${cell(a.row.partner)} | \`${a.to}\` | ${ratio(a.row)} | ${cell(a.row.quote)} |`);
    out.push("");
  }
  if (report.changed.length > 0) {
    out.push("### Routes changed", "", "| Partner | Program | Fields | New ratio |", "|---|---|---|---|");
    for (const c of report.changed) out.push(`| ${cell(c.row.partner)} | \`${c.to}\` | ${c.changes.map((x) => x.field).join(", ")} | ${ratio(c.row)} |`);
    out.push("");
  }
  if (report.proposed.length > 0) {
    out.push("### Proposed new programs and carriers (merging this PR accepts them)", "", "| Name on the page | Program | Carrier |", "|---|---|---|");
    for (const p of report.proposed) out.push(`| ${cell(p.name)} | \`global/programs/${p.slug}\` | ${p.iata ? `${p.iata} ${p.carrierName ?? ""}`.trim() : "—"} |`);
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
  if (report.unchanged.length > 0) out.push(`${report.unchanged.length} route${report.unchanged.length === 1 ? "" : "s"} unchanged.`);
  return out.join("\n");
}
