import { test } from "node:test";
import assert from "node:assert/strict";
import { aliasIndex, countResults, countText, groupResults, itemText, metaKind, normalize, queryFromUrl, parseQuery, resultKind, type AliasEntry, type Hit, type Shortcut, type Target } from "./palette.js";

const ANA: Target = { name: "ANA", path: "/airlines/nh/", kind: "Airline" };
const RESERVE: Target = { name: "Chase Sapphire Reserve", path: "/cards/chase/sapphire-reserve/", kind: "Card" };
const UR: Target = { name: "Chase Ultimate Rewards", path: "/programs/chase-ur/", kind: "Program" };
const CHASE: Target = { name: "Chase", path: "/issuers/chase/", kind: "Issuer" };
const AMEX_PLAT: Target = { name: "American Express Platinum Card", path: "/cards/amex/platinum/", kind: "Card" };
const OTHER_PLAT: Target = { name: "Other Bank Platinum", path: "/cards/other-bank/platinum/", kind: "Card" };

const AEROPLAN: Target = { name: "Aeroplan", path: "/programs/aeroplan/", kind: "Program" };
const AEROPLAN_CARD: Target = { name: "Chase Aeroplan® Card", path: "/cards/chase/aeroplan/", kind: "Card" };

const ENTRIES: AliasEntry[] = [
  { target: ANA, names: ["ANA"], ids: [], codes: ["NH"] },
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

test("an IATA code jumps to its airline only when typed in capitals, so short words still search", () => {
  assert.deepEqual(jumps("NH"), ["/airlines/nh/"]);
  assert.deepEqual(jumps(" NH "), ["/airlines/nh/"]);
  assert.deepEqual(jumps("nh"), []);
  assert.deepEqual(jumps("Nh"), []);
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

test("when only some results are shown, the count says how many of how many", () => {
  assert.equal(countText(20, "chase", 57), "20 of 57 results");
  assert.equal(countText(12, "chase", 12), "12 results");
});

test("a result is named by its title and kind; the excerpt describes it", () => {
  assert.deepEqual(itemText(ANA), { title: "ANA", kind: "Airline", excerpt: null });
  const hit: Hit = { path: "/cards/x/y/", title: "Y", kind: "Card", excerpt: "the <mark>Y</mark> card" };
  assert.deepEqual(itemText(hit), { title: "Y", kind: "Card", excerpt: "the <mark>Y</mark> card" });
  assert.equal(itemText({ ...hit, excerpt: "" }).excerpt, null);
});

test("the search page reads its query from ?q=, trimmed", () => {
  assert.equal(queryFromUrl("?q=%20world%20of%20hyatt%20"), "world of hyatt");
  assert.equal(queryFromUrl("?q=NH&x=1"), "NH");
  assert.equal(queryFromUrl(""), "");
  assert.equal(queryFromUrl("?x=1"), "");
});

test("the count covers jumps and search results once each, and every result the search found", () => {
  const hit = (path: string): Hit => ({ path, title: path, kind: "Page", excerpt: "" });
  assert.deepEqual(countResults([ANA], [hit("/airlines/nh/"), hit("/a/")], 2), { shown: 2, total: 2 });
  assert.deepEqual(countResults([ANA], [hit("/a/"), hit("/b/")], 9), { shown: 3, total: 10 });
  assert.deepEqual(countResults([], [], 0), { shown: 0, total: 0 });
});
