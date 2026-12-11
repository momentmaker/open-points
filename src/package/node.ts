import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DatasetFile } from "../dataset-file.js";
import { createOpenPoints, type OpenPoints } from "./core.js";

export { loadDataset, readDatasetFile } from "../dataset.js";
export {
  createOpenPoints,
  type OpenPoints,
  type Found,
  type AnyFound,
  type ChangeItem,
  type ListableKind,
  type SearchResult,
  type StateByKind,
} from "./open-points.js";
export type { DatasetFile } from "../dataset-file.js";
export type * from "../types/schema.js";
export { stateOf, type Dataset, type Entity } from "../state.js";
export { replay, isVerified, type Audience, type Source, type Timeline, type TimelineEvent } from "../replay.js";
export { toWindow } from "../dates.js";
export { airportIndex } from "../geo.js";
export type { Change } from "../pointer.js";
export type { AwardQuote, AwardRequest, Cabin, Level, Points } from "../awards.js";
export { canBook, convert, type Route, type Hop } from "../routes.js";
export type { HistoryEntry, Eligibility } from "../rules.js";
export { resolveId } from "../redirect-ids.js";
export { datasetFromFile } from "../dataset-file.js";

export function packageRoot(from: string = dirname(fileURLToPath(import.meta.url))): string {
  let dir = from;
  while (true) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      const { name } = JSON.parse(readFileSync(manifest, "utf-8")) as { name?: string };
      if (name === "open-points") return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`no open-points package.json above ${from}`);
    dir = parent;
  }
}

export function bundledDataset(root: string = packageRoot()): DatasetFile {
  const file = join(root, "build", "dataset.json");
  if (!existsSync(file)) throw new Error("build/dataset.json is missing; run npm run build");
  return JSON.parse(readFileSync(file, "utf-8")) as DatasetFile;
}

function lazy<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

const view = lazy(() => createOpenPoints(bundledDataset()));

export function openPoints(): OpenPoints {
  return view();
}

export const card: OpenPoints["card"] = (id) => view().card(id);
export const program: OpenPoints["program"] = (id) => view().program(id);
export const entity: OpenPoints["entity"] = (id) => view().entity(id);
export const list: OpenPoints["list"] = (kind) => view().list(kind);
export const search: OpenPoints["search"] = (text, opts) => view().search(text, opts);
export const changes: OpenPoints["changes"] = (opts) => view().changes(opts);
export const awardPrice: OpenPoints["awardPrice"] = (request) => view().awardPrice(request);
export const eligibility: OpenPoints["eligibility"] = (card, history) => view().eligibility(card, history);
export const routes: OpenPoints["routes"] = (from, to, opts) => view().routes(from, to, opts);
export const asOf: OpenPoints["asOf"] = (date, opts) => view().asOf(date, opts);
