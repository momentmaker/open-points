import type { BreakingReport } from "../../src/breaking.js";
import type { Dataset } from "../../src/dataset.js";
import { toWindow } from "../../src/dates.js";
import { TIMELINE_KINDS } from "../../src/kinds.js";
import type { Timeline } from "../../src/replay.js";
import { date, plural } from "../../site/src/lib/format.js";
import { datedEvents, type EventKind } from "../../site/src/model/events.js";
import { allPastItems, cardsById, cardViews, pastListable } from "../../site/src/model/listable.js";

export interface NotesInput {
  version: string;
  date: string;
  previousDate: string | null;
  report: BreakingReport;
  changedEntityIds: string[];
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

function firstRecordedEnd(dataset: Dataset, id: string): string | null {
  const entity = dataset.entities.get(id);
  if (!entity || !TIMELINE_KINDS.has(entity.kind)) return null;
  return toWindow((entity.json as Timeline).initial.effective).end;
}

function kindCounts(kinds: EventKind[]): string {
  const counts = new Map<EventKind, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].map(([kind, n]) => `${n} ${kind}`).join(", ");
}

export function releaseNotes(dataset: Dataset, input: NotesInput): string {
  const { version, previousDate, report, changedEntityIds } = input;
  const since = previousDate ?? daysBefore(input.date, FIRST_RELEASE_DAYS);
  const inWindow = (end: string) => end > since && end <= input.date;

  const added = changedEntityIds.filter((id) => {
    const end = firstRecordedEnd(dataset, id);
    return end !== null && end > (previousDate ?? "");
  });
  const cards = cardsById(cardViews(dataset, input.date));
  const events = datedEvents(dataset).filter((e) => inWindow(e.end) && pastListable(e, cards, input.date));
  const items = allPastItems(dataset, input.date).filter((i) => inWindow(i.date));

  const lines = [`## ${version.startsWith("v") ? version : `v${version}`} — ${date(input.date)}`, "", summary(report), ""];
  if (previousDate === null) {
    lines.push(`This is the first release. What changed covers the ${FIRST_RELEASE_DAYS} days before it; earlier history is in each entity's timeline.`, "");
  }
  lines.push(
    `- Entities added: ${added.length}`,
    `- Entities changed: ${changedEntityIds.length - added.length}`,
    `- Events added: ${events.length}${events.length > 0 ? ` (${kindCounts(events.map((e) => e.kind))})` : ""}`,
    "",
  );
  if (items.length > 0) {
    lines.push("### What changed", "", ...items.map((i) => `- ${i.text} ([link](${SITE}${i.path}))`), "");
  } else if (changedEntityIds.length > 0) {
    lines.push(`Corrections to ${plural(changedEntityIds.length, "entity", "entities")}.`, "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
