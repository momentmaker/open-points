import { test } from "node:test";
import assert from "node:assert/strict";

const BUILD_DAY = "2027-01-05";
process.env.OP_TODAY = BUILD_DAY;
process.env.OP_DATA_DATE = "2026-12-10";
process.env.OP_COMMIT = "test";

const { siteData } = await import("./data.js");
const { pointsIndex, reachIndex } = await import("../model/points-index.js");
const endpoints = {
  award: await import("../pages/tools/data/award.json.js"),
  rules: await import("../pages/tools/data/rules.json.js"),
  points: await import("../pages/tools/data/points.json.js"),
  reach: await import("../pages/tools/data/reach.json.js"),
  cards: await import("../pages/tools/data/cards.json.js"),
};

async function body(name: keyof typeof endpoints): Promise<Record<string, unknown>> {
  const response = await endpoints[name].GET({} as never);
  return (await (response as Response).json()) as Record<string, unknown>;
}

test("every tool endpoint computes as of the build date, not the data date", async () => {
  for (const name of Object.keys(endpoints) as (keyof typeof endpoints)[]) {
    const data = await body(name);
    assert.equal(data.today, BUILD_DAY, name);
    assert.equal("dataDate" in data, false, `${name} should not carry the data date`);
  }
});

test("the points and reach endpoints are the indexes as of the build date", async () => {
  const { dataset, today } = siteData();
  assert.deepEqual(await body("points"), JSON.parse(JSON.stringify(pointsIndex(dataset, today))));
  assert.deepEqual((await body("reach")).reach, JSON.parse(JSON.stringify(reachIndex(dataset, today))));
});
