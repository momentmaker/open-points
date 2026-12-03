import { test } from "node:test";
import assert from "node:assert/strict";
import type { PartnerReport } from "./records.js";
import { partnersMarkdown } from "./report.js";

const row = { partner: "Aeroplan", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: null, transfer_time: null, quote: "Aeroplan 1:1" };
const empty: PartnerReport = { added: [], changed: [], filled: [], unchanged: [], missing: [], proposed: [], aliasesMatched: [], conflicts: [] };

test("the PR body lists added, changed, proposed, matched, missing, conflicts and dropped rows", () => {
  const md = partnersMarkdown(
    "Membership Rewards",
    ["https://bank.example/partners"],
    {
      added: [{ to: "global/programs/aeroplan", row }],
      changed: [{ to: "global/programs/ana-mileage-club", changes: [{ field: "ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } }], row: { ...row, partner: "ANA", ratio_from: 5, ratio_to: 4 } }],
      filled: [],
      unchanged: ["global/programs/united-mileageplus"],
      missing: ["global/programs/old"],
      proposed: [{ name: "Delta SkyMiles", kind: "airline", slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" }],
      aliasesMatched: [{ name: "Flying Blue", to: "global/programs/flying-blue" }],
      conflicts: ["carrier BA already exists"],
    },
    [{ row: { ...row, partner: "Ghost" }, reason: "quote not found on the page" }],
  );
  assert.match(md, /\| Aeroplan \| `global\/programs\/aeroplan` \| 1:1 \|/);
  assert.match(md, /ANA.*ratio.*5:4/);
  assert.match(md, /Delta SkyMiles \| `global\/programs\/delta-skymiles` \| DL Delta Air Lines/);
  assert.match(md, /Names matched to existing programs.*\| Flying Blue \| `global\/programs\/flying-blue` \|/s);
  assert.match(md, /no longer on the page.*global\/programs\/old/s);
  assert.match(md, /carrier BA already exists/);
  assert.match(md, /Ghost.*quote not found/);
  assert.match(md, /1 route unchanged/);
  assert.match(md, /https:\/\/bank\.example\/partners/);
});

test("pipes and newlines from the page cannot break a table row", () => {
  const md = partnersMarkdown("X", [], { ...empty, added: [{ to: "global/programs/a", row: { ...row, partner: "A|B", quote: "1:1\nsecond | part" } }] }, []);
  assert.match(md, /\| A\\\|B \| `global\/programs\/a` \| 1:1 \| 1:1 second \\\| part \|/);
});

test("an empty section is left out", () => {
  const md = partnersMarkdown("X", ["https://x"], empty, []);
  assert.doesNotMatch(md, /Proposed/);
  assert.doesNotMatch(md, /Names matched/);
});
