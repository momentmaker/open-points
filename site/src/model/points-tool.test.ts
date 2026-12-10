import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { ALLIANCE, card, cardState, entity, event } from "./fixtures.js";
import { AIR, BANK, programDataset, transfer } from "./program-fixtures.js";
import { pointsIndex, transferRecord } from "./points-index.js";
import { parseFrom, reach, undetermined, unrecordedForCard, type PointsFrom } from "./points-tool.js";
import { cardView } from "./card.js";
import { transferLines } from "./transfers.js";

const TODAY = "2026-12-10";
const BASIC = "test-bank/basic";
const PREMIER = "test-bank/premier";
const CLOSED = "test-bank/closed";

const index = pointsIndex(programDataset(), TODAY);
const programOf = (id: string): PointsFrom => ({ kind: "program", id });
const cardOf = (id: string): PointsFrom => ({ kind: "card", id });
const targets = (rows: ReturnType<typeof reach>) => rows.map((r) => [r.program, r.hops, r.ratio]);

test("the index lists programs with their active transfers only", () => {
  assert.deepEqual(Object.keys(index.programs).sort(), ["silent-air", "solo-air", "test-air", "test-hotel", "test-points"]);
  assert.deepEqual(index.programs["test-points"]!.out.map((o) => o.to), ["silent-air", "test-air", "test-hotel"]);
  assert.deepEqual(index.programs["test-points"]!.path, "/programs/test-points/");
  assert.equal(index.today, TODAY);
});

test("a transfer keeps its gate, its per-card ratios and its unrecorded fields", () => {
  const out = Object.fromEntries(index.programs["test-points"]!.out.map((o) => [o.to, o]));
  assert.deepEqual([out["test-air"]!.onlyCards, out["test-air"]!.cardRuleRecorded, out["test-air"]!.ratio], [[PREMIER], true, "1:1"]);
  assert.deepEqual([out["test-hotel"]!.onlyCards, out["test-hotel"]!.ratioByCard], [null, { [BASIC]: "4:3" }]);
  assert.deepEqual([out["silent-air"]!.ratio, out["silent-air"]!.time, out["silent-air"]!.minimum, out["silent-air"]!.fee], [null, null, null, null]);
  assert.equal(out["test-air"]!.time, "Up to 48 hours");
});

test("an airline program lists its own airline, alliance airlines and recorded partners; unrecorded partners are null", () => {
  const air = index.programs["test-air"]!;
  assert.deepEqual([air.type, air.alliance, air.allianceAirlines, air.partners], ["airline", "test-alliance", ["tb"], ["tc"]]);
  const silent = index.programs["silent-air"]!;
  assert.deepEqual([silent.partners, silent.allianceAirlines], [null, ["ta"]]);
  const hotel = index.programs["test-hotel"]!;
  assert.deepEqual([hotel.alliance, hotel.allianceAirlines, hotel.partners], [null, [], []]);
});

test("carriers, alliances and cards are indexed for names, paths and links", () => {
  assert.deepEqual(index.carriers["ta"], { name: "Test Airways A", path: "/airlines/ta/", alliance: "test-alliance" });
  assert.deepEqual(index.carriers["tc"], { name: "Test Airways C", path: "/airlines/tc/", alliance: null });
  assert.deepEqual(index.alliances["test-alliance"], { name: "Test Alliance", path: "/alliances/test-alliance/" });
  assert.deepEqual(index.cards[PREMIER], { name: "Test Bank Premier", path: "/cards/test-bank/premier/", program: "test-points", status: "active", issuer: "test-bank", issuerName: "Test Bank" });
  assert.equal(index.cards[CLOSED]!.status, "closed-to-new");
});

test("an airline that leaves its alliance still counts until the day it goes", () => {
  const exit = event("exit", "2026-12-16", [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { ta: true } }], { audience: "all" });
  const alliance = entity(ALLIANCE, { members: { ta: true, tb: true }, members_complete: true, name: { en: "Test Alliance" } }, [exit]);
  const ds = programDataset([alliance]);
  assert.deepEqual(pointsIndex(ds, TODAY).programs["test-air"]!.allianceAirlines, ["tb"]);
  assert.deepEqual(pointsIndex(ds, "2026-12-20").programs["test-air"]!.allianceAirlines, []);
  assert.equal(pointsIndex(ds, "2026-12-20").carriers["tb"]!.alliance, null);
});

test("transferRecord is the plain record of one transfer line", () => {
  const line = transferLines(programDataset(), TODAY).find((l) => l.from.id === BANK && l.to.id === AIR)!;
  assert.deepEqual(transferRecord(line), { to: "test-air", ratio: "1:1", ratioByCard: {}, onlyCards: [PREMIER], cardRuleRecorded: true, time: "Up to 48 hours", minimum: 1000, fee: null });
});

test("parseFrom reads a program slug or an issuer/card id, and says what it could not find", () => {
  assert.deepEqual(parseFrom(index, "test-points"), { kind: "program", id: "test-points" });
  assert.deepEqual(parseFrom(index, " Test-Bank/Premier "), { kind: "card", id: PREMIER });
  assert.match((parseFrom(index, "nope") as { error: string }).error, /"nope"/);
  assert.match((parseFrom(index, "test-bank/nope") as { error: string }).error, /"test-bank\/nope"/);
  assert.match((parseFrom(index, undefined) as { error: string }).error, /Choose/);
  assert.match((parseFrom(index, "") as { error: string }).error, /Choose/);
});

test("a program source shows its active transfers at the default ratio, gates and unknowns kept", () => {
  const rows = reach(index, programOf("test-points"));
  assert.deepEqual(targets(rows), [["silent-air", 1, null], ["test-air", 1, "1:1"], ["test-hotel", 1, "1:1"]]);
  const air = rows.find((r) => r.program === "test-air")!;
  assert.deepEqual([air.onlyCards, air.cardRuleRecorded], [[PREMIER], true]);
  assert.deepEqual(rows.find((r) => r.program === "test-hotel")!.cardRatios, { [BASIC]: "4:3" });
  assert.equal(rows.some((r) => r.program === "solo-air"), false);
});

test("a card source starts with its own program, then the transfers that card can make at its own ratio", () => {
  assert.deepEqual(targets(reach(index, cardOf(PREMIER))), [["test-points", 0, null], ["silent-air", 1, null], ["test-air", 1, "1:1"], ["test-hotel", 1, "1:1"]]);
  assert.deepEqual(targets(reach(index, cardOf(BASIC))), [["test-points", 0, null], ["silent-air", 1, null], ["test-hotel", 1, "4:3"]]);
});

test("a gated transfer is left out for a card not on its list, not shown at the default ratio", () => {
  const rows = reach(index, cardOf(BASIC));
  assert.equal(rows.some((r) => r.program === "test-air"), false);
});

test("an unrecorded card rule leaves the transfer out for every card", () => {
  const ds = programDataset([transfer(BANK, AIR, { requires_any_card: null })]);
  const unrecorded = pointsIndex(ds, TODAY);
  assert.equal(reach(unrecorded, cardOf(PREMIER)).some((r) => r.program === "test-air"), false);
  const row = reach(unrecorded, programOf("test-points")).find((r) => r.program === "test-air")!;
  assert.deepEqual([row.cardRuleRecorded, row.onlyCards], [false, null]);
});

test("a closed card still reaches its transfers and is carries its status in the index", () => {
  assert.deepEqual(targets(reach(index, cardOf(CLOSED))), [["test-points", 0, null], ["silent-air", 1, null], ["test-hotel", 1, "1:1"]]);
  assert.equal(index.cards[CLOSED]!.status, "closed-to-new");
});

test("an ended transfer never appears for a program or a card", () => {
  for (const from of [programOf("test-points"), cardOf(PREMIER)]) assert.equal(reach(index, from).some((r) => r.program === "solo-air"), false);
});

test("each program's airlines are grouped own, alliance, partner, and an unrecorded partner list says so", () => {
  const rows = reach(index, programOf("test-points"));
  assert.deepEqual(rows.find((r) => r.program === "test-air")!.airlines, [{ carrier: "ta", via: "own" }, { carrier: "tb", via: "alliance" }, { carrier: "tc", via: "partner" }]);
  assert.equal(rows.find((r) => r.program === "test-air")!.partnersRecorded, true);
  const silent = rows.find((r) => r.program === "silent-air")!;
  assert.deepEqual([silent.airlines, silent.partnersRecorded], [[{ carrier: "tb", via: "own" }, { carrier: "ta", via: "alliance" }], false]);
  assert.deepEqual([rows.find((r) => r.program === "test-hotel")!.airlines, rows.find((r) => r.program === "test-hotel")!.partnersRecorded], [[], true]);
});

test("filters keep programs that reach the airline or the alliance", () => {
  const from = programOf("test-points");
  assert.deepEqual(reach(index, from, { carrier: "tc" }).map((r) => r.program), ["test-air"]);
  assert.deepEqual(reach(index, from, { alliance: "test-alliance" }).map((r) => r.program), ["silent-air", "test-air"]);
  assert.deepEqual(reach(index, from, { carrier: "td" }).map((r) => r.program), []);
  assert.deepEqual(reach(index, from, { alliance: "test-alliance", carrier: "tc" }).map((r) => r.program), ["test-air"]);
});

test("a card's own program passes through the filters too", () => {
  assert.deepEqual(reach(index, cardOf(PREMIER), { carrier: "tc" }).map((r) => r.program), ["test-air"]);
});

test("a filter names the programs it can't rule in or out because their partners aren't recorded", () => {
  const from = programOf("test-points");
  assert.deepEqual(undetermined(index, from, { carrier: "tc" }), ["silent-air"]);
  assert.deepEqual(undetermined(index, from, { carrier: "ta" }), []);
  assert.deepEqual(undetermined(index, from, {}), []);
});

test("a program with no transfers gives no rows", () => {
  assert.deepEqual(reach(index, programOf("solo-air")), []);
});

test("real data: Chase Sapphire Reserve reaches Hyatt and United at 1:1", () => {
  const real = pointsIndex(loadDataset(join(REPO_ROOT, "data")).dataset, TODAY);
  const rows = reach(real, { kind: "card", id: "chase/sapphire-reserve" });
  assert.equal(rows[0]!.program, "chase-ur");
  assert.equal(rows[0]!.hops, 0);
  const ratio = (program: string) => rows.find((r) => r.program === program)?.ratio;
  assert.equal(ratio("world-of-hyatt"), "1:1");
  assert.equal(ratio("united-mileageplus"), "1:1");
});

test("real data: a Citi Strata card gets Citi's per-card ratio, not the default", () => {
  const real = pointsIndex(loadDataset(join(REPO_ROOT, "data")).dataset, TODAY);
  const strata = reach(real, { kind: "card", id: "citi/strata" }).find((r) => r.program === "aadvantage");
  const program = reach(real, { kind: "program", id: "citi-thankyou" }).find((r) => r.program === "aadvantage");
  assert.equal(strata?.ratio, "10:7");
  assert.equal(program?.ratio, "1:1");
  assert.equal(program?.cardRatios["citi/strata"], "10:7");
});

test("real data: a no-transfer Chase card (Freedom Flex) reaches no transfer partner, only its own points", () => {
  const real = pointsIndex(loadDataset(join(REPO_ROOT, "data")).dataset, TODAY);
  const rows = reach(real, { kind: "card", id: "chase/freedom-flex" });
  assert.deepEqual(rows.map((r) => [r.program, r.hops]), [["chase-ur", 0]]);
});

test("an airline leaving its alliance carries the leaving window's words, the same as the program page", () => {
  const exit = event("exit", "2026-12-16", [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { ta: true } }], { audience: "all" });
  const alliance = entity(ALLIANCE, { members: { ta: true, tb: true }, members_complete: true, name: { en: "Test Alliance" } }, [exit]);
  const leaving = pointsIndex(programDataset([alliance]), TODAY).programs["test-air"]!.leaving;
  assert.deepEqual(leaving, { tb: "Dec 16, 2026" });
  assert.deepEqual(index.programs["test-air"]!.leaving, {});
});

test("real data: Asiana is in a Star Alliance program's airlines with its leaving date", () => {
  const real = pointsIndex(loadDataset(join(REPO_ROOT, "data")).dataset, TODAY);
  const holders = Object.values(real.programs).filter((p) => p.allianceAirlines.includes("oz") || p.operator === "oz");
  assert.ok(holders.length > 0);
  assert.ok(holders.some((p) => p.leaving["oz"] === "Dec 16, 2026"));
});

test("a card's issuer comes from its recorded issuer, named as the issuer page names it, not from its folder", () => {
  const other = entity("us/issuers/other-bank", { links: { official: "https://example.com" }, name: { en: "Other Bank" }, parent: "none" });
  const moved = card("us/cards/test-bank/moved", cardState({ name: { en: "Moved" }, family: "moved", issuer: "us/issuers/other-bank" }));
  const cards = pointsIndex(programDataset([other, moved]), TODAY).cards;
  assert.deepEqual([cards["test-bank/moved"]!.issuer, cards["test-bank/moved"]!.issuerName], ["other-bank", "Other Bank"]);
});

test("for a card, a transfer whose card rule isn't recorded is named apart, not left out silently", () => {
  const unrecorded = pointsIndex(programDataset([transfer(BANK, AIR, { requires_any_card: null })]), TODAY);
  assert.deepEqual(unrecordedForCard(unrecorded, cardOf(PREMIER), {}), ["test-air"]);
  assert.deepEqual(unrecordedForCard(unrecorded, cardOf(PREMIER), { carrier: "tc" }), ["test-air"]);
  assert.deepEqual(unrecordedForCard(unrecorded, cardOf(PREMIER), { carrier: "td" }), []);
  assert.deepEqual(unrecordedForCard(unrecorded, programOf("test-points"), {}), []);
  assert.deepEqual(unrecordedForCard(index, cardOf(PREMIER), {}), []);
});

test("real data: for every card, the points tool reaches the same programs at the same ratios as the card page", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const real = pointsIndex(dataset, TODAY);
  for (const key of Object.keys(real.cards)) {
    const page = cardView(dataset, `us/cards/${key}`, TODAY, null);
    assert.ok(page, key);
    const tool = reach(real, cardOf(key)).filter((r) => r.hops === 1).map((r) => [`global/programs/${r.program}`, r.ratio]);
    const fromPage = page.transfers.map((t) => [t.programId, t.ratio]);
    const sort = (rows: (string | null)[][]) => rows.map((r) => JSON.stringify(r)).sort();
    assert.deepEqual(sort(tool), sort(fromPage), key);
  }
});
