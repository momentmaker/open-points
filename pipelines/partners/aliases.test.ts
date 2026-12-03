import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryJsonStore } from "../leads/finder.js";
import { CachedNameProposer, normalizeName, resolveCardName, resolveName, ScriptedProposer, type Proposal } from "./aliases.js";

const TABLE = { "united mileageplus": "global/programs/united-mileageplus", "aeroplan": "global/programs/aeroplan" };

test("names are compared without case, marks or punctuation", () => {
  assert.equal(normalizeName("  United® MileagePlus™ "), "united mileageplus");
  assert.equal(normalizeName("Avios (British Airways Executive Club)"), "avios british airways executive club");
  assert.equal(normalizeName("Delta SkyMiles & More"), "delta skymiles and more");
});

test("a known name resolves through the table, in any spelling", () => {
  assert.equal(resolveName("UNITED MileagePlus®", TABLE), "global/programs/united-mileageplus");
  assert.equal(resolveName("Air Canada Aeroplan", TABLE), null);
});

test("the shipped alias table maps the existing programs", async () => {
  const { loadAliases } = await import("./aliases.js");
  const table = loadAliases(new URL("./aliases.json", import.meta.url).pathname);
  assert.equal(resolveName("Air Canada Aeroplan", table), "global/programs/aeroplan");
  assert.equal(resolveName("ANA Mileage Club", table), "global/programs/ana-mileage-club");
  assert.equal(resolveName("United MileagePlus", table), "global/programs/united-mileageplus");
});

test("the shipped alias table maps plain carrier names to their programs", async () => {
  const { loadAliases } = await import("./aliases.js");
  const table = loadAliases(new URL("./aliases.json", import.meta.url).pathname);
  assert.equal(resolveName("United Airlines", table), "global/programs/united-mileageplus");
  assert.equal(resolveName("United", table), "global/programs/united-mileageplus");
  assert.equal(resolveName("Air Canada", table), "global/programs/aeroplan");
  assert.equal(resolveName("All Nippon Airways", table), "global/programs/ana-mileage-club");
});

const CARDS = [
  { id: "us/cards/chase/sapphire-reserve", name: "Chase Sapphire Reserve®" },
  { id: "us/cards/chase/sapphire-preferred", name: "Chase Sapphire Preferred®" },
  { id: "us/cards/capital-one/venture-x", name: "Capital One Venture X Rewards Credit Card" },
  { id: "us/cards/capital-one/venture-x-business", name: "Capital One Venture X Business" },
];

test("a card name matches a card with the same name", () => {
  assert.equal(resolveCardName("chase sapphire reserve", CARDS), "us/cards/chase/sapphire-reserve");
});

test("a card name matches the one card whose name contains it, or that it contains", () => {
  assert.equal(resolveCardName("Sapphire Reserve", CARDS), "us/cards/chase/sapphire-reserve");
  assert.equal(resolveCardName("The Chase Sapphire Preferred® Card", CARDS), "us/cards/chase/sapphire-preferred");
});

test("a card name that matches no card or more than one is unresolved", () => {
  assert.equal(resolveCardName("Venture X", CARDS), null);
  assert.equal(resolveCardName("Sapphire", CARDS), null);
  assert.equal(resolveCardName("Freedom Flex", CARDS), null);
});

test("a short name matches the one card whose name has all its words in order", () => {
  const cards = [
    { id: "us/cards/chase/ink-business-preferred", name: "Ink Business Preferred" },
    { id: "us/cards/chase/ink-business-cash", name: "Ink Business Cash" },
    ...CARDS,
  ];
  assert.equal(resolveCardName("Ink Preferred", cards), "us/cards/chase/ink-business-preferred");
  assert.equal(resolveCardName("Ink Plus", cards), null);
  assert.equal(resolveCardName("Sapphire Reserve for Business", cards), null);
});

test("an exact name wins over a longer name that contains it", () => {
  const cards = [{ id: "us/cards/x/gold", name: "Gold Card" }, { id: "us/cards/x/business-gold", name: "Business Gold Card" }];
  assert.equal(resolveCardName("Gold Card", cards), "us/cards/x/gold");
});

const proposal = (slug: string, name = "Virgin Red", kind: Proposal["kind"] = "airline"): Proposal => ({
  name,
  kind,
  slug,
  programName: slug,
  iata: null,
  carrierName: null,
});

test("a repeated proposal returns the first answer without asking again", async () => {
  const inner = new ScriptedProposer([proposal("virgin-red"), proposal("virgin-points")]);
  const cached = new CachedNameProposer(inner, new MemoryJsonStore());
  const first = await cached.propose("Virgin Red", "airline");
  const second = await cached.propose("Virgin Red", "airline");
  assert.equal(second.slug, first.slug);
  assert.equal(inner.calls.length, 1);
});

test("proposals for different kinds or names are cached separately", async () => {
  const inner = new ScriptedProposer([proposal("a"), proposal("b"), proposal("c")]);
  const cached = new CachedNameProposer(inner, new MemoryJsonStore());
  assert.equal((await cached.propose("Hyatt", "airline")).slug, "a");
  assert.equal((await cached.propose("Hyatt", "hotel")).slug, "b");
  assert.equal((await cached.propose("Hilton", "hotel")).slug, "c");
  assert.equal(inner.calls.length, 3);
});

test("a name differing only in case or punctuation hits the same entry, keeping the asked name", async () => {
  const inner = new ScriptedProposer([proposal("virgin-red"), proposal("other")]);
  const cached = new CachedNameProposer(inner, new MemoryJsonStore());
  await cached.propose("Virgin Red", "airline");
  const again = await cached.propose("VIRGIN  red®", "airline");
  assert.equal(again.slug, "virgin-red");
  assert.equal(again.name, "VIRGIN  red®");
  assert.equal(inner.calls.length, 1);
});
