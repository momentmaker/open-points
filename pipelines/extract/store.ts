import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtractedCard } from "./schema.js";

export interface ExtractionStore {
  get(key: string): ExtractedCard | null;
  set(key: string, value: ExtractedCard): void;
}

export function extractionKey(parts: {
  model: string;
  prompt: string;
  cardName: string;
  categories: string[];
  pageText: string;
}): string {
  const material = JSON.stringify([parts.model, parts.prompt, parts.cardName, parts.categories, parts.pageText]);
  return createHash("sha256").update(material).digest("hex");
}

export class MemoryExtractionStore implements ExtractionStore {
  private readonly entries = new Map<string, ExtractedCard>();

  get(key: string): ExtractedCard | null {
    return this.entries.get(key) ?? null;
  }

  set(key: string, value: ExtractedCard): void {
    this.entries.set(key, structuredClone(value));
  }
}

export class DiskExtractionStore implements ExtractionStore {
  constructor(private readonly dir: string) {}

  private pathFor(key: string): string {
    return join(this.dir, `${key}.json`);
  }

  get(key: string): ExtractedCard | null {
    const path = this.pathFor(key);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as ExtractedCard) : null;
  }

  set(key: string, value: ExtractedCard): void {
    mkdirSync(this.dir, { recursive: true });
    const path = this.pathFor(key);
    writeFileSync(`${path}.tmp`, JSON.stringify(value));
    renameSync(`${path}.tmp`, path);
  }
}
