import type { HostClock } from "../fetch/http.js";
import type { LivePages } from "../watch/live.js";

// History comes from Wayback only for pages the live site serves normally, so
// anything but a 200 page with real content stops the card: a 404 or a blank
// shell can be how a site answers bots.
export async function liveBlock(pages: LivePages, id: string, urls: string[], render: boolean): Promise<string | null> {
  for (const url of urls) {
    const read = await pages.read({ kind: "card", id, file: `data/${id}.json`, name: id, url, render, program: null });
    if (!read.ok) {
      return `${id}: live page unavailable (${read.reason}); add current state by hand. ${url} could not be read, so no history is built from its archived copies.`;
    }
  }
  return null;
}

export interface PacedLiveRendererOptions {
  inner: { renderUrl(url: string): Promise<string> };
  hostClock: HostClock;
  minIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class PacedLiveRenderer {
  private readonly minIntervalMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly opts: PacedLiveRendererOptions) {
    this.minIntervalMs = opts.minIntervalMs ?? 5000;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? (() => Date.now());
  }

  async renderUrl(url: string): Promise<string> {
    const host = new URL(url).host;
    const last = this.opts.hostClock.last(host);
    if (last !== undefined) {
      const wait = last + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.opts.hostClock.mark(host, this.now());
    return this.opts.inner.renderUrl(url);
  }
}
