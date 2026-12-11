import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { localToday } from "../dates.js";
import { loadDataset, stateOf } from "../dataset.js";
import { TIMELINE_KINDS, type Kind } from "../kinds.js";

const root = join(import.meta.dirname, "..", "..");
const schemaPath = join(import.meta.dirname, "schema.ts");

const PASCAL: Record<Kind, string> = {
  card: "Card", program: "Program", issuer: "Issuer", transfer: "Transfer", carrier: "Carrier", alliance: "Alliance",
  rule: "Rule", "award-chart": "AwardChart", "hotel-chart": "HotelChart", "transfer-bonus": "TransferBonus",
  categories: "Categories", airports: "Airports",
};

test("the three largest real files of each kind fit the generated types", () => {
  const { dataset } = loadDataset(join(root, "data"));
  const lines: string[] = [`import type * as T from ${JSON.stringify(schemaPath.replace(/\.ts$/, ".js"))};`];
  let n = 0;
  const declare = (type: string, value: unknown) => lines.push(`const v_${n++}: T.${type} = ${JSON.stringify(value)};`);

  for (const kind of TIMELINE_KINDS) {
    const largest = [...dataset.entities.values()]
      .filter((e) => e.kind === kind)
      .sort((a, b) => statSync(join(root, a.file)).size - statSync(join(root, b.file)).size)
      .reverse()
      .slice(0, 3);
    assert.equal(largest.length > 0, true, `no ${kind} files under data/`);
    for (const entity of largest) {
      const state = stateOf(entity, { asOf: localToday(), audience: "new" });
      if (state) declare(`${PASCAL[kind]}State`, state);
      declare(`${PASCAL[kind]}Timeline`, entity.json);
    }
  }
  declare("Categories", JSON.parse(readFileSync(join(root, "data/global/taxonomy/categories.json"), "utf-8")));
  declare("Airports", JSON.parse(readFileSync(join(root, "data/global/geo/airports.json"), "utf-8")));

  const dir = mkdtempSync(join(tmpdir(), "op-fit-"));
  const file = join(dir, "fit.ts");
  writeFileSync(file, lines.join("\n") + "\n");
  try {
    const run = spawnSync(
      "npx",
      ["tsc", "--noEmit", "--strict", "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "bundler", "--skipLibCheck", "--ignoreConfig", file],
      { cwd: root, encoding: "utf-8" },
    );
    assert.equal(run.status, 0, `tsc rejected real data:\n${run.stdout}${run.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
