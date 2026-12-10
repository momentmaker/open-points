const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
export const capitalized = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const ISO_CODES = Array.from({ length: 26 * 26 }, (_, i) => String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)));
const PLACE_WORDS = new Set([
  ...ISO_CODES.map((code) => regionNames.of(code) ?? code).filter((name, i) => name !== ISO_CODES[i]).flatMap((name) => name.toLowerCase().split(/[\s&,.()-]+/)),
  "africa", "america", "americas", "asia", "atlantic", "caribbean", "europe", "mediterranean", "oceania", "pacific",
].filter((word) => word.length > 2 && !["and", "the", "islands", "island", "republic", "north", "south", "east", "west", "central", "new"].includes(word)));

export const keyLabel = (key: string) => capitalized(key.split("-").map((word) => (PLACE_WORDS.has(word) ? capitalized(word) : word)).join(" "));
