import type { BreakingReport, RedirectChange } from "../../src/breaking.js";
import type { Dataset } from "../../src/dataset.js";
import { date, plural } from "../../site/src/lib/format.js";
import { whenText } from "../../site/src/lib/labels.js";
import type { EventKind } from "../../site/src/model/events.js";
import { allPastItems } from "../../site/src/model/listable.js";

export interface NotesInput {
  version: string;
  date: string;
  previousDate: string | null;
  report: BreakingReport;
  codeChanged: boolean;
  changedEntityIds: string[];
  previousIds: ReadonlySet<string> | null;
}

const SITE = "https://op.iexj.com";
const REPO = "https://github.com/momentmaker/open-points";
const FIRST_RELEASE_DAYS = 30;
const DAY_MS = 86_400_000;

function daysBefore(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

function codeLine(input: NotesInput, tag: string): string | null {
  const previous = input.report.previous;
  if (!input.codeChanged || previous === null) return null;
  return `Code changed: [${previous}...${tag}](${REPO}/compare/${previous}...${tag})`;
}

function summary(input: NotesInput, tag: string): string {
  const format = input.report.changes.filter((c) => c.minimum !== "patch" && c.minimum !== "none");
  const code = codeLine(input, tag);
  if (format.length === 0) return code === null ? "Data only" : `No format changes. ${code}`;
  const lines = ["Format changes:", ...format.map((c) => `- \`${c.pointer}\`: ${c.what}`)];
  return (code === null ? lines : [...lines, "", code]).join("\n");
}

function kindCounts(kinds: EventKind[]): string {
  const counts = new Map<EventKind, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].map(([kind, n]) => `${n} ${kind}`).join(", ");
}

function redirectChanges(report: BreakingReport): RedirectChange[] {
  return report.changes.flatMap((c) => (c.redirect === undefined ? [] : [c.redirect]));
}

const REDIRECT_NOTE: Record<RedirectChange["kind"], string> = { moved: "", added: " (new redirect)", retargeted: " (redirect target changed)", removed: "" };

function redirectLine({ from, to, kind }: RedirectChange): string {
  return to === null ? `- \`${from}\`: redirect removed` : `- \`${from}\` → \`${to}\`${REDIRECT_NOTE[kind]}`;
}

function entityLines(input: NotesInput, redirects: RedirectChange[]): { lines: string[]; added: number; corrected: number } {
  const { previousIds, changedEntityIds } = input;
  if (previousIds === null) return { lines: [`- Entities: ${changedEntityIds.length}`], added: 0, corrected: 0 };
  const moves = redirects.filter((r) => r.kind === "moved");
  const moveTargets = new Set(moves.map((r) => r.to));
  const added = changedEntityIds.filter((id) => !previousIds.has(id) && !moveTargets.has(id)).length;
  const corrected = changedEntityIds.filter((id) => previousIds.has(id)).length;
  const lines = [`- Entities added: ${added}`, `- Entities changed: ${corrected}`];
  if (moves.length > 0) lines.push(`- Entities moved: ${moves.length}`);
  return { lines, added, corrected };
}

export function releaseNotes(dataset: Dataset, input: NotesInput): string {
  const { version, previousDate } = input;
  const since = previousDate ?? daysBefore(input.date, FIRST_RELEASE_DAYS);
  const items = allPastItems(dataset, input.date).filter((i) => i.date > since && i.date <= input.date);
  const redirects = redirectChanges(input.report);
  const entities = entityLines(input, redirects);

  const tag = version.startsWith("v") ? version : `v${version}`;
  const lines = [`## ${tag} — ${date(input.date)}`, "", summary(input, tag), ""];
  if (previousDate === null) {
    lines.push(`This is the first release. What changed covers the ${FIRST_RELEASE_DAYS} days before it; earlier history is in each entity's timeline.`, "");
  }
  lines.push(...entities.lines, `- Changes: ${items.length}${items.length > 0 ? ` (${kindCounts(items.map((i) => i.kind))})` : ""}`, "");
  if (redirects.length > 0) lines.push("### Moved ids", "", ...redirects.map(redirectLine), "");
  if (items.length > 0) {
    lines.push("### What changed", "", ...items.map((i) => `- Took effect ${whenText(i)}${i.exact ? "" : " (date uncertain)"}: ${i.text} ([link](${SITE}${i.path}))`), "");
  } else {
    if (entities.added > 0) lines.push(`${plural(entities.added, "entity", "entities")} added.`, "");
    if (entities.corrected > 0) lines.push(`Corrections to ${plural(entities.corrected, "entity", "entities")}.`, "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
