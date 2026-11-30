import type { CachedResponse, DiskCache } from "./cache.js";

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<{ status: number; text(): Promise<string> }>;

export interface Fetcher {
  get(url: string): Promise<CachedResponse>;
}

export const USER_AGENT = "open-points-backfill/0 (+https://github.com/momentmaker/open-points)";
const DEFINITIVE_STATUSES = new Set([200, 404, 410]);

export interface PoliteFetcherOptions {
  cache: DiskCache;
  fetch?: FetchLike;
  minIntervalMs?: number;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class PoliteFetcher implements Fetcher {
  private readonly lastRequestAt = new Map<string, number>();
  private readonly fetchFn: FetchLike;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly opts: PoliteFetcherOptions) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.minIntervalMs = opts.minIntervalMs ?? 5000;
    this.maxRetries = opts.maxRetries ?? 3;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? (() => Date.now());
  }

  async get(url: string): Promise<CachedResponse> {
    const cached = this.opts.cache.get(url);
    if (cached) return cached;
    const host = new URL(url).host;
    for (let attempt = 0; ; attempt += 1) {
      await this.waitForTurn(host);
      let response: Awaited<ReturnType<FetchLike>>;
      try {
        response = await this.fetchFn(url, { headers: { "user-agent": USER_AGENT } });
      } catch (error) {
        if (attempt >= this.maxRetries) throw error;
        await this.backOff(attempt);
        continue;
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && attempt < this.maxRetries) {
        await this.backOff(attempt);
        continue;
      }
      const entry: CachedResponse = {
        url,
        status: response.status,
        fetchedAt: new Date(this.now()).toISOString(),
        body: await response.text(),
      };
      if (DEFINITIVE_STATUSES.has(response.status)) this.opts.cache.set(entry);
      return entry;
    }
  }

  private backOff(attempt: number): Promise<void> {
    return this.sleep(this.minIntervalMs * 2 ** (attempt + 1));
  }

  private async waitForTurn(host: string): Promise<void> {
    const last = this.lastRequestAt.get(host);
    if (last !== undefined) {
      const wait = last + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.lastRequestAt.set(host, this.now());
  }
}
