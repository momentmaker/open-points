import type { BreakingReport } from "../../src/breaking.js";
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
  changedEntityIds: string[];
  previousIds: ReadonlySet<string> | null;
}

const SITE = "https://op.iexj.com";
const FIRST_RELEASE_DAYS = 30;
const DAY_MS = 86_400_000;

function daysBefore(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

function summary(report: BreakingReport): string {
  const format = report.changes.filter((c) => c.minimum !== "patch" && c.minimum !== "none");
  if (format.length === 0) return "Data only";
  return ["Format changes:", ...format.map((c) => `- \`${c.pointer}\`: ${c.what}`)].join("\n");
}

function kindCounts(kinds: EventKind[]): string {
  const counts = new Map<EventKind, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].map(([kind, n]) => `${n} ${kind}`).join(", ");
}

function entityLines(input: NotesInput): { lines: string[]; added: number; corrected: number } {
  const { previousIds, changedEntityIds } = input;
  if (previousIds === null) return { lines: [`- Entities: ${changedEntityIds.length}`], added: 0, corrected: 0 };
  const added = changedEntityIds.filter((id) => !previousIds.has(id)).length;
  const corrected = changedEntityIds.length - added;
  return { lines: [`- Entities added: ${added}`, `- Entities changed: ${corrected}`], added, corrected };
}

export function releaseNotes(dataset: Dataset, input: NotesInput): string {
  const { version, previousDate } = input;
  const since = previousDate ?? daysBefore(input.date, FIRST_RELEASE_DAYS);
  const items = allPastItems(dataset, input.date).filter((i) => i.date > since && i.date <= input.date);
  const entities = entityLines(input);

  const lines = [`## ${version.startsWith("v") ? version : `v${version}`} — ${date(input.date)}`, "", summary(input.report), ""];
  if (previousDate === null) {
    lines.push(`This is the first release. What changed covers the ${FIRST_RELEASE_DAYS} days before it; earlier history is in each entity's timeline.`, "");
  }
  lines.push(...entities.lines, `- Changes: ${items.length}${items.length > 0 ? ` (${kindCounts(items.map((i) => i.kind))})` : ""}`, "");
  if (items.length > 0) {
    lines.push("### What changed", "", ...items.map((i) => `- Took effect ${whenText(i)}${i.exact ? "" : " (date uncertain)"}: ${i.text} ([link](${SITE}${i.path}))`), "");
  } else {
    if (entities.added > 0) lines.push(`${plural(entities.added, "entity", "entities")} added.`, "");
    if (entities.corrected > 0) lines.push(`Corrections to ${plural(entities.corrected, "entity", "entities")}.`, "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
