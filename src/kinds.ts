export type Kind = "card" | "program" | "issuer" | "transfer" | "carrier" | "alliance" | "rule" | "transfer-bonus" | "categories";

export const KIND_BY_FOLDER: Readonly<Record<string, Kind>> = {
  cards: "card",
  programs: "program",
  issuers: "issuer",
  transfers: "transfer",
  carriers: "carrier",
  alliances: "alliance",
  rules: "rule",
  "transfer-bonuses": "transfer-bonus",
  taxonomy: "categories",
};

export const TIMELINE_KINDS: ReadonlySet<Kind> = new Set<Kind>(["card", "program", "issuer", "transfer", "carrier", "alliance", "rule"]);

export function kindOfId(id: string): Kind | null {
  const segments = id.split("/");
  if (segments.length < 3) return null;
  const folder = segments[1];
  return Object.hasOwn(KIND_BY_FOLDER, folder) ? KIND_BY_FOLDER[folder] : null;
}
