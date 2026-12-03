import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeName, resolveName } from "./aliases.js";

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
