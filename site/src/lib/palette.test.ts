import { test } from "node:test";
import assert from "node:assert/strict";
import { aliasIndex, countText, groupResults, metaKind, normalize, parseQuery, resultKind, type AliasEntry, type Hit, type Shortcut, type Target } from "./palette.js";

const ANA: Target = { name: "ANA", path: "/airlines/nh/", kind: "Airline" };
const RESERVE: Target = { name: "Chase Sapphire Reserve", path: "/cards/chase/sapphire-reserve/", kind: "Card" };
const UR: Target = { name: "Chase Ultimate Rewards", path: "/programs/chase-ur/", kind: "Program" };
const CHASE: Target = { name: "Chase", path: "/issuers/chase/", kind: "Issuer" };
const AMEX_PLAT: Target = { name: "American Express Platinum Card", path: "/cards/amex/platinum/", kind: "Card" };
const OTHER_PLAT: Target = { name: "Other Bank Platinum", path: "/cards/other-bank/platinum/", kind: "Card" };

const AEROPLAN: Target = { name: "Aeroplan", path: "/programs/aeroplan/", kind: "Program" };
const AEROPLAN_CARD: Target = { name: "Chase Aeroplan® Card", path: "/cards/chase/aeroplan/", kind: "Card" };

const ENTRIES: AliasEntry[] = [
  { target: ANA, names: ["ANA", "NH"], ids: ["nh"] },
  { target: RESERVE, names: ["Chase Sapphire Reserve®", "Sapphire Reserve®"], ids: ["chase sapphire-reserve", "sapphire-reserve"] },
  { target: UR, names: ["Chase Ultimate Rewards"], ids: ["chase-ur"] },
  { target: CHASE, names: ["Chase"], ids: ["chase"] },
  { target: OTHER_PLAT, names: ["Platinum"], ids: [] },
  { target: AMEX_PLAT, names: ["Platinum", "Platinum Card"], ids: [] },
  { target: AEROPLAN_CARD, names: ["Chase Aeroplan® Card", "Aeroplan® Card"], ids: ["chase aeroplan", "aeroplan"] },
  { target: AEROPLAN, names: ["Aeroplan"], ids: ["aeroplan"] },
];
const INDEX = aliasIndex(ENTRIES);
const jumps = (query: string, shortcuts?: Shortcut[]) => parseQuery(query, INDEX, shortcuts).jumps.map((t) => t.path);

test("normalizing ignores case, marks, accents, punctuation and extra spaces, and reads & as and", () => {
  assert.equal(normalize("  Chase Sapphire Reserve® "), "chase sapphire reserve");
  assert.equal(normalize("Miles & More"), "miles and more");
  assert.equal(normalize("Aéromexico   Rewards"), "aeromexico rewards");
  assert.equal(normalize("chase-ur"), "chase ur");
  assert.equal(normalize("NH"), "nh");
  assert.equal(normalize("Venture X Rewards™ Card"), "venture x rewards card");
  assert.equal(normalize("Business℠"), "business");
});

test("an IATA code jumps to its airline, whatever the case", () => {
  assert.deepEqual(jumps("NH"), ["/airlines/nh/"]);
  assert.deepEqual(jumps("nh"), ["/airlines/nh/"]);
  assert.deepEqual(jumps(" Nh "), ["/airlines/nh/"]);
});

test("an exact name or recorded id jumps to its page", () => {
  assert.deepEqual(jumps("chase sapphire reserve"), ["/cards/chase/sapphire-reserve/"]);
  assert.deepEqual(jumps("Sapphire Reserve"), ["/cards/chase/sapphire-reserve/"]);
  assert.deepEqual(jumps("chase ur"), ["/programs/chase-ur/"]);
  assert.deepEqual(jumps("Chase"), ["/issuers/chase/"]);
});

test("a partial name is a search, not a jump", () => {
  assert.deepEqual(jumps("sapphire res"), []);
  assert.deepEqual(jumps("n"), []);
});

test("a name shared by several pages offers each of them, in a stable order", () => {
  assert.deepEqual(jumps("platinum"), ["/cards/amex/platinum/", "/cards/other-bank/platinum/"]);
});

test("a page named exactly so comes before one whose id merely matches", () => {
  assert.deepEqual(jumps("aeroplan"), ["/programs/aeroplan/", "/cards/chase/aeroplan/"]);
});

test("an empty query has no text and no jumps; without the alias index there are no jumps", () => {
  assert.deepEqual(parseQuery("   ", INDEX), { text: "", jumps: [] });
  assert.deepEqual(parseQuery("NH", null), { text: "NH", jumps: [] });
});

test("shortcuts come first and an entity they already name is not offered twice", () => {
  const tool: Target = { name: "Award price: JFK to HND", path: "/tools/award/?from=JFK&to=HND", kind: "Tool" };
  const shortcut: Shortcut = (text) => (text === "nh" ? [tool, ANA] : []);
  assert.deepEqual(jumps("NH", [shortcut]), [tool.path, "/airlines/nh/"]);
});

test("results group by kind in a fixed order, after the jumps, without repeating a jump", () => {
  const hits: Hit[] = [
    { path: "/changes/2026-11/", title: "November 2026", kind: "Page", excerpt: "" },
    { path: "/airlines/nh/", title: "ANA", kind: "Airline", excerpt: "" },
    { path: "/programs/ana-mileage-club/", title: "ANA Mileage Club", kind: "Program", excerpt: "" },
    { path: "/charts/ana-mileage-club/", title: "ANA Mileage Club award chart", kind: "Chart", excerpt: "" },
    { path: "/cards/x/y/", title: "Y", kind: "Card", excerpt: "" },
  ];
  const groups = groupResults([ANA], hits);
  assert.deepEqual(groups.map((g) => [g.label, g.items.map((i) => i.path)]), [
    ["Go to", ["/airlines/nh/"]],
    ["Cards", ["/cards/x/y/"]],
    ["Programs", ["/programs/ana-mileage-club/"]],
    ["Charts", ["/charts/ana-mileage-club/"]],
    ["Pages", ["/changes/2026-11/"]],
  ]);
});

test("with no jumps and no hits there are no groups", () => {
  assert.deepEqual(groupResults([], []), []);
});

test("a result kind comes from the entity kind; anything else is a page", () => {
  assert.equal(resultKind("card"), "Card");
  assert.equal(resultKind("carrier"), "Airline");
  assert.equal(resultKind("award-chart"), "Chart");
  assert.equal(resultKind("hotel-chart"), "Chart");
  assert.equal(resultKind("issuer"), "Issuer");
  assert.equal(resultKind("transfer"), "Page");
  assert.equal(resultKind(null), "Page");
});

test("a kind read back from the index is trusted only if it is one we write", () => {
  assert.equal(metaKind("Card"), "Card");
  assert.equal(metaKind("card"), "Page");
  assert.equal(metaKind(undefined), "Page");
});

test("the count reads as words, and says so when nothing matched", () => {
  assert.equal(countText(0, "zzz"), "No results for “zzz”");
  assert.equal(countText(1, "nh"), "1 result");
  assert.equal(countText(12, "chase"), "12 results");
});
