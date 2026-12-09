import type { LivePages } from "../watch/live.js";

export const LIVE_BLOCKED = "live page blocked; add current state by hand";

const RETIRED = /^status (404|410)$/;

function blocks(reason: string): boolean {
  return !RETIRED.test(reason) && reason !== "blank page";
}

// History comes from Wayback only for pages the live site serves normally.
// A retired page (404/410) or a blank raw page is not a block; robots.txt,
// error statuses, bot challenges and failed connections are.
export async function liveBlock(pages: LivePages, id: string, urls: string[], render: boolean): Promise<string | null> {
  for (const url of urls) {
    const read = await pages.read({ kind: "card", id, file: `data/${id}.json`, name: id, url, render, program: null });
    if (!read.ok && blocks(read.reason)) {
      return `${id}: ${LIVE_BLOCKED}. ${url} could not be read (${read.reason}), so no history is built from its archived copies.`;
    }
  }
  return null;
}
