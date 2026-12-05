import { test } from "node:test";
import assert from "node:assert/strict";
import type { PartnerReport } from "./records.js";
import { partnersMarkdown } from "./report.js";

const row = { partner: "Aeroplan", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: null, transfer_time: null, card_ratios: [], quote: "Aeroplan 1:1" };
const empty: PartnerReport = { added: [], changed: [], filled: [], carriersFilled: [], reverified: [], unchanged: [], missing: [], proposed: [], aliasesMatched: [], conflicts: [] };

test("the PR body lists added, changed, proposed, matched, missing, conflicts and dropped rows", () => {
  const md = partnersMarkdown(
    "Membership Rewards",
    ["https://bank.example/partners"],
    {
      added: [{ to: "global/programs/aeroplan", row, sourceKind: "official-page", cardRatios: [] }],
      changed: [{ to: "global/programs/ana-mileage-club", changes: [{ field: "ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } }], row: { ...row, partner: "ANA", ratio_from: 5, ratio_to: 4 }, sourceKind: "official-page" }],
      filled: [],
      carriersFilled: [],
      reverified: [],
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
  assert.match(md, /Delta SkyMiles \| `global\/programs\/delta-skymiles` \| Delta SkyMiles \| DL Delta Air Lines/);
  assert.match(md, /Names matched to existing programs.*\| Flying Blue \| `global\/programs\/flying-blue` \|/s);
  assert.match(md, /no longer on the page.*global\/programs\/old/s);
  assert.match(md, /carrier BA already exists/);
  assert.match(md, /Ghost.*quote not found/);
  assert.match(md, /1 route unchanged/);
  assert.match(md, /https:\/\/bank\.example\/partners/);
});

test("pipes and newlines from the page cannot break a table row", () => {
  const md = partnersMarkdown("X", [], { ...empty, added: [{ to: "global/programs/a", row: { ...row, partner: "A|B", quote: "1:1\nsecond | part" }, sourceKind: "official-page", cardRatios: [] }] }, []);
  assert.match(md, /\| A\\\|B \| `global\/programs\/a` \| 1:1 \| 1000 \| — \| official \| 1:1 second \\\| part \|/);
});

test("an empty section is left out", () => {
  const md = partnersMarkdown("X", ["https://x"], empty, []);
  assert.doesNotMatch(md, /Proposed/);
  assert.doesNotMatch(md, /Names matched/);
});

test("a long quote is shortened in the PR body", () => {
  const quote = "word ".repeat(80).trim();
  const md = partnersMarkdown("X", [], { ...empty, added: [{ to: "global/programs/a", row: { ...row, quote }, sourceKind: "official-page", cardRatios: [] }] }, []);
  const line = md.split("\n").find((l) => l.startsWith("| Aeroplan"));
  const printed = line?.split(" | ").at(-1)?.replace(/ \|$/, "") ?? "";
  assert.ok(printed.length > 0 && printed.length <= 200, `printed ${printed.length} characters`);
});

test("a changed route shows each field from and to", () => {
  const changes = [
    { field: "ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } },
    { field: "fee", from: "none", to: { per_points: 10000, amount: { amount: 600, currency: "USD" }, cap: { amount: 9900, currency: "USD" } } },
  ];
  const md = partnersMarkdown("X", [], { ...empty, changed: [{ to: "global/programs/a", changes, row, sourceKind: "official-page" }] }, []);
  assert.match(md, /ratio 1:1 → 5:4/);
  const fee = /fee "none" → (\S+) \|/.exec(md)?.[1] ?? "";
  assert.equal(fee.length, 60);
  assert.ok(fee.startsWith('{"per_points":10000,'));
});

test("an added route shows its minimum and fee, with a dash when unstated", () => {
  const fee = { per_points: 10000, amount_minor: 600, currency: "USD", cap_minor: 9900 };
  const md = partnersMarkdown("X", [], { ...empty, added: [{ to: "global/programs/a", row: { ...row, fee }, sourceKind: "official-page", cardRatios: [] }, { to: "global/programs/b", row: { ...row, partner: "B", minimum: null }, sourceKind: "official-page", cardRatios: [] }] }, []);
  assert.match(md, /\| Minimum \| Fee \|/);
  assert.match(md, /`global\/programs\/a` \| 1:1 \| 1000 \| 600 USD minor units per 10000 points, cap 9900 \|/);
  assert.match(md, /`global\/programs\/b` \| 1:1 \| — \| — \|/);
});

test("filled values get their own section", () => {
  const md = partnersMarkdown("X", [], { ...empty, filled: [{ to: "global/programs/a", fields: ["ratio", "minimum"], row }] }, []);
  assert.match(md, /### Values filled in.*\n\n- `global\/programs\/a`: ratio, minimum/);
});

test("each added and changed route says whether it came from an official page or a blog", () => {
  const md = partnersMarkdown("X", [], {
    ...empty,
    added: [{ to: "global/programs/a", row, sourceKind: "official-page", cardRatios: [] }, { to: "global/programs/b", row: { ...row, partner: "B", quote: "B 1:1" }, sourceKind: "blog", cardRatios: [] }],
    changed: [{ to: "global/programs/c", changes: [{ field: "minimum", from: 1000, to: 2000 }], row, sourceKind: "blog" }],
  }, []);
  assert.match(md, /\| Fee \| Source \| Quote \|/);
  assert.match(md, /`global\/programs\/a` .*\| official \| Aeroplan 1:1 \|/);
  assert.match(md, /`global\/programs\/b` .*\| blog \| B 1:1 \|/);
  assert.match(md, /\| Change \| Source \|/);
  assert.match(md, /`global\/programs\/c` \| minimum 1000 → 2000 \| blog \|/);
});

test("card ratios are shown next to the route's ratio and in a change", () => {
  const card = "us/cards/chase/sapphire-reserve";
  const md = partnersMarkdown("X", [], {
    ...empty,
    added: [{ to: "global/programs/hyatt", row: { ...row, ratio_from: 4, ratio_to: 3 }, sourceKind: "official-page", cardRatios: [{ card, ratio: { from: 1, to: 1 } }] }],
    changed: [{ to: "global/programs/b", changes: [{ field: "ratio_by_card", from: null, to: { [card]: { from: 1, to: 1 } } }], row, sourceKind: "official-page" }],
  }, []);
  assert.match(md, /`global\/programs\/hyatt` \| 4:3 \(us\/cards\/chase\/sapphire-reserve 1:1\) \|/);
  assert.match(md, /ratio_by_card null → us\/cards\/chase\/sapphire-reserve 1:1/);
});

test("the quote for each card ratio is printed", () => {
  const card_ratios = [{ card: "Sapphire Reserve", ratio_from: 1, ratio_to: 1, quote: "Sapphire Reserve cardmembers transfer at 1:1" }];
  const hyatt = { ...row, partner: "World of Hyatt", card_ratios };
  for (const report of [
    { ...empty, added: [{ to: "global/programs/hyatt", row: hyatt, sourceKind: "official-page" as const, cardRatios: [] }] },
    { ...empty, changed: [{ to: "global/programs/hyatt", changes: [], row: hyatt, sourceKind: "official-page" as const }] },
    { ...empty, filled: [{ to: "global/programs/hyatt", fields: ["ratio_by_card"], row: hyatt }] },
  ]) {
    assert.match(partnersMarkdown("X", [], report, []), /### Card ratio quotes\n\n- World of Hyatt, Sapphire Reserve: Sapphire Reserve cardmembers transfer at 1:1\n/);
  }
  assert.doesNotMatch(partnersMarkdown("X", [], { ...empty, added: [{ to: "global/programs/a", row, sourceKind: "official-page", cardRatios: [] }] }, []), /Card ratio quotes/);
});

test("dropped card ratios get their own section", () => {
  const md = partnersMarkdown("X", [], empty, [], [{ partner: "World of Hyatt", card: "Sapphire Reserve", reason: "quote not found on the page" }]);
  assert.match(md, /### Card ratios dropped\n\n- World of Hyatt, Sapphire Reserve: quote not found on the page/);
  assert.doesNotMatch(md, /Rows dropped/);
});

test("carriers given their program get their own section", () => {
  const md = partnersMarkdown("X", [], { ...empty, carriersFilled: [{ carrier: "global/carriers/az", program: "global/programs/ita-volare" }] }, []);
  assert.match(md, /### Carriers given their program \(unknown before; set in the initial state\)\n\n- `global\/carriers\/az`: `global\/programs\/ita-volare`\n/);
});

test("re-verified routes get their own section", () => {
  const md = partnersMarkdown("X", [], { ...empty, reverified: ["global/programs/aeroplan"] }, []);
  assert.match(md, /### Routes re-verified \(an official page now states every known value; cited as primary\)\n\n- `global\/programs\/aeroplan`\n/);
});
