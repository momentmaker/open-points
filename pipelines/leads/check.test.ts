import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLead } from "./check.js";
import type { Lead } from "./types.js";

const value = (v: Partial<Lead["to"]>): Lead["to"] => ({ amount_minor: null, points: null, spend_minor: null, months: null, bps: null, ...v });
const LEAD: Lead = {
  path: "/annual_fee",
  audience: "new",
  date: "2025-09-18",
  from: value({ amount_minor: 69500 }),
  to: value({ amount_minor: 89500 }),
  source_url: "https://blog.test/platinum-895",
  source_kind: "blog",
  quote: null,
};
const PAGE = "Amex Platinum refresh. Starting September 18, 2025, the annual fee for new applicants is $895.";

test("a lead whose page states the value and the date is confirmed", () => {
  assert.equal(checkLead(LEAD, PAGE).status, "confirmed");
});

test("a lead whose page lacks the new value or the date is unconfirmed", () => {
  const noValue = checkLead({ ...LEAD, to: value({ amount_minor: 99500 }) }, PAGE);
  assert.deepEqual([noValue.status, noValue.status === "unconfirmed" && noValue.reason], ["unconfirmed", "the page doesn't state the new value"]);
  const noDate = checkLead({ ...LEAD, date: "2025-10-01" }, PAGE);
  assert.deepEqual([noDate.status, noDate.status === "unconfirmed" && noDate.reason], ["unconfirmed", "the page doesn't state the date"]);
});

test("a lead on a field the dataset doesn't track is unconfirmed", () => {
  assert.equal(checkLead({ ...LEAD, path: "/credits/uber" }, PAGE).status, "unconfirmed");
});

test("a primary lead keeps its quote only when the quote is on the page and states the value", () => {
  const press = { ...LEAD, source_kind: "press-release" as const, quote: "the annual fee for new applicants is $895." };
  const kept = checkLead(press, PAGE);
  assert.equal(kept.status === "confirmed" && kept.lead.quote, "the annual fee for new applicants is $895.");
  const faked = checkLead({ ...press, quote: "The annual fee is now $895 for everyone." }, PAGE);
  assert.equal(faked.status, "confirmed");
  assert.deepEqual(faked.status === "confirmed" && [faked.lead.source_kind, faked.lead.quote], ["blog", null]);
});

test("a blog lead never keeps a quote", () => {
  const checked = checkLead({ ...LEAD, quote: "the annual fee for new applicants is $895." }, PAGE);
  assert.equal(checked.status === "confirmed" && checked.lead.quote, null);
});

test("an offer's points can't be confirmed by a dollar amount", () => {
  const offer = { ...LEAD, path: "/offers/public", to: value({ points: 895 }) };
  assert.equal(checkLead(offer, PAGE).status, "unconfirmed");
});

test("an earn-rate lead in a category the dataset doesn't have is unconfirmed", () => {
  const lyft = { ...LEAD, path: "/earn/lyft", to: value({ points: 5 }) };
  const checked = checkLead(lyft, "Earn 5x on Lyft starting September 18, 2025", ["dining", "travel"]);
  assert.deepEqual([checked.status, checked.status === "unconfirmed" && checked.reason], ["unconfirmed", "the dataset has no lyft category"]);
  assert.equal(checkLead({ ...lyft, path: "/earn/travel-portal" }, "Earn 5x on travel booked through the portal starting September 18, 2025", ["travel"]).status, "confirmed");
});

test("a primary quote longer than 200 characters is downgraded", () => {
  const long = `${"x ".repeat(100)}the annual fee for new applicants is $895.`;
  const checked = checkLead({ ...LEAD, source_kind: "press-release", quote: long }, `${PAGE} ${long}`);
  assert.deepEqual(checked.status === "confirmed" && [checked.lead.source_kind, checked.lead.quote], ["blog", null]);
});

test("a confirmed lead says whether its value and date sit close together", () => {
  const near = checkLead(LEAD, PAGE);
  assert.equal(near.status === "confirmed" && near.near, true);
  const far = checkLead(LEAD, `September 18, 2025 was a Thursday. ${"filler ".repeat(80)} The fee is $895.`);
  assert.equal(far.status === "confirmed" && far.near, false);
});
