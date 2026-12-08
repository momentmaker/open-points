import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDataset } from "./dataset.js";
import { airportIndex, distanceMiles, inZone, isIsoCountry, zoneSets, zonesOf, type Airport, type Zone } from "./geo.js";
import { chartWorld, smallWorld, TEST_AIRPORTS, writeData } from "./test-fixtures.js";

const at = (code: string): Airport => {
  const found = TEST_AIRPORTS.find((a) => a.iata === code);
  if (!found) throw new Error(code);
  return found;
};
const zone = (over: Partial<Zone>): Zone => ({ countries: [], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [], ...over });

test("JFK to London Heathrow is about 3,451 miles, the same both ways", () => {
  const d = distanceMiles(at("JFK"), at("LHR"));
  assert.ok(d >= 3440 && d <= 3460, String(d));
  assert.equal(distanceMiles(at("LHR"), at("JFK")), d);
  assert.equal(distanceMiles(at("SFO"), at("SFO")), 0);
  assert.ok(Number.isInteger(d));
});

test("a region beats its country", () => {
  const mainland = zone({ countries: ["US"], regions_exclude: ["US-HI"] });
  assert.equal(inZone(at("SFO"), mainland), true);
  assert.equal(inZone(at("HNL"), mainland), false);
  assert.equal(inZone(at("HNL"), zone({ regions: ["US-HI"] })), true);
  assert.equal(inZone(at("LPA"), zone({ countries: ["ES"], regions_exclude: ["ES-CN"] })), false);
  assert.equal(inZone(at("MAD"), zone({ countries: ["ES"], regions_exclude: ["ES-CN"] })), true);
});

test("an airport rule beats its region and country", () => {
  assert.equal(inZone(at("HNL"), zone({ countries: ["US"], regions_exclude: ["US-HI"], airports_include: ["HNL"] })), true);
  assert.equal(inZone(at("NRT"), zone({ countries: ["JP"], airports_exclude: ["NRT"] })), false);
  assert.equal(inZone(at("HNL"), zone({ regions: ["US-HI"], airports_exclude: ["HNL"] })), false);
});

test("zonesOf lists every zone an airport is in, sorted", () => {
  const zones = { b: zone({ countries: ["JP"] }), a: zone({ regions: ["JP-13"] }), c: zone({ countries: ["KR"] }) };
  assert.deepEqual(zonesOf(at("HND"), zones), ["a", "b"]);
  assert.deepEqual(zonesOf(at("LHR"), zones), []);
});

test("airportIndex reads the airports table, and is empty without one", () => {
  const index = airportIndex(loadDataset(writeData(chartWorld())).dataset);
  assert.equal(index.get("HND")?.region, "JP-13");
  assert.equal(airportIndex(loadDataset(writeData(smallWorld())).dataset).size, 0);
});

test("zoneSets groups table maps with the same zones whatever their key order", () => {
  const europe = zone({ countries: ["GB"] });
  const reordered = { airports_exclude: [], airports_include: [], regions_exclude: [], regions: [], countries: ["GB"] } as Zone;
  const sets = zoneSets(null, [{ zones: { europe, home: zone({ countries: ["US"] }) } }, { zones: { home: zone({ countries: ["US"] }), europe: reordered } }]);
  assert.deepEqual(sets.map((s) => s.tables), [[0, 1]]);
});

const rest = (except: string[] = []): Zone => ({ rest: true, except });

test("an airport in a named zone never resolves to the catch-all", () => {
  const zones = { asia: zone({ countries: ["JP"] }), elsewhere: rest() };
  assert.deepEqual(zonesOf(at("HND"), zones), ["asia"]);
  assert.deepEqual(zonesOf(at("LHR"), zones), ["elsewhere"]);
});

test("an airport in an except country of the catch-all resolves to no zone", () => {
  assert.deepEqual(zonesOf(at("LHR"), { asia: zone({ countries: ["JP"] }), elsewhere: rest(["GB"]) }), []);
});

test("inZone refuses a catch-all zone, which it cannot resolve without its zone set", () => {
  assert.throws(() => inZone(at("LHR"), rest()), /catch-all/);
});

test("isIsoCountry accepts assigned ISO 3166-1 codes and rejects aliases and reserved codes", () => {
  for (const code of ["GB", "JP", "MC"]) assert.equal(isIsoCountry(code), true, code);
  for (const code of ["UK", "EU", "ZZ", "gb", "GBR"]) assert.equal(isIsoCountry(code), false, code);
});
