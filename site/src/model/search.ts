import { stateOf, type Dataset } from "../../../src/dataset.js";
import { airportIndex } from "../../../src/geo.js";
import { aliasIndex, normalize, resultKind, type AliasEntry, type AliasIndex } from "../lib/palette.js";
import { liveTools } from "../lib/tools.js";
import { entityOf, type EntityBasics } from "./entity.js";
import { entityName } from "./names.js";
import { entityPages } from "./pages.js";

type State = Record<string, any>;

const TRAILING_MARKS = /[\s®™℠]+$/;
const GENERIC_SUFFIX = /\s+(?:Rewards Credit Card|Credit Card|Card)$/;
const GENERIC_WORDS = new Set(["rewards", "business", "card", "credit"]);

function withoutIssuer(name: unknown, issuerName: string): string | null {
  if (typeof name !== "string" || !name.startsWith(`${issuerName} `)) return null;
  return name.slice(issuerName.length + 1);
}

function shortName(name: string): string | null {
  const bare = name.replace(TRAILING_MARKS, "");
  const short = bare.replace(GENERIC_SUFFIX, "").replace(TRAILING_MARKS, "");
  return short === bare ? null : short;
}

function distinctive(key: string): boolean {
  const words = key.split(" ");
  return words.length > 1 && !words.every((word) => GENERIC_WORDS.has(word));
}

function recorded(dataset: Dataset, today: string, page: EntityBasics, state: State): Omit<AliasEntry, "target"> {
  const id = page.id.split("/").slice(2).join(" ");
  const strings = (list: unknown[]) => list.filter((a): a is string => typeof a === "string");
  switch (page.kind) {
    case "card":
      return { names: strings([page.name, state.name?.en, withoutIssuer(state.name?.en, entityName(dataset, state.issuer, today, page.id))]), ids: [id] };
    case "carrier":
      return { names: [page.name], ids: [], codes: strings([state.iata]) };
    case "program":
    case "alliance":
    case "issuer":
      return { names: [page.name], ids: [id] };
    default:
      return { names: [page.name], ids: [] };
  }
}

function withShortNames(entries: AliasEntry[]): AliasEntry[] {
  const owners = new Map<string, Set<number>>();
  const own = (key: string, i: number) => owners.set(key, (owners.get(key) ?? new Set()).add(i));
  entries.forEach((entry, i) => [...entry.names, ...entry.ids].forEach((alias) => own(normalize(alias), i)));
  const candidates = entries.map((entry) => {
    if (entry.target.kind !== "Card") return [];
    const names = entry.names.map(shortName).filter((s): s is string => s !== null);
    return names.filter((name, i) => names.findIndex((other) => normalize(other) === normalize(name)) === i);
  });
  candidates.forEach((names, i) => names.forEach((name) => own(normalize(name), i)));
  const startsAnotherName = (key: string, i: number) =>
    entries.some((entry, j) => j !== i && entry.target.kind !== "Card" && [...entry.names, ...entry.ids].some((alias) => normalize(alias).startsWith(`${key} `)));
  return entries.map((entry, i) => {
    const keep = candidates[i]!.filter((name) => distinctive(normalize(name)) && owners.get(normalize(name))!.size === 1 && !startsAnotherName(normalize(name), i));
    return keep.length === 0 ? entry : { ...entry, names: [...entry.names, ...keep] };
  });
}

/** A page can be jumped to by its name and by names, codes and ids recorded for it. A card also jumps by its recorded name without a trailing "Rewards Credit Card", "Credit Card" or "Card", when that short name has two or more words, isn't only generic words, belongs to no other page and isn't the start of a non-card page's name ("IHG One" starts the IHG One Rewards program); nothing else is invented. A card's id only counts with its issuer ("amex platinum", not "platinum"), and chart ids are left out because they repeat their program's. */
export function searchEntries(dataset: Dataset, today: string, pages: EntityBasics[]): AliasEntry[] {
  return withShortNames(pages.map((page) => {
    const entity = entityOf(dataset, page.id, page.id);
    const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity) ?? {}) as State;
    return { target: { name: page.name, path: page.path, kind: resultKind(page.kind) }, ...recorded(dataset, today, page, state) };
  }));
}

export function siteAliasIndex(dataset: Dataset, today: string): AliasIndex {
  const tools: AliasEntry[] = liveTools().map((tool) => ({ target: { name: tool.name, path: tool.path, kind: "Tool" }, names: [tool.name, ...tool.shortForms], ids: [] }));
  const index = aliasIndex([...tools, ...searchEntries(dataset, today, entityPages(dataset, today))]);
  return { ...index, airports: [...airportIndex(dataset).keys()].sort().join(" ") };
}
