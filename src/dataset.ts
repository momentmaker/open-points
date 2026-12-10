import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { KIND_BY_FOLDER, kindOfId } from "./kinds.js";
import type { Dataset, Entity } from "./state.js";

export { stateOf, type Dataset, type Entity } from "./state.js";

export interface Issue {
  file: string;
  message: string;
}

export function loadDataset(dataDir: string): { dataset: Dataset; issues: Issue[] } {
  const entities = new Map<string, Entity>();
  const issues: Issue[] = [];
  const files = readdirSync(dataDir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.split(sep).join("/"))
    .sort();

  for (const rel of files) {
    const id = rel.slice(0, -".json".length);
    const file = `data/${rel}`;
    const kind = kindOfId(id);
    if (!kind) {
      issues.push({
        file,
        message: `cannot tell what kind of entity this is from its path; files go in <country>/<folder>/..., where folder is one of: ${Object.keys(KIND_BY_FOLDER).join(", ")}`,
      });
      continue;
    }
    const text = readFileSync(join(dataDir, rel), "utf-8");
    try {
      entities.set(id, { id, kind, file, text, json: JSON.parse(text) });
    } catch (e) {
      issues.push({ file, message: `invalid JSON: ${(e as Error).message}` });
    }
  }
  return { dataset: { entities }, issues };
}
