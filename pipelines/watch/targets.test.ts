import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchTargets } from "./targets.js";

function card(id: string, official: string, terms: string | null, program = "us/programs/amex-mr") {
  return {
    $schema: "x",
    id,
    initial: { effective: "2024-01-01", state: { name: { en: `Card ${id}` }, program, links: { official, terms } }, sources: [] },
    events: [],
  };
}

function fixtureRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "targets-"));
  mkdirSync(join(root, "data/us/cards/amex"), { recursive: true });
  mkdirSync(join(root, "data/us/programs"), { recursive: true });
  writeFileSync(join(root, "data/us/cards/amex/gold.json"), JSON.stringify(card("us/cards/amex/gold", "https://www.americanexpress.com/gold/", "https://www.americanexpress.com/gold-terms/")));
  const program = { $schema: "x", id: "us/programs/amex-mr", initial: { effective: "2024-01-01", state: { name: { en: "Membership Rewards" }, links: { official: "https://global.americanexpress.com/rewards" } }, sources: [] }, events: [] };
  writeFileSync(join(root, "data/us/programs/amex-mr.json"), JSON.stringify(program));
  return root;
}

test("each card's official and terms links and each program's official link are watched", () => {
  const targets = watchTargets(fixtureRoot(), { render: [] });
  assert.deepEqual(
    targets.map((t) => [t.kind, t.id, t.url]),
    [
      ["card", "us/cards/amex/gold", "https://www.americanexpress.com/gold/"],
      ["card", "us/cards/amex/gold", "https://www.americanexpress.com/gold-terms/"],
      ["program", "us/programs/amex-mr", "https://global.americanexpress.com/rewards"],
    ],
  );
});

test("hosts listed for rendering are rendered", () => {
  const targets = watchTargets(fixtureRoot(), { render: ["www.americanexpress.com"] });
  assert.deepEqual(targets.map((t) => t.render), [true, true, false]);
});

test("a card target carries its name, file and program", () => {
  const [gold] = watchTargets(fixtureRoot(), { render: [] });
  assert.deepEqual([gold.name, gold.file, gold.program], ["Card us/cards/amex/gold", "data/us/cards/amex/gold.json", "us/programs/amex-mr"]);
});
