import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface CachedResponse {
  url: string;
  status: number;
  fetchedAt: string;
  body: string;
}

export class DiskCache {
  constructor(private readonly dir: string) {}

  private pathFor(url: string): string {
    return join(this.dir, `${createHash("sha256").update(url).digest("hex")}.json`);
  }

  get(url: string): CachedResponse | null {
    const path = this.pathFor(url);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as CachedResponse) : null;
  }

  set(entry: CachedResponse): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.pathFor(entry.url), JSON.stringify(entry));
  }
}
