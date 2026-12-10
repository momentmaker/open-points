import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { allianceView as maybeAllianceView, alliancesIndex, memberChanges, type AllianceView } from "./alliance.js";
import { datedEvents } from "./events.js";
import { ALLIANCE, entity, event } from "./fixtures.js";
import { AIR, programDataset, SILENT_AIR } from "./program-fixtures.js";

const TODAY = "2026-12-09";
const day = (d: string) => ({ start: d, end: d });

function allianceView(...args: Parameters<typeof maybeAllianceView>): AllianceView {
  const view = maybeAllianceView(...args);
  if (!view) throw new Error(`${args[1]} has no record as of ${args[2]}`);
  return view;
}

function alliance(members: Record<string, true>, events: Parameters<typeof entity>[2] = [], complete = true) {
  return entity(ALLIANCE, { members, members_complete: complete, name: { en: "Test Alliance" } }, events);
}

const exit = event("2026-12-tb-exit", "2026-12-16", [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { ta: true } }], { audience: "all" });
const leaving = () => programDataset([alliance({ ta: true, tb: true }, [exit])]);

test("an alliance with no record yet has no view; a non-alliance is refused", () => {
  const late = entity(ALLIANCE, { members: {}, members_complete: true, name: { en: "Test Alliance" } }, [], "2027-01-01");
  assert.equal(maybeAllianceView(programDataset([late]), ALLIANCE, TODAY), null);
  assert.throws(() => maybeAllianceView(programDataset(), AIR, TODAY), /is a program, not an alliance/);
});

test("before a member leaves, it is listed as a member with the date it leaves", () => {
  const v = allianceView(leaving(), ALLIANCE, TODAY);
  assert.deepEqual([v.slug, v.name, v.complete], ["test-alliance", "Test Alliance", true]);
  assert.deepEqual(v.members.map((m) => [m.name, m.iata, m.leaves]), [["Test Airways A", "TA", null], ["Test Airways B", "TB", day("2026-12-16")]]);
  assert.deepEqual(v.former, []);
  assert.equal(v.summary, "Test Alliance has 2 member airlines, as recorded. Test Airways B leaves on Dec 16, 2026. We track 2 programs run by its members.");
});

test("on and after the day a member leaves, it isn't listed as a member; it's a former member with the date", () => {
  const v = allianceView(leaving(), ALLIANCE, "2026-12-16");
  assert.deepEqual(v.members.map((m) => m.name), ["Test Airways A"]);
  assert.deepEqual(v.former.map((m) => [m.name, m.left]), [["Test Airways B", day("2026-12-16")]]);
  assert.deepEqual(v.programs.map((p) => p.name), ["Test Air"]);
  assert.deepEqual(v.basics.timeline.map((e) => e.text), ["Test Airways B left"]);
  assert.match(v.summary, /Test Airways B left on Dec 16, 2026\./);
});

test("the programs in an alliance are those its members run, marked when their airline leaves", () => {
  const v = allianceView(leaving(), ALLIANCE, TODAY);
  assert.deepEqual(v.programs.map((p) => [p.id, p.name, p.path, p.ends]), [
    [SILENT_AIR, "Silent Air", "/programs/silent-air/", day("2026-12-16")],
    [AIR, "Test Air", "/programs/test-air/", null],
  ]);
});

test("a future join is marked, not counted as a member yet", () => {
  const joins = event("2027-01-td-joins", "2027-01-10", [{ op: "add", path: "/members/td", to: true }], { audience: "all" });
  const v = allianceView(programDataset([alliance({ ta: true, tb: true }, [joins])]), ALLIANCE, TODAY);
  assert.deepEqual(v.members.map((m) => m.name), ["Test Airways A", "Test Airways B"]);
  assert.deepEqual(v.joining.map((m) => [m.name, m.joins]), [["Test Airways D", day("2027-01-10")]]);
  assert.match(v.summary, /Test Airways D joins on Jan 10, 2027\./);
  const after = allianceView(programDataset([alliance({ ta: true, tb: true }, [joins])]), ALLIANCE, "2027-01-10");
  assert.deepEqual(after.joining, []);
  assert.deepEqual(after.basics.timeline.map((e) => e.text), ["Test Airways D joined"]);
});

test("an alliance whose member list isn't complete says it may be incomplete", () => {
  const v = allianceView(programDataset([alliance({ ta: true }, [], false)]), ALLIANCE, TODAY);
  assert.equal(v.complete, false);
  assert.match(v.summary, /^Test Alliance has at least 1 member airline; our member list may be incomplete\./);
});

test("an alliance's first recording of its members shows as one entry", () => {
  const recorded = event("2026-12-members", "2026-12-03", [
    { op: "set", path: "/members", from: { ta: true }, to: { ta: true, tb: true } },
    { op: "set", path: "/members_complete", from: false, to: true },
  ], { audience: "all" });
  const v = allianceView(programDataset([alliance({ ta: true }, [recorded], false)]), ALLIANCE, TODAY);
  assert.deepEqual(v.basics.timeline.map((e) => e.text), ["First recorded"]);
  assert.equal(v.complete, true);
});

test("member changes read whole-list sets, adds and removes", () => {
  const changes = (e: ReturnType<typeof event>) => memberChanges(datedEvents(programDataset([alliance({ ta: true, tb: true }, [e])])).find((d) => d.key === e.key)!);
  assert.deepEqual(changes(exit), { joined: [], left: ["tb"] });
  assert.deepEqual(changes(event("k1", "2026-12-01", [{ op: "add", path: "/members/td", to: true }])), { joined: ["td"], left: [] });
  assert.deepEqual(changes(event("k2", "2026-12-01", [{ op: "remove", path: "/members/ta", from: true }])), { joined: [], left: ["ta"] });
  assert.deepEqual(changes(event("k3", "2026-12-01", [{ op: "set", path: "/members_complete", from: true, to: false }])), { joined: [], left: [] });
});

test("the alliances index lists each alliance by name", () => {
  assert.deepEqual(alliancesIndex(programDataset(), TODAY).map((a) => a.name), ["Test Alliance"]);
});

const real = loadDataset(join(REPO_ROOT, "data")).dataset;

test("in the real data, Asiana is a Star Alliance member leaving Dec 16, 2026, and a former member from then", () => {
  const star = "global/alliances/star-alliance";
  const before = allianceView(real, star, "2026-12-09");
  assert.deepEqual(before.members.find((m) => m.iata === "OZ")?.leaves, day("2026-12-16"));
  const after = allianceView(real, star, "2026-12-16");
  assert.equal(after.members.some((m) => m.iata === "OZ"), false);
  assert.deepEqual(after.former.map((m) => [m.iata, m.left]), [["OZ", day("2026-12-16")]]);
  assert.equal(after.members.length, before.members.length - 1);
});

test("every real alliance has a view", () => {
  assert.equal(alliancesIndex(real, TODAY).length, 3);
});
