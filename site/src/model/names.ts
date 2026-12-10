import type { Dataset } from "../../../src/dataset.js";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function displayName(issuerName: string, name: string): string {
  return new RegExp(`(^|\\s)${escape(issuerName)}(\\s|$|[®™℠])`).test(name) ? name : `${issuerName} ${name}`;
}

export function categoryNames(dataset: Dataset): Record<string, string> {
  const json = dataset.entities.get("global/taxonomy/categories")?.json as { categories?: Record<string, { name?: { en?: string } }> } | undefined;
  const out: Record<string, string> = {};
  for (const [slug, category] of Object.entries(json?.categories ?? {})) {
    if (typeof category.name?.en === "string") out[slug] = category.name.en;
  }
  return out;
}
