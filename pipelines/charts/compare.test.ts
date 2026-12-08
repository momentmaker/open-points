import { test } from "node:test";
import assert from "node:assert/strict";
import { alignZones, unionZones } from "./compare.js";
import { airport } from "../../src/test-fixtures.js";
import { extraction } from "./fixtures.js";

type Zone = ReturnType<typeof extraction>["zones"][number] & { except?: string[] };
const listed = (slug: string, countries: string[]): Zone => ({ slug, name: slug, rest: false, countries, regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] });
const catchAll = (slug: string, except: string[] = [], countries: string[] = []): Zone => ({ ...listed(slug, countries), rest: true, except });
const withZones = (...zones: Zone[]) => extraction({ zones: [...extraction().zones, ...zones] });

test("run 2 listing countries for run 1's catch-all adds no members to it", () => {
  const first = withZones(catchAll("Other Destinations"));
  const second = withZones(listed("Other Destinations", ["SG", "HK"]));
  const { aligned, notices } = alignZones(first, second);
  assert.ok(notices.includes("run 1 and run 2 both name zone other-destinations, but only run 1 makes it the catch-all; check it"), notices.join("\n"));
  const { extraction: union, notices: unionNotices } = unionZones(first, aligned);
  assert.deepEqual(union.zones[2], catchAll("Other Destinations"));
  assert.equal(unionNotices.some((n) => n.includes("run 2 added")), false);
});

test("a run 2 catch-all under another name pairs with run 1's catch-all", () => {
  const { aligned, notices } = alignZones(withZones(catchAll("Other Destinations")), withZones(catchAll("Rest of World")));
  assert.equal(aligned.zones[2].slug, "other-destinations");
  assert.ok(notices.includes("run 2 zone rest-of-world matched run 1 zone other-destinations"), notices.join("\n"));
});

test("a run 2 named zone never pairs with run 1's catch-all, even when their listed codes agree", () => {
  const { aligned } = alignZones(withZones(catchAll("Other Destinations", [], ["SG", "HK"])), withZones(listed("Southeast Asia", ["SG", "HK"])));
  assert.equal(aligned.zones[2].slug, "Southeast Asia");
});

test("the union of two catch-alls unions their except lists", () => {
  const { extraction: union, notices } = unionZones(withZones(catchAll("Other Destinations", ["MX"])), withZones(catchAll("Other Destinations", ["CU", "MX"])));
  assert.deepEqual((union.zones[2] as Zone).except, ["CU", "MX"]);
  assert.ok(notices.includes("Zone other-destinations: run 2 added except CU"), notices.join("\n"));
});

test("a zone only run 2 found has its countries excepted from run 1's catch-all, so trips there are unknown", () => {
  const india = { ...listed("India", ["IN", "JP"]), regions: ["LK-1"], airports_include: ["MLE"] };
  const airports = new Map([["MLE", airport("MLE", "MV", "MV-MLE", 4.1918, 73.5291)]]);
  const { extraction: union, notices } = unionZones(withZones(catchAll("Other Destinations", ["MX"])), withZones(india), new Set(), airports);
  assert.deepEqual((union.zones[2] as Zone).except, ["IN", "LK", "MV", "MX"]);
  assert.ok(notices.includes("run 2 also found zone india; not added, so the catch-all zone other-destinations excepts IN, LK, MV and trips there are unknown"), notices.join("\n"));
});

test("a zone only run 2 found is only listed when run 1 has no catch-all", () => {
  const { extraction: union, notices } = unionZones(withZones(), withZones(listed("India", ["IN"])));
  assert.deepEqual(union.zones.map((z) => z.slug), ["North America", "Asia 1"]);
  assert.ok(notices.includes("run 2 also found zone india; not added"), notices.join("\n"));
});
