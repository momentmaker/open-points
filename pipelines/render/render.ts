import { BudgetExceededError } from "../extract/budget.js";
import type { DiskCache } from "../fetch/cache.js";
import type { HostClock } from "../fetch/http.js";
import { htmlToText, looksBlank } from "../text/text.js";
import { archiveUrl, type Snapshot } from "../wayback/wayback.js";

export interface Renderer {
  render(snapshot: Snapshot): Promise<string>;
}

export class ArchiveBlockedError extends BudgetExceededError {}

const REFUSED = /ERR_CONNECTION_REFUSED|ECONNREFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|archive returned HTTP (429|5\d\d)/;
const MAX_BLANK_TRIES = 2;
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
    const key = renderCacheKey(snapshot);
    return this.opts.cache.get(key) !== null || (this.blankRecord(key)?.tries ?? 0) >= MAX_BLANK_TRIES;
  }

  private blankRecord(key: string): { tries: number; html: string } | null {
    const entry = this.opts.cache.get(`${key}:blank`);
    return entry ? (JSON.parse(entry.body) as { tries: number; html: string }) : null;
  }

  async render(snapshot: Snapshot): Promise<string> {
    const key = renderCacheKey(snapshot);
    const cached = this.opts.cache.get(key);
    if (cached) return cached.body;
    const blank = this.blankRecord(key);
    if (blank && blank.tries >= MAX_BLANK_TRIES) return blank.html;
    for (let attempt = 0; ; attempt += 1) {
      await this.waitForTurn();
      try {
        const html = await this.opts.inner.render(snapshot);
        this.renders += 1;
        const fetchedAt = new Date(this.now()).toISOString();
        if (!looksBlank(htmlToText(html))) {
          this.opts.cache.set({ url: key, status: 200, fetchedAt, body: html });
        } else {
          const tries = (blank?.tries ?? 0) + 1;
          this.opts.cache.set({ url: `${key}:blank`, status: 200, fetchedAt, body: JSON.stringify({ tries, html }) });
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
