import { test } from "node:test";
import assert from "node:assert/strict";
import { liveTools, TOOLS } from "./tools.js";

test("the four tools have their ids, paths and names", () => {
  assert.deepEqual(
    TOOLS.map((t) => [t.id, t.path, t.name]),
    [
      ["award-price", "/tools/award-price/", "Award price"],
      ["points", "/tools/points/", "Where can my points go"],
      ["compare", "/tools/compare/", "Compare cards"],
      ["eligibility", "/tools/eligibility/", "Can I get it?"],
    ],
  );
});

test("every example is a link to its own tool with a query", () => {
  for (const t of TOOLS) assert.match(t.example, new RegExp(`^${t.path}\\?[^=]+=`), t.id);
});

test("liveTools lists only the tools marked live", () => {
  assert.deepEqual(liveTools(TOOLS).map((t) => t.id), TOOLS.filter((t) => t.live).map((t) => t.id));
  assert.deepEqual(liveTools([{ ...TOOLS[0]!, live: true }, { ...TOOLS[1]!, live: false }]).map((t) => t.id), ["award-price"]);
});

test("compare's description gives the number of cards it takes", () => {
  assert.match(TOOLS.find((t) => t.id === "compare")!.description, /^Two or three cards side by side/);
});
