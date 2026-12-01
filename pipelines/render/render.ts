import { BudgetExceededError } from "../extract/budget.js";
import type { DiskCache } from "../fetch/cache.js";
import type { HostClock } from "../fetch/http.js";
import { htmlToText, looksBlank } from "../text/text.js";
import { archiveUrl, type Snapshot } from "../wayback/wayback.js";

export interface Renderer {
  render(snapshot: Snapshot): Promise<string>;
}

export class ArchiveBlockedError extends BudgetExceededError {}

const REFUSED = /ERR_CONNECTION_REFUSED|ECONNREFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE/;
const CLOCK_KEY = "web.archive.org render";

export function renderCacheKey(s: Pick<Snapshot, "timestamp" | "original">): string {
  return `render:v2:${archiveUrl(s)}`;
}

export interface PacedRendererOptions {
  inner: Renderer;
  cache: DiskCache;
  hostClock: HostClock;
  minIntervalMs?: number;
  blockedWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class PacedRenderer implements Renderer {
  renders = 0;
  private readonly minIntervalMs: number;
  private readonly blockedWaitMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly opts: PacedRendererOptions) {
    this.minIntervalMs = opts.minIntervalMs ?? 60_000;
    this.blockedWaitMs = opts.blockedWaitMs ?? 300_000;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? (() => Date.now());
  }

  isCached(snapshot: Snapshot): boolean {
    return this.opts.cache.get(renderCacheKey(snapshot)) !== null;
  }

  async render(snapshot: Snapshot): Promise<string> {
    const key = renderCacheKey(snapshot);
    const cached = this.opts.cache.get(key);
    if (cached) return cached.body;
    for (let attempt = 0; ; attempt += 1) {
      await this.waitForTurn();
      try {
        const html = await this.opts.inner.render(snapshot);
        this.renders += 1;
        if (!looksBlank(htmlToText(html))) {
          this.opts.cache.set({ url: key, status: 200, fetchedAt: new Date(this.now()).toISOString(), body: html });
        }
        return html;
      } catch (error) {
        if (!REFUSED.test((error as Error).message)) throw error;
        if (attempt >= 1) {
          throw new ArchiveBlockedError(
            `The Wayback Machine refused connections twice while rendering ${archiveUrl(snapshot)}; rerun later to resume`,
          );
        }
        await this.sleep(this.blockedWaitMs);
      }
    }
  }

  private async waitForTurn(): Promise<void> {
    const last = this.opts.hostClock.last(CLOCK_KEY);
    if (last !== undefined) {
      const wait = last + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.opts.hostClock.mark(CLOCK_KEY, this.now());
  }
}
