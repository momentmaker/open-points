import type { Timeline } from "../../src/replay.js";
import { describeValue, fieldName } from "../leads/questions.js";

export interface ChangeEntry {
  id: string;
  title: string;
  link: string;
  date: string;
  verified: boolean;
}

const REPO_BLOB = "https://github.com/momentmaker/open-points/blob/main/data";
const FEED_ID = "https://github.com/momentmaker/open-points/feeds/changes";
const CARD_PATHS = /^\/(annual_fee|fx_fee_bps|offers\/public|earn\/[a-z0-9-]+)$/;
const AUDIENCE: Record<string, string> = { new: " (new applicants)", existing: " (existing cardholders)", all: "" };

function titleFor(name: string, change: Timeline["events"][number]["changes"][number], audience: string): string {
  if (!CARD_PATHS.test(change.path)) return `${name}: ${change.path} changed`;
  const from = "from" in change ? change.from : undefined;
  const to = "to" in change ? change.to : undefined;
  return `${name}: ${fieldName(change.path)} ${describeValue(change.path, from)} → ${describeValue(change.path, to)}${AUDIENCE[audience] ?? ""}`;
}

export function collectEntries(timelines: Timeline[], limit = 200): ChangeEntry[] {
  const entries = timelines.flatMap((timeline) => {
    const name = (timeline.initial.state as { name?: { en: string } }).name?.en ?? timeline.id;
    return timeline.events.map((event) => ({
      id: `${timeline.id}#${event.key}`,
      title: titleFor(name, event.changes[0], event.audience),
      link: `${REPO_BLOB}/${timeline.id}.json`,
      date: typeof event.effective === "string" ? (event.effective.length === 7 ? `${event.effective}-01` : event.effective) : event.effective.not_after,
      verified: event.sources.some((s) => s.type === "primary"),
    }));
  });
  return entries.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)).slice(0, limit);
}

const escapeXml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function toAtom(entries: ChangeEntry[]): string {
  const updated = entries[0]?.date ?? "1970-01-01";
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    "  <title>open-points changes</title>",
    `  <id>${FEED_ID}</id>`,
    `  <updated>${updated}T00:00:00Z</updated>`,
    '  <link rel="alternate" href="https://github.com/momentmaker/open-points"/>',
    ...entries.flatMap((e) => [
      "  <entry>",
      `    <id>${escapeXml(`${FEED_ID}/${e.id}`)}</id>`,
      `    <title>${escapeXml(e.verified ? e.title : `${e.title} [unverified]`)}</title>`,
      `    <link rel="alternate" href="${escapeXml(e.link)}"/>`,
      `    <updated>${e.date}T00:00:00Z</updated>`,
      "  </entry>",
    ]),
    "</feed>",
    "",
  ].join("\n");
}

export function toJsonFeed(entries: ChangeEntry[]): string {
  const feed = {
    version: "https://jsonfeed.org/version/1.1",
    title: "open-points changes",
    home_page_url: "https://github.com/momentmaker/open-points",
    items: entries.map((e) => ({ id: e.id, title: e.title, url: e.link, date_published: `${e.date}T00:00:00Z`, _open_points: { verified: e.verified } })),
  };
  return `${JSON.stringify(feed, null, 2)}\n`;
}
