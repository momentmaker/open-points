import type { ReleaseDecision } from "../../src/release-version.js";

export interface SummaryInput {
  dryRun: boolean;
  decision: ReleaseDecision;
  report: string;
  notes: string | null;
  errors: string[];
  exitCode: number;
}

export function decisionLine(decision: ReleaseDecision): string {
  switch (decision.action) {
    case "release":
      return `release ${decision.tag}`;
    case "retry":
      return `retry ${decision.tag}`;
    case "skip":
      return `skip: ${decision.reason}`;
    case "refuse":
      return `refuse: ${decision.reason}`;
  }
}

export function summaryText({ dryRun, decision, report, notes, errors, exitCode }: SummaryInput): string {
  const lines = [`## Release${dryRun ? " (dry run)" : ""}`, "", `**Decision:** ${decisionLine(decision)}`, "", `**Exit:** ${exitCode}`, ""];
  if (errors.length > 0) lines.push("### Problems", "", ...errors.map((e) => `> ${e.replace(/\n/g, "\n> ")}`), "");
  if (notes !== null) lines.push("### Notes", "", notes.replace(/^(#+) /gm, "#$1 "), "");
  lines.push(report.replace(/^## /m, "### "));
  return `${lines.join("\n")}\n`;
}
