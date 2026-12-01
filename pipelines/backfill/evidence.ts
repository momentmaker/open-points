import type { Timeline } from "../../src/replay.js";
import { archiveUrl } from "../wayback/wayback.js";
import { windowStart, type DatedChange } from "./assemble.js";

function show(value: unknown): string {
  if (value === undefined) return "—";
  const text = JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

const WIDE_WINDOW_DAYS = 365;

function windowText(c: DatedChange): string {
  if (typeof c.window === "string") return c.window;
  const days = Math.round((Date.parse(c.window.not_after) - Date.parse(c.window.not_before)) / 86_400_000);
  const flag = days > WIDE_WINDOW_DAYS ? ` (wide: ${days} days)` : "";
  return `${c.window.not_before} → ${c.window.not_after}${flag}`;
}

export function evidenceMarkdown(timeline: Timeline, changes: DatedChange[], stats: { snapshots: number; spentUsd: number }): string {
  const lines = [
    `Backfill of \`${timeline.id}\` from ${stats.snapshots} readable Wayback snapshots (extraction cost $${stats.spentUsd.toFixed(2)}).`,
    "",
    `The initial state is as of ${windowStart(timeline.initial.effective)} and cites ${timeline.initial.sources.length} source(s).`,
    "",
  ];
  if (changes.length === 0) {
    lines.push("No changes found.");
    return `${lines.join("\n")}\n`;
  }
  lines.push("| Path | Change | Window | Before | After | Quote |", "|---|---|---|---|---|---|");
  for (const c of changes) {
    lines.push(
      [
        `| \`${c.path}\``,
        cell(`${show(c.from)} → ${show(c.to)}`),
        windowText(c),
        `[${c.lastOld.timestamp}](${archiveUrl(c.lastOld)})`,
        `[${c.firstNew.timestamp}](${archiveUrl(c.firstNew)})`,
        `${cell(c.quote ?? "")} |`,
      ].join(" | "),
    );
  }
  lines.push(
    "",
    "Every event is for new applicants and comes from the card's own page. Check each row against its two snapshots before merging.",
  );
  return `${lines.join("\n")}\n`;
}
