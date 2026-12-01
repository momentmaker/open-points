import { test } from "node:test";
import assert from "node:assert/strict";
import { leadsMarkdown } from "./report.js";
import type { Lead } from "./types.js";

const value = { amount_minor: 89500, points: null, spend_minor: null, months: null, bps: null };
const LEAD: Lead = { path: "/annual_fee", audience: "new", date: "2025-09-18", from: null, to: value, source_url: "https://blog.test/895", source_kind: "blog", quote: null };

test("the report lists applied, conflicting and unconfirmed leads in separate sections", () => {
  const md = leadsMarkdown(
    "us/cards/amex/platinum",
    [
      { lead: LEAD, result: "narrowed", detail: "2025-11-annual-fee → 2025-09-18", eventKey: "2025-11-annual-fee" },
      { lead: { ...LEAD, date: "2025-01-02" }, result: "conflicting", detail: "the date is outside the archive window 2025-05-09 – 2025-11-28" },
    ],
    [{ lead: { ...LEAD, source_url: "https://gone.test/x" }, reason: "the page doesn't state the date" }],
  );
  assert.match(md, /## Applied[\s\S]*narrowed[\s\S]*blog\.test\/895/);
  assert.match(md, /## Conflicting[\s\S]*outside the archive window/);
  assert.match(md, /## Unconfirmed[\s\S]*gone\.test\/x[\s\S]*doesn't state the date/);
});

test("an empty report says nothing was found", () => {
  assert.match(leadsMarkdown("us/cards/amex/platinum", [], []), /No leads found\./);
});
