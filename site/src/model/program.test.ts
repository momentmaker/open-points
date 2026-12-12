import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { ALLIANCE, BASIC, card, cardState, CLOSED, entity, event, PREMIER } from "./fixtures.js";
import { carriersIndex } from "./carrier.js";
import { programBasics, outsidePartners, programsIndex, programView as maybeProgramView, type ProgramView } from "./program.js";
import { AIR, airline, BANK, chart, transfer, ENDED_TRANSFER, HOTEL_PROGRAM, program, programDataset, SILENT_AIR, SOLO_AIR } from "./program-fixtures.js";

const TODAY = "2026-12-09";

function programView(...args: Parameters<typeof maybeProgramView>): ProgramView {
  const view = maybeProgramView(...args);
  if (!view) throw new Error(`${args[1]} has no record as of ${args[2]}`);
  return view;
}

const ids = (list: { id: string }[]) => list.map((x) => x.id);
const carrierNamed = (slug: string, name: string) => ({ id: `global/carriers/${slug}`, name, path: `/airlines/${slug}/` });

test("a program with no record yet as of today has no view; a non-program is refused", () => {
  const ds = programDataset([program(BANK, {}, [])]);
  (ds.entities.get(BANK)!.json as { initial: { effective: string } }).initial.effective = "2027-01-01";
  assert.equal(maybeProgramView(ds, BANK, TODAY), null);
  assert.throws(() => maybeProgramView(programDataset(), PREMIER, TODAY), /is a card, not a program/);
});

test("a bank program is earned by cards open to new applicants, with cards closed to them listed apart", () => {
  const v = programView(programDataset(), BANK, TODAY);
  assert.deepEqual([v.id, v.slug, v.name, v.type, v.pooling], [BANK, "test-points", "Test Points", "bank", "household"]);
  assert.deepEqual(v.earnedBy, [
    { id: BASIC, name: "Test Bank Basic", path: "/cards/test-bank/basic/" },
    { id: PREMIER, name: "Test Bank Premier", path: "/cards/test-bank/premier/" },
  ]);
  assert.deepEqual(v.earnedByClosed, [{ id: CLOSED, name: "Test Bank Closed", path: "/cards/test-bank/closed/" }]);
});

test("a bank program's open transfers are listed with gates, per-card ratios and unknown ratios; the ended one isn't", () => {
  const v = programView(programDataset(), BANK, TODAY);
  assert.deepEqual(v.transfersOut.map((t) => [t.to.name, t.ratio, ids(t.requiresAnyCard ?? []), t.ratioByCard.map((r) => [r.card.id, r.ratio])]), [
    ["Silent Air", null, [], []],
    ["Test Air", "1:1", [PREMIER], []],
    ["Test Hotel", "1:1", [], [[BASIC, "4:3"]]],
  ]);
  assert.equal(v.transfersOut.some((t) => t.status !== "active"), false);
  assert.deepEqual(v.ended.map((t) => [t.id, t.status, t.ended]), [[ENDED_TRANSFER, "ended", { start: "2026-06-01", end: "2026-06-01" }]]);
  assert.deepEqual([v.transfersIn, v.bookable, v.operator, v.alliance, v.chart], [[], null, null, null, null]);
});

test("an ended transfer doesn't reach the program it used to feed", () => {
  const v = programView(programDataset(), SOLO_AIR, TODAY);
  assert.deepEqual(v.transfersIn, []);
  assert.deepEqual(ids(v.ended), [ENDED_TRANSFER]);
});

test("an announced transfer is listed apart on both programs until it starts", () => {
  const starts = event("2027-01-starts", "2027-01-15", [{ op: "set", path: "/status", from: "announced", to: "active" }], { audience: "all" });
  const ds = programDataset([transfer(HOTEL_PROGRAM, SOLO_AIR, { status: "announced" }, [starts], "2026-12-01")]);
  const hotel = programView(ds, HOTEL_PROGRAM, TODAY);
  assert.deepEqual([ids(hotel.announced), hotel.transfersOut.some((t) => t.to.id === SOLO_AIR)], [["us/transfers/test-hotel/solo-air"], false]);
  assert.deepEqual(ids(programView(ds, SOLO_AIR, TODAY).announced), ["us/transfers/test-hotel/solo-air"]);
  const later = programView(ds, HOTEL_PROGRAM, "2027-01-15");
  assert.deepEqual([later.announced, later.transfersOut.some((t) => t.to.id === SOLO_AIR)], [[], true]);
  assert.equal(later.basics.timeline.find((t) => t.end === "2027-01-15")?.text, "Transfers to Solo Air start");
});

test("an airline program names its operator and alliance, and the airlines it can book", () => {
  const v = programView(programDataset(), AIR, TODAY);
  assert.deepEqual(v.operator, carrierNamed("ta", "Test Airways A"));
  assert.deepEqual(v.alliance, { id: ALLIANCE, name: "Test Alliance", path: "/alliances/test-alliance/", ends: null });
  assert.deepEqual(v.bookable, {
    alliance: { id: ALLIANCE, name: "Test Alliance", path: "/alliances/test-alliance/" },
    allianceAirlines: [{ ...carrierNamed("tb", "Test Airways B"), ends: null }],
    partners: [{ ...carrierNamed("tc", "Test Airways C"), note: "Test Airways C is a partner, priced dynamically.", ends: null }],
    excluded: [],
  });
  assert.deepEqual(outsidePartners(v.bookable!), { label: "Partners outside Test Alliance", missing: null });
});

test("a partner that leaves on a future date is still bookable today, marked with the date it ends", () => {
  const include = { tc: { note: null } };
  const leaves = event("2027-04-tc-ends", "2027-04-07", [{ op: "set", path: "/bookable/include", from: include, to: {} }], { audience: "all" });
  const v = programView(programDataset([airline(AIR, "global/carriers/ta", include, {}, [leaves])]), AIR, TODAY);
  assert.deepEqual(v.bookable?.partners, [{ ...carrierNamed("tc", "Test Airways C"), note: null, ends: { start: "2027-04-07", end: "2027-04-07" } }]);
  assert.deepEqual(v.basics.timeline, []);
  const after = programView(programDataset([airline(AIR, "global/carriers/ta", include, {}, [leaves])]), AIR, "2027-04-07");
  assert.deepEqual(after.bookable?.partners, []);
});

test("a partner list that becomes not recorded doesn't count as the partner ending", () => {
  const include = { tc: { note: null } };
  const unknown = event("2027-04-include-unknown", "2027-04-07", [{ op: "set", path: "/bookable/include", from: include, to: null }], { audience: "all" });
  const v = programView(programDataset([airline(AIR, "global/carriers/ta", include, {}, [unknown])]), AIR, TODAY);
  assert.equal(v.bookable?.partners?.[0].ends, null);
});

test("partners outside the alliance not recorded (include: null) say so, never none", () => {
  const v = programView(programDataset(), SILENT_AIR, TODAY);
  assert.equal(v.bookable?.partners, null);
  assert.deepEqual(v.bookable?.allianceAirlines, [{ ...carrierNamed("ta", "Test Airways A"), ends: null }]);
  assert.deepEqual(outsidePartners(v.bookable!), { label: "Partners outside Test Alliance", missing: "not recorded" });
});

test("an empty include is none recorded; with no alliance there are no alliance airlines", () => {
  const v = programView(programDataset(), SOLO_AIR, TODAY);
  assert.deepEqual([v.alliance, v.bookable?.alliance, v.bookable?.allianceAirlines, v.bookable?.partners], [null, null, [], []]);
  assert.deepEqual(outsidePartners(v.bookable!), { label: "Partner airlines", missing: "none recorded" });
  const silent = programView(programDataset([airline(SOLO_AIR, "global/carriers/td", null)]), SOLO_AIR, TODAY);
  assert.deepEqual(outsidePartners(silent.bookable!), { label: "Partner airlines", missing: "not recorded" });
});

test("a program that books only its own airline and partners has no bookable alliance", () => {
  const own = airline(AIR, "global/carriers/ta", {}, { bookable: { default: "none", exclude: null, include: {} } });
  const v = programView(programDataset([own]), AIR, TODAY);
  assert.deepEqual([v.alliance?.id, v.bookable?.alliance, v.bookable?.allianceAirlines], [ALLIANCE, null, []]);
  assert.deepEqual(outsidePartners(v.bookable!), { label: "Partner airlines", missing: "none recorded" });
});

test("excluded airlines are listed and left out of the bookable alliance airlines", () => {
  const picky = airline(AIR, "global/carriers/ta", {}, { bookable: { default: "alliance", exclude: { tb: { note: null } }, include: {} } });
  const v = programView(programDataset([picky]), AIR, TODAY);
  assert.deepEqual([v.bookable?.allianceAirlines, v.bookable?.excluded], [[], [carrierNamed("tb", "Test Airways B")]]);
});

test("points arrive from bank and hotel programs, with each transfer's gate", () => {
  const v = programView(programDataset(), AIR, TODAY);
  assert.deepEqual(v.transfersIn.map((t) => [t.from.name, t.ratio, ids(t.requiresAnyCard ?? [])]), [["Test Hotel", "3:1", []], ["Test Points", "1:1", [PREMIER]]]);
});

test("the chart is linked with how it prices; no chart is null", () => {
  assert.deepEqual(programView(programDataset(), AIR, TODAY).chart, { id: "global/award-charts/test-air", path: "/charts/test-air/", pricing: "chart", dynamicCarriers: [] });
  assert.equal(programView(programDataset(), SILENT_AIR, TODAY).chart?.pricing, "dynamic");
  assert.deepEqual(programView(programDataset(), HOTEL_PROGRAM, TODAY).chart, { id: "global/hotel-charts/test-hotel", path: "/charts/hotels/test-hotel/", pricing: "dynamic", dynamicCarriers: [] });
  assert.equal(programView(programDataset(), SOLO_AIR, TODAY).chart, null);
});

test("a hotel program has transfers in and out, and no bookable airlines", () => {
  const v = programView(programDataset(), HOTEL_PROGRAM, TODAY);
  assert.deepEqual([ids(v.transfersIn.map((t) => t.from)), ids(v.transfersOut.map((t) => t.to)), v.bookable], [[BANK], [AIR], null]);
});

test("summaries answer first: what the program is, where points come from or go, and how it prices", () => {
  const summary = (id: string) => programView(programDataset(), id, TODAY).summary;
  assert.equal(summary(BANK), "Test Points is a bank points program, earned by 2 cards open to new applicants and 1 closed to them. Its points transfer to 2 airline programs and 1 hotel program, some only from certain cards.");
  assert.equal(summary(AIR), "Test Air is Test Airways A's program in Test Alliance. Points transfer in from 1 bank program and 1 hotel program. Its awards are priced by a published chart.");
  assert.equal(summary(SILENT_AIR), "Silent Air is Test Airways B's program in Test Alliance. Points transfer in from 1 bank program. It prices awards dynamically, with no published chart.");
  assert.equal(summary(SOLO_AIR), "Solo Air is Test Airways D's program. We haven't recorded any program that transfers to it. We haven't recorded an award chart for it.");
  assert.equal(summary(HOTEL_PROGRAM), "Test Hotel is a hotel program. Points transfer in from 1 bank program, and out to 1 airline program. It prices awards dynamically, with no published chart.");
});

test("a chart that prices some airlines dynamically names them rather than claim the chart covers everything", () => {
  const ds = programDataset([chart("global/award-charts/test-air", AIR, "chart", ["global/carriers/tc", "global/carriers/ta"])]);
  const v = programView(ds, AIR, TODAY);
  assert.deepEqual(v.chart?.dynamicCarriers, [carrierNamed("ta", "Test Airways A"), carrierNamed("tc", "Test Airways C")]);
  assert.match(v.summary, / Its awards are priced by a published chart, except on Test Airways A and Test Airways C, which are priced dynamically\.$/);
});

test("a bank program whose transfers all need one of the same cards says how many", () => {
  const ds = programDataset();
  const gate = { requires_any_card: [PREMIER, BASIC] };
  for (const to of ["test-air", "test-hotel", "silent-air"]) {
    const e = ds.entities.get(`us/transfers/test-points/${to}`)!;
    const state = (e.json as { initial: { state: Record<string, unknown> } }).initial.state;
    ds.entities.set(e.id, entity(e.id, { ...state, ...gate }, []));
  }
  assert.match(programView(ds, BANK, TODAY).summary, /Its points transfer to 2 airline programs and 1 hotel program, only from 2 of the cards we track\.$/);
});

test("a bank program nothing earns and nothing leaves says both", () => {
  const ds = programDataset([program("us/programs/lonely")]);
  assert.equal(programView(ds, "us/programs/lonely", TODAY).summary, "Lonely is a bank points program; no card we track earns it. We haven't recorded any transfer partners for it.");
});

test("a program only a closed card earns says so, never that no tracked card earns it", () => {
  const closedOnly = card("us/cards/test-bank/lonely-card", cardState({ name: { en: "Lonely Card" }, family: "lonely", program: "us/programs/lonely", status: "closed-to-new" }));
  const v = programView(programDataset([program("us/programs/lonely"), closedOnly]), "us/programs/lonely", TODAY);
  assert.deepEqual([v.earnedBy, ids(v.earnedByClosed)], [[], ["us/cards/test-bank/lonely-card"]]);
  assert.match(v.summary, /^Lonely is a bank points program, earned by 1 card closed to new applicants\. /);
});

test("an alliance member that leaves on a future date is marked, on the alliance list and on its own program", () => {
  const leaves = event("2026-12-tb-leaves", "2026-12-16", [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { ta: true } }], { audience: "all" });
  const ds = programDataset([entity(ALLIANCE, { members: { ta: true, tb: true }, members_complete: true, name: { en: "Test Alliance" } }, [leaves])]);
  const when = { start: "2026-12-16", end: "2026-12-16" };
  assert.deepEqual(programView(ds, AIR, TODAY).bookable?.allianceAirlines, [{ ...carrierNamed("tb", "Test Airways B"), ends: when }]);
  const silent = programView(ds, SILENT_AIR, TODAY);
  assert.deepEqual(silent.alliance?.ends, when);
  assert.match(silent.summary, /^Silent Air is Test Airways B's program in Test Alliance until Dec 16, 2026\. /);
  assert.equal(programView(ds, SILENT_AIR, "2026-12-16").alliance, null);
  assert.deepEqual(programView(ds, AIR, "2026-12-16").bookable?.allianceAirlines, []);
});

test("a program whose own airline leaves its alliance marks every alliance airline until that date", () => {
  const leaves = event("2026-12-tb-leaves", "2026-12-16", [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { ta: true } }], { audience: "all" });
  const ds = programDataset([entity(ALLIANCE, { members: { ta: true, tb: true }, members_complete: true, name: { en: "Test Alliance" } }, [leaves])]);
  assert.deepEqual(programView(ds, SILENT_AIR, TODAY).bookable?.allianceAirlines, [{ ...carrierNamed("ta", "Test Airways A"), ends: { start: "2026-12-16", end: "2026-12-16" } }]);
  assert.deepEqual(programView(ds, SILENT_AIR, "2026-12-16").bookable?.allianceAirlines, []);
});

test("a program page and an airline page give the same end date for every airline the program books", () => {
  const leaves = event("2026-12-tb-leaves", "2026-12-16", [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { ta: true } }], { audience: "all" });
  const include = { tc: { note: null } };
  const stops = event("2027-04-tc-ends", "2027-04-07", [{ op: "set", path: "/bookable/include", from: include, to: {} }], { audience: "all" });
  const ds = programDataset([
    entity(ALLIANCE, { members: { ta: true, tb: true }, members_complete: true, name: { en: "Test Alliance" } }, [leaves]),
    airline(AIR, "global/carriers/ta", include, {}, [stops]),
  ]);
  let compared = 0;
  for (const c of carriersIndex(ds, TODAY)) {
    for (const by of c.bookableBy) {
      const book = programView(ds, by.id, TODAY).bookable;
      const listed = [...(book?.allianceAirlines ?? []), ...(book?.partners ?? [])].find((a) => a.id === c.id);
      if (!listed) continue;
      assert.deepEqual(listed.ends, by.until, `${by.id} books ${c.id}`);
      compared += 1;
    }
  }
  assert.equal(compared, 3);
});

test("Asiana Club marks every Star Alliance airline until Asiana leaves, as their airline pages do", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const v = programView(dataset, "global/programs/asiana-club", "2026-12-10");
  assert.ok((v.bookable?.allianceAirlines.length ?? 0) > 0);
  for (const a of v.bookable?.allianceAirlines ?? []) assert.deepEqual(a.ends, { start: "2026-12-16", end: "2026-12-16" }, a.id);
});

test("a program that stops booking partners at all counts as its partners ending", () => {
  const include = { tc: { note: null } };
  const stops = event("2027-04-bookable-none", "2027-04-07", [{ op: "set", path: "/bookable", from: { default: "alliance", exclude: null, include }, to: "none" }], { audience: "all" });
  const v = programView(programDataset([airline(AIR, "global/carriers/ta", include, {}, [stops])]), AIR, TODAY);
  assert.deepEqual(v.bookable?.partners?.[0].ends, { start: "2027-04-07", end: "2027-04-07" });
});

test("a program's timeline includes its transfers' events, told from its side", () => {
  const gate = event("2026-11-gate", "2026-11-01", [{ op: "set", path: "/requires_any_card", from: [BASIC], to: [PREMIER] }], { audience: "all" });
  const first = event("2026-12-ratio", "2026-12-03", [
    { op: "set", path: "/ratio", from: null, to: { from: 1, to: 1 } },
    { op: "set", path: "/transfer_time", from: null, to: { max_hours: 0, min_hours: 0 } },
  ], { audience: "all" });
  const ratio = event("2026-10-ratio", "2026-10-01", [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 2, to: 1 } }], { audience: "all" });
  const open = event("2026-09-open", "2026-09-01", [{ op: "set", path: "/requires_any_card", from: [BASIC], to: [] }, { op: "set", path: "/minimum", from: 500, to: 1000 }], { audience: "all" });
  const ds = programDataset([
    transfer(BANK, AIR, { requires_any_card: [PREMIER] }, [gate]),
    transfer(BANK, HOTEL_PROGRAM, {}, [first, ratio, open]),
  ]);
  const bank = programBasics(ds, BANK, TODAY)!;
  assert.deepEqual(bank.timeline.map((t) => [t.end, t.kind, t.text]), [
    ["2026-12-03", "partner", "Transfers to Test Hotel: ratio and transfer time first recorded"],
    ["2026-11-01", "partner", "Transfers to Test Air now need one of: Test Bank Premier"],
    ["2026-10-01", "partner", "Transfer ratio to Test Hotel: 1:1 → 2:1"],
    ["2026-09-01", "partner", "Transfers to Test Hotel no longer need a specific card; Transfers to Test Hotel: minimum changed"],
    ["2026-06-01", "partner", "Transfers to Solo Air ended"],
  ]);
  assert.equal(bank.lastChanged, "2026-12-03");
  assert.deepEqual(programBasics(ds, AIR, TODAY)!.timeline.map((t) => t.text), ["Transfers from Test Points now need one of: Test Bank Premier"]);
  assert.deepEqual(programView(ds, BANK, TODAY)!.basics, bank);
});

test("an operator whose name ends in s takes a bare apostrophe", () => {
  const ds = programDataset([entity("global/carriers/td", { iata: "TD", name: { en: "Test Airlines" }, program: SOLO_AIR })]);
  assert.match(programView(ds, SOLO_AIR, TODAY).summary, /^Solo Air is Test Airlines' program\./);
});

test("a first recording on a program's timeline is one entry; later changes keep their text", () => {
  const events = [
    event("2026-01-pooling", "2026-01-01", [{ op: "set", path: "/pooling", from: null, to: "none" }], { audience: "all" }),
    event("2026-02-name", "2026-02-01", [{ op: "set", path: "/name/en", from: "Test Points", to: "Test Points Plus" }], { audience: "all" }),
  ];
  const v = programView(programDataset([program(BANK, {}, events)]), BANK, TODAY);
  assert.deepEqual(v.basics.timeline.map((t) => [t.end, t.text]), [["2026-06-01", "Transfers to Solo Air ended"], ["2026-02-01", "Name: Test Points → Test Points Plus"], ["2026-01-01", "First recorded"]]);
  assert.equal(v.basics.path, "/programs/test-points/");
});

test("the index groups programs bank, airline, hotel, then other, each by name", () => {
  const ds = programDataset([program("global/programs/test-store", { type: "retail" })]);
  assert.equal(programView(ds, "global/programs/test-store", TODAY).summary, "Test Store is a retail program. We haven't recorded any program that transfers to it.");
  assert.deepEqual(programsIndex(ds, TODAY).map((g) => [g.type, g.label, g.programs.map((p) => p.name)]), [
    ["bank", "Bank programs", ["Test Points"]],
    ["airline", "Airline programs", ["Silent Air", "Solo Air", "Test Air"]],
    ["hotel", "Hotel programs", ["Test Hotel"]],
    ["retail", "Other programs", ["Test Store"]],
  ]);
});

test("every real program has a view, and every real gated transfer lists its cards", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const groups = programsIndex(dataset, TODAY);
  const views = groups.flatMap((g) => g.programs);
  assert.equal(views.length, [...dataset.entities.values()].filter((e) => e.kind === "program").length);
  for (const v of views) {
    for (const t of [...v.transfersOut, ...v.transfersIn]) {
      assert.equal(t.status, "active", t.id);
      if (t.requiresAnyCard) assert.ok(t.requiresAnyCard.length > 0, t.id);
    }
    if (v.type === "airline") assert.ok(v.bookable && v.operator, v.id);
    else assert.equal(v.bookable, null, v.id);
  }
});

test("a program's timeline words a transfer fee change as /changes/ does, from its side", () => {
  const fee = event("2026-08-fee", "2026-08-03", [{ op: "set", path: "/fee", from: "none", to: { per_points: 1000, amount: { amount: 60, currency: "USD" }, cap: { amount: 9900, currency: "USD" } } }], { audience: "all" });
  const ds = programDataset([transfer(BANK, HOTEL_PROGRAM, {}, [fee])]);
  assert.equal(programBasics(ds, HOTEL_PROGRAM, TODAY)!.timeline[0].text, "Transfer fee from Test Points: None → $0.60 per 1,000 points, up to $99");
});
