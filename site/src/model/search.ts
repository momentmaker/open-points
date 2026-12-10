import { stateOf, type Dataset } from "../../../src/dataset.js";
import { resultKind, type AliasEntry } from "../lib/palette.js";
import { entityOf, type EntityBasics } from "./entity.js";
import { entityName } from "./names.js";

type State = Record<string, any>;

function withoutIssuer(name: unknown, issuerName: string): string | null {
  if (typeof name !== "string" || !name.startsWith(`${issuerName} `)) return null;
  return name.slice(issuerName.length + 1);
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

/** A page can be jumped to by its name and by names, codes and ids recorded for it; nothing here is invented. A card's id only counts with its issuer ("amex platinum", not "platinum"), and chart ids are left out because they repeat their program's. */
export function searchEntries(dataset: Dataset, today: string, pages: EntityBasics[]): AliasEntry[] {
  return pages.map((page) => {
    const entity = entityOf(dataset, page.id, page.id);
    const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity) ?? {}) as State;
    return { target: { name: page.name, path: page.path, kind: resultKind(page.kind) }, ...recorded(dataset, today, page, state) };
  });
}
