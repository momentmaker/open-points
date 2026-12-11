import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { localToday } from "./dates.js";
import type { DatasetFile } from "./dataset-file.js";
import { loadRedirects } from "./redirects.js";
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

export function readDatasetFile(root: string): DatasetFile {
  const { dataset, issues } = loadDataset(join(root, "data"));
  if (issues.length > 0) {
    throw new Error(`data has issues:\n${issues.map((i) => `${i.file}: ${i.message}`).join("\n")}`);
  }
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf-8")) as { version: string };
  const entities = Object.fromEntries([...dataset.entities].map(([id, entity]) => [id, entity.json]));
  return { version, today: localToday(), entities, redirects: loadRedirects(root) };
}
