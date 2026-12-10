import { kindOfId, type Kind } from "../../../src/kinds.js";

export const SITE_URL = "https://op.iexj.com";
export const REPO_URL = "https://github.com/momentmaker/open-points";
const DATA_URL = `${REPO_URL}/blob/main/data/`;

export const INDEX_PAGES: readonly { href: string; text: string }[] = [
  { href: "/cards/", text: "Cards" },
  { href: "/programs/", text: "Programs" },
  { href: "/airlines/", text: "Airlines" },
  { href: "/alliances/", text: "Alliances" },
  { href: "/issuers/", text: "Issuers" },
  { href: "/charts/", text: "Charts" },
  { href: "/transfers/", text: "Transfers" },
  { href: "/changes/", text: "Changes" },
  { href: "/coming-up/", text: "Coming up" },
  { href: "/tools/", text: "Tools" },
  { href: "/data/", text: "Data" },
  { href: "/about/", text: "About" },
];

const PAGE_PREFIX: Readonly<Partial<Record<Kind, string>>> = {
  card: "/cards/",
  program: "/programs/",
  carrier: "/airlines/",
  alliance: "/alliances/",
  issuer: "/issuers/",
  "award-chart": "/charts/",
  "hotel-chart": "/charts/hotels/",
};

export const PAGE_KINDS: ReadonlySet<Kind> = new Set(Object.keys(PAGE_PREFIX) as Kind[]);

// The task that ships a kind's pages adds the kind here; until then its links go to the raw JSON.
export const PAGES_LIVE: ReadonlySet<Kind> = new Set<Kind>(["card", "program", "carrier", "alliance", "issuer", "award-chart", "hotel-chart"]);

function kindOf(id: string): Kind {
  const kind = kindOfId(id);
  if (!kind) throw new Error(`"${id}" is not an entity id`);
  return kind;
}

export function pagePath(id: string): string | null {
  const prefix = PAGE_PREFIX[kindOf(id)];
  return prefix === undefined ? null : `${prefix}${id.split("/").slice(2).join("/")}/`;
}

const BY_LONGEST_PREFIX = (Object.entries(PAGE_PREFIX) as [Kind, string][]).sort(([, a], [, b]) => b.length - a.length);

export function kindOfPagePath(path: string): Kind | null {
  const match = BY_LONGEST_PREFIX.find(([, prefix]) => path.startsWith(prefix));
  if (!match) return null;
  const [kind, prefix] = match;
  const segments = path.slice(prefix.length).split("/");
  const wanted = kind === "card" ? 2 : 1;
  return segments.length === wanted + 1 && segments.at(-1) === "" && segments.slice(0, wanted).every(Boolean) ? kind : null;
}

export function hasPage(id: string): boolean {
  return PAGES_LIVE.has(kindOf(id));
}

export function dataUrl(id: string): string {
  return `${DATA_URL}${id}.json`;
}

export function dataDirUrl(dir: string): string {
  return `${REPO_URL}/tree/main/data/${dir}`;
}

export function entityPath(id: string): string {
  return (hasPage(id) ? pagePath(id) : null) ?? dataUrl(id);
}
