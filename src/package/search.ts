import type { Dataset } from "../state.js";
import { aliasIndex, normalize, type AliasIndex } from "../../site/src/lib/palette.js";
import type { EntityBasics } from "../../site/src/model/entity.js";
import { entityPages } from "../../site/src/model/pages.js";
import { searchEntries } from "../../site/src/model/search.js";
import type { SearchResult } from "./open-points.js";

interface Prepared {
  today: string;
  index: AliasIndex;
  pageAt: Map<string, EntityBasics>;
}

const cache = new WeakMap<Dataset, Prepared>();

function prepared(dataset: Dataset, today: string): Prepared {
  const found = cache.get(dataset);
  if (found?.today === today) return found;
  const pages = entityPages(dataset, today);
  const made = { today, index: aliasIndex(searchEntries(dataset, today, pages)), pageAt: new Map(pages.map((page) => [page.path, page])) };
  cache.set(dataset, made);
  return made;
}

export function searchEntities(dataset: Dataset, today: string, text: string, limit: number): SearchResult[] {
  const raw = text.trim();
  const key = normalize(raw);
  if (!key) return [];
  const { index, pageAt } = prepared(dataset, today);
  const keys = Object.keys(index.aliases);
  const targetsWhere = (matches: (alias: string) => boolean) =>
    keys.filter(matches).flatMap((alias) => index.aliases[alias]!).sort((a, b) => a - b);
  const ranked = [
    ...(index.codes[raw] ?? []),
    ...(index.aliases[key] ?? []),
    ...targetsWhere((alias) => alias !== key && alias.startsWith(key)),
    ...targetsWhere((alias) => !alias.startsWith(key) && alias.includes(key)),
  ];
  return [...new Set(ranked)].slice(0, limit).map((i) => {
    const { id, kind, name } = pageAt.get(index.targets[i]!.path)!;
    return { id, kind, name };
  });
}
