import { test } from "node:test";
import assert from "node:assert/strict";

const BUILD_DAY = "2027-01-05";
process.env.OP_TODAY = BUILD_DAY;
process.env.OP_DATA_DATE = "2026-12-10";
process.env.OP_COMMIT = "test";

const { siteData } = await import("./data.js");
const { pointsIndex, reachIndex } = await import("../model/points-index.js");
const { TOOL_ENDPOINTS, toolEndpointBody } = await import("./tool-endpoints.js");

function body(name: (typeof TOOL_ENDPOINTS)[number]): Record<string, unknown> {
  const { dataset, today } = siteData();
  return JSON.parse(JSON.stringify(toolEndpointBody(name, dataset, today))) as Record<string, unknown>;
}

test("every tool endpoint computes as of the build date, not the data date", () => {
  for (const name of TOOL_ENDPOINTS) {
    const data = body(name);
    assert.equal(data.today, BUILD_DAY, name);
    assert.equal("dataDate" in data, false, `${name} should not carry the data date`);
  }
});

test("the points and reach endpoints are the indexes as of the build date", () => {
  const { dataset, today } = siteData();
  assert.deepEqual(body("points"), JSON.parse(JSON.stringify(pointsIndex(dataset, today))));
  assert.deepEqual(body("reach").reach, JSON.parse(JSON.stringify(reachIndex(dataset, today))));
});
