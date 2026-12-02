import { describeValue } from "./questions.js";
import type { LeadOutcome } from "./apply.js";
import type { Lead, LeadValue } from "./types.js";

const cell = (text: string): string => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

function shown(path: string, value: LeadValue): string {
  if (path === "/annual_fee") return describeValue(path, { amount: value.amount_minor ?? 0 });
  if (path === "/fx_fee_bps") return describeValue(path, value.bps ?? 0);
  if (path === "/offers/public") return `${(value.points ?? 0).toLocaleString("en-US")} points`;
  return value.points === null ? "unknown rate" : `${value.points}x`;
}

const row = (lead: Lead, detail: string): string =>
  `| \`${lead.path}\` | ${lead.audience} | ${lead.date} | ${cell(shown(lead.path, lead.to))} | [${lead.source_kind}](${lead.source_url}) | ${cell(detail)} |`;

export function leadsMarkdown(id: string, outcomes: LeadOutcome[], unconfirmed: { lead: Lead; reason: string }[]): string {
  if (outcomes.length === 0 && unconfirmed.length === 0) return `Leads for \`${id}\`.\n\nNo leads found.\n`;
  const header = "| Path | Audience | Date | New value | Source | Result |\n|---|---|---|---|---|---|";
  const applied = outcomes.filter((o) => o.result !== "conflicting");
  const conflicting = outcomes.filter((o) => o.result === "conflicting");
  const lines = [`Leads for \`${id}\`: ${applied.length} applied, ${conflicting.length} conflicting, ${unconfirmed.length} unconfirmed.`, ""];
  lines.push("## Applied", "", header, ...applied.map((o) => row(o.lead, `${o.result}: ${o.detail}`)), "");
  lines.push("## Conflicting (not applied)", "", header, ...conflicting.map((o) => row(o.lead, o.detail)), "");
  lines.push("## Unconfirmed (not applied)", "", header, ...unconfirmed.map((u) => row(u.lead, u.reason)), "");
  lines.push("Blog and forum sources are cited by URL only. Events backed only by them are unverified until a primary source confirms them.");
  return `${lines.join("\n")}\n`;
}
