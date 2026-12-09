import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CachedResponse, DiskCache } from "./cache.js";

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<{ status: number; headers?: { get(name: string): string | null }; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }>;

export interface Fetcher {
  get(url: string): Promise<CachedResponse>;
}

export const USER_AGENT = "open-points-backfill/0 (+https://github.com/momentmaker/open-points)";
const DEFINITIVE_STATUSES = new Set([200, 404, 410]);
const MAX_RETRY_AFTER_MS = 15 * 60_000;

export class RateLimitedError extends Error {
  constructor(readonly url: string) {
    super(`archive is rate-limiting (HTTP 429); retry later (${url})`);
  }
}

export function retryAfterMs(header: string | null | undefined, now: number): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  if (Number.isNaN(ms)) return undefined;
  return Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS);
}

export interface HostClock {
  last(host: string): number | undefined;
  mark(host: string, at: number): void;
}

export class MemoryHostClock implements HostClock {
  private readonly times = new Map<string, number>();

  last(host: string): number | undefined {
    return this.times.get(host);
  }

  mark(host: string, at: number): void {
    this.times.set(host, at);
  }
}

export class DiskHostClock implements HostClock {
  constructor(private readonly dir: string) {}

  private pathFor(host: string): string {
    return join(this.dir, `${encodeURIComponent(host)}.json`);
  }

  last(host: string): number | undefined {
    const path = this.pathFor(host);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as { at: number }).at : undefined;
  }

  mark(host: string, at: number): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.pathFor(host), JSON.stringify({ at }));
  }
}

export interface PoliteFetcherOptions {
  cache: DiskCache;
  fetch?: FetchLike;
  minIntervalMs?: number;
  hostIntervalMs?: Record<string, number>;
  maxRetries?: number;
  connectionBackoffMs?: number;
  hostClock?: HostClock;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class PoliteFetcher implements Fetcher {
  private readonly hostClock: HostClock;
  private queue: Promise<void> = Promise.resolve();
  private readonly fetchFn: FetchLike;
  private readonly minIntervalMs: number;
  private readonly hostIntervalMs: Record<string, number>;
  private readonly maxRetries: number;
  private readonly connectionBackoffMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly opts: PoliteFetcherOptions) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.minIntervalMs = opts.minIntervalMs ?? 5000;
    this.hostIntervalMs = opts.hostIntervalMs ?? {};
    this.maxRetries = opts.maxRetries ?? 3;
    this.connectionBackoffMs = opts.connectionBackoffMs ?? 60_000;
    this.hostClock = opts.hostClock ?? new MemoryHostClock();
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? (() => Date.now());
  }

  async get(url: string): Promise<CachedResponse> {
    const cached = this.opts.cache.get(url);
    if (cached) return cached;
    const response = await this.request(url);
    const entry: CachedResponse = {
      url,
      status: response.status,
      fetchedAt: new Date(this.now()).toISOString(),
      body: await response.text(),
    };
    if (DEFINITIVE_STATUSES.has(response.status)) this.opts.cache.set(entry);
    return entry;
  }

  async getBytes(url: string): Promise<{ status: number; bytes: Uint8Array }> {
    const response = await this.request(url);
    return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
  }

  private async request(url: string): Promise<Awaited<ReturnType<FetchLike>>> {
    const host = new URL(url).host;
    for (let attempt = 0; ; attempt += 1) {
      await this.waitForTurn(host);
      let response: Awaited<ReturnType<FetchLike>>;
      try {
        response = await this.fetchFn(url, { headers: { "user-agent": USER_AGENT } });
      } catch (error) {
        if (attempt >= this.maxRetries) throw error;
        await this.sleep(this.connectionBackoffMs * 2 ** attempt);
        continue;
      }
      const retryable = response.status === 429 || response.status >= 500;
      const requested = response.status === 429 || response.status === 503 ? retryAfterMs(response.headers?.get("retry-after"), this.now()) : undefined;
      if (requested !== undefined) this.hostClock.mark(host, this.now() + requested - this.intervalFor(host));
      if (retryable && attempt < this.maxRetries) {
        if (requested === undefined) await this.backOff(host, attempt);
        continue;
      }
      return response;
    }
  }

  private intervalFor(host: string): number {
    return this.hostIntervalMs[host] ?? this.minIntervalMs;
  }

  private backOff(host: string, attempt: number): Promise<void> {
    return this.sleep(this.intervalFor(host) * 2 ** (attempt + 1));
  }

  private waitForTurn(host: string): Promise<void> {
    const turn = this.queue.then(async () => {
      const last = this.hostClock.last(host);
      if (last !== undefined) {
        const wait = last + this.intervalFor(host) - this.now();
        if (wait > 0) await this.sleep(wait);
      }
      this.hostClock.mark(host, this.now());
    });
    this.queue = turn.catch(() => undefined);
    return turn;
  }
}
