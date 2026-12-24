import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatJson } from "../../src/canonical.js";
import type { Run } from "../backfill/pr.js";
import type { SkipKind } from "./feeds.js";

export interface PageStatus {
  hash: string | null;
  checked: string | null;
  changed: string | null;
  saved: string | null;
  failing: boolean;
  okStreak: number;
  failure?: string;
  pageStart?: { length: number; text: string };
  pendingRemovals?: string[];
  rendered?: boolean;
}

export interface SkippedPost {
  seen: string;
  title: string;
  link: string;
  published: string | null;
  skip: SkipKind;
  by: "title" | "classifier";
}

export interface StatusData {
  lastVerified: Record<string, string>;
  pages: Record<string, PageStatus>;
  feedsSeen: Record<string, string>;
  feedsSkipped: Record<string, SkippedPost>;
  spend: Record<string, number>;
}

export interface WatchConfig {
  monthly_cap_usd: number;
  pages_run_usd: number;
  feeds_run_usd: number;
  stale_days: number;
  feeds_seen_days: number;
}

export interface StatusStore {
  load(): Promise<StatusData>;
  save(data: StatusData, message: string): Promise<void>;
}

const FILES = { lastVerified: "last-verified.json", pages: "pages.json", feedsSeen: "feeds-seen.json", feedsSkipped: "feeds-skipped.json", spend: "spend.json" } as const;
const DAY_MS = 86_400_000;

export function emptyStatus(): StatusData {
  return { lastVerified: {}, pages: {}, feedsSeen: {}, feedsSkipped: {}, spend: {} };
}

export function pageStatus(status: StatusData, url: string): PageStatus {
  status.pages[url] ??= { hash: null, checked: null, changed: null, saved: null, failing: false, okStreak: 0 };
  return status.pages[url];
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

export function recordSpend(status: StatusData, today: string, usd: number): void {
  const month = today.slice(0, 7);
  status.spend[month] = Math.round(((status.spend[month] ?? 0) + usd) * 10_000) / 10_000;
}

export function monthlyRoom(status: StatusData, capUsd: number, today: string): number {
  return Math.max(0, capUsd - (status.spend[today.slice(0, 7)] ?? 0));
}

export function pruneSeen(status: StatusData, today: string, days: number): void {
  for (const [guid, seen] of Object.entries(status.feedsSeen)) {
    if (daysBetween(seen, today) > days) delete status.feedsSeen[guid];
  }
  for (const [guid, post] of Object.entries(status.feedsSkipped)) {
    if (daysBetween(post.seen, today) > days) delete status.feedsSkipped[guid];
  }
}

export const STATUS_FILES: string[] = Object.values(FILES);

export function statusFrom(read: (file: string) => string | null): StatusData {
  const data = emptyStatus();
  for (const [field, file] of Object.entries(FILES) as [keyof StatusData, string][]) {
    const text = read(file);
    if (text !== null) Object.assign(data[field], JSON.parse(text));
  }
  return data;
}

function readDir(dir: string): StatusData {
  return statusFrom((file) => {
    const path = join(dir, file);
    return existsSync(path) ? readFileSync(path, "utf-8") : null;
  });
}

function writeDir(dir: string, data: StatusData): void {
  mkdirSync(dir, { recursive: true });
  for (const [field, file] of Object.entries(FILES) as [keyof StatusData, string][]) {
    writeFileSync(join(dir, file), formatJson(data[field]));
  }
}

export class MemoryStatusStore implements StatusStore {
  constructor(private data: StatusData = emptyStatus()) {}
  async load(): Promise<StatusData> {
    return structuredClone(this.data);
  }
  async save(data: StatusData, _message?: string): Promise<void> {
    this.data = structuredClone(data);
  }
}

export class DiskStatusStore implements StatusStore {
  constructor(private readonly dir: string) {}
  async load(): Promise<StatusData> {
    return readDir(this.dir);
  }
  async save(data: StatusData, _message?: string): Promise<void> {
    writeDir(this.dir, data);
  }
}

export class GitStatusStore implements StatusStore {
  constructor(
    private readonly run: Run,
    private readonly dir: string,
    private readonly branch = "status",
  ) {}

  private async branchExists(): Promise<boolean> {
    try {
      await this.run("git", ["fetch", "origin", this.branch]);
      return true;
    } catch (error) {
      if (/couldn't find remote ref/i.test(error instanceof Error ? error.message : String(error))) return false;
      throw error;
    }
  }

  async load(): Promise<StatusData> {
    if (await this.branchExists()) {
      await this.run("git", ["worktree", "add", "-B", this.branch, this.dir, `origin/${this.branch}`]);
    } else {
      await this.run("git", ["worktree", "add", "--orphan", "-b", this.branch, this.dir]);
    }
    return readDir(this.dir);
  }

  async save(data: StatusData, message: string): Promise<void> {
    writeDir(this.dir, data);
    await this.run("git", ["-C", this.dir, "add", ...STATUS_FILES]);
    if ((await this.run("git", ["-C", this.dir, "status", "--porcelain"])).trim() === "") return;
    await this.run("git", ["-C", this.dir, "commit", "-m", message]);
    await this.run("git", ["-C", this.dir, "push", "origin", this.branch]);
  }
}
