import { test } from "node:test";
import assert from "node:assert/strict";
import { atHighBadge, cardCount, changesSplit, countdownText, memberTotal, monthAnswer, channelText, eventKindText, filterText, whenText, freshTone, fxText, memberCount, minimumText, networkName, noneOrUnrecorded, offerAmount, offerUnit, seriesPoints, seriesShort, seriesWhen, poolingText, pricingText, sourceKindText, standingBadge, statusText, onlyCardsLead, cardRuleUnrecorded } from "./labels.js";

test("networks read as their brand names, unknown as not recorded", () => {
  assert.equal(networkName("visa"), "Visa");
  assert.equal(networkName("mastercard"), "Mastercard");
  assert.equal(networkName("amex"), "American Express");
  assert.equal(networkName(null), "Not recorded");
});

test("a card's status reads in words; active has none", () => {
  assert.equal(statusText("active"), null);
  assert.equal(statusText("closed-to-new"), "Closed to new applicants");
  assert.equal(statusText("product-change-only"), "Product change only");
  assert.equal(statusText("discontinued"), "Discontinued");
});

test("the foreign transaction fee says none, a percentage or not recorded", () => {
  assert.equal(fxText(0), "None");
  assert.equal(fxText(300), "3%");
  assert.equal(fxText(270), "2.7%");
  assert.equal(fxText(null), "Not recorded");
});

test("an earn channel says where the purchase must be made", () => {
  assert.equal(channelText("any"), "Anywhere");
  assert.equal(channelText("direct"), "Booked direct");
  assert.equal(channelText("portal"), "Issuer's travel portal");
});

test("source kinds read in words", () => {
  assert.equal(sourceKindText("official-page"), "Official page");
  assert.equal(sourceKindText("cfpb-agreement"), "CFPB card agreement");
  assert.equal(sourceKindText("blog"), "Blog");
});

test("the standing badge names its basis; the usual offer gets none", () => {
  assert.deepEqual(standingBadge({ kind: "highest", count: 9, since: "2019-01-01" }), { tone: "signal", text: "Highest of 9 offers since 2019" });
  assert.deepEqual(standingBadge({ kind: "above-usual", usual: 60000, count: 5, since: "2019-01-01" }), { tone: "signal", text: "Above the usual 60K" });
  assert.deepEqual(standingBadge({ kind: "below-usual", usual: 60000, count: 5, since: "2019-01-01" }), { tone: "neutral", text: "Below the usual 60K" });
  assert.equal(standingBadge({ kind: "usual", count: 5, since: "2019-01-01" }), null);
  assert.equal(standingBadge(null), null);
});

test("an offer amount says up to, or names its extras when it has no points", () => {
  assert.equal(offerAmount({ points: 125000, upTo: false, extras: [] }), "125,000");
  assert.equal(offerAmount({ points: 85000, upTo: true, extras: [] }), "Up to 85,000");
  assert.equal(offerAmount({ points: null, upTo: false, extras: ["Free Night Reward"] }), "Free Night Reward");
  assert.equal(offerAmount({ points: null, upTo: false, extras: [] }), "Not recorded");
});

test("the unit under an offer amount names its extras and says when the amount varies by applicant", () => {
  assert.equal(offerUnit({ upTo: false, extras: [] }), "points");
  assert.equal(offerUnit({ upTo: false, extras: ["Free Night Reward"] }), "points + Free Night Reward");
  assert.equal(offerUnit({ upTo: true, extras: [] }), "points (varies by applicant)");
  assert.equal(offerUnit({ upTo: true, extras: ["Free Night Reward"] }), "points + Free Night Reward (varies by applicant)");
});

test("an offer in the history says up to when it was a ceiling", () => {
  assert.equal(seriesPoints({ points: 300000, upTo: true }), "up to 300,000 points");
  assert.equal(seriesPoints({ points: 125000, upTo: false }), "125,000 points");
  assert.equal(seriesShort({ points: 300000, upTo: true }), "up to 300K");
  assert.equal(seriesShort({ points: 125000, upTo: false }), "125K");
});

test("a freshness mark is green within 14 days and amber after", () => {
  assert.equal(freshTone("2026-11-25", "2026-12-09"), "good");
  assert.equal(freshTone("2026-11-24", "2026-12-09"), "warn");
});

test("the changes split names only the kinds that changed", () => {
  assert.equal(changesSplit({ total: 14, offers: 10, fees: 0, earn: 0, partnersAndCharts: 4, other: 0 }), "10 offers · 4 partners & charts");
  assert.equal(changesSplit({ total: 4, offers: 1, fees: 1, earn: 1, partnersAndCharts: 0, other: 1 }), "1 offer · 1 fee · 1 earn · 1 other");
  assert.equal(changesSplit({ total: 8, offers: 0, fees: 0, earn: 5, partnersAndCharts: 1, other: 2 }), "5 earn · 1 partner or chart · 2 other");
  assert.equal(changesSplit({ total: 0, offers: 0, fees: 0, earn: 0, partnersAndCharts: 0, other: 0 }), null);
});

test("a month's answer counts its changes and words a single existing-cardholder change in the singular", () => {
  const counts = { total: 3, offers: 2, fees: 1, earn: 0, partnersAndCharts: 0, other: 0 };
  const none = { total: 0, offers: 0, fees: 0, earn: 0, partnersAndCharts: 0, other: 0 };
  assert.equal(monthAnswer({ counts, existing: 0 }, "March 2026", false), "In March 2026, 3 changes took effect (2 offers · 1 fee).");
  assert.equal(monthAnswer({ counts, existing: 1 }, "March 2026", false), "In March 2026, 3 changes took effect (2 offers · 1 fee). One more change, only for existing cardholders, took effect too.");
  assert.equal(monthAnswer({ counts, existing: 2 }, "March 2026", true), "So far in March 2026, 3 changes took effect (2 offers · 1 fee). Another 2 changes only for existing cardholders took effect too.");
  assert.equal(monthAnswer({ counts: none, existing: 1 }, "March 2026", false), "In March 2026, 1 change only for existing cardholders took effect, and no other change is recorded.");
  assert.equal(monthAnswer({ counts: none, existing: 0 }, "March 2026", true), "No change is recorded as taking effect in March 2026 so far.");
});

test("a countdown says at the latest for a change dated by its window's end, and at the earliest for one dated by its start", () => {
  assert.equal(countdownText({ exact: true, by: false, days: 3 }), "in 3 days");
  assert.equal(countdownText({ exact: false, by: true, days: 112 }), "in 112 days at the latest");
  assert.equal(countdownText({ exact: false, by: false, days: 5 }), "in 5 days at the earliest");
});

test("a member total standing alone says at least when the list may be incomplete, never N+", () => {
  assert.equal(memberTotal(26, true), "26");
  assert.equal(memberTotal(26, false), "At least 26");
});

test("an offer at its high is badged with its points, saying up to and which way it stands", () => {
  const highest = { kind: "highest", count: 4, since: "2013-11-07" } as const;
  assert.deepEqual(atHighBadge({ points: 300000, upTo: false, standing: highest }), { tone: "signal", arrow: "▲", text: "300K high" });
  assert.deepEqual(atHighBadge({ points: 100000, upTo: true, standing: highest }), { tone: "signal", arrow: "▲", text: "up to 100K high" });
  assert.deepEqual(atHighBadge({ points: 120000, upTo: false, standing: { kind: "above-usual", usual: 100000, count: 3, since: "2020-01-01" } }), { tone: "signal", arrow: "▲", text: "120K above usual" });
  assert.deepEqual(atHighBadge({ points: 60000, upTo: false, standing: { kind: "below-usual", usual: 75000, count: 3, since: "2020-01-01" } }), { tone: "neutral", arrow: "▼", text: "60K below usual" });
});

test("a history row states an exact date as since or from, and an uncertain one as in effect by its window's end", () => {
  const exact = { start: "2025-12-22", end: "2025-12-22", exact: true };
  const uncertain = { start: "2025-12-22", end: "2026-12-02", exact: false };
  assert.deepEqual(seriesWhen(exact, true), { text: "Since Dec 22, 2025", window: null });
  assert.deepEqual(seriesWhen(exact, false), { text: "From Dec 22, 2025", window: null });
  assert.deepEqual(seriesWhen(uncertain, true), { text: "In effect by Dec 2, 2026", window: "started between Dec 22, 2025 and Dec 2, 2026" });
  assert.deepEqual(seriesWhen(uncertain, false), { text: "In effect by Dec 2, 2026", window: "started between Dec 22, 2025 and Dec 2, 2026" });
});

test("pooling reads as who can share points; unknown as not recorded", () => {
  assert.deepEqual(["own-cards", "household", "anyone", "none", null].map(poolingText), ["Between your own cards", "Within a household", "With anyone", "Not allowed", "Not recorded"]);
});

test("award pricing reads as chart, dynamic, not recorded, or no chart", () => {
  assert.deepEqual([pricingText({ pricing: "chart" }), pricingText({ pricing: "dynamic" }), pricingText({ pricing: "unknown" }), pricingText(null)], ["Published chart", "Dynamic", "Not recorded", "No chart recorded"]);
  assert.equal(pricingText({ pricing: "no-own-table" }), "No table for its own flights recorded");
});

test("a transfer minimum reads in points, none, or not recorded", () => {
  assert.deepEqual([minimumText(1000), minimumText("none"), minimumText(null)], ["1,000", "None", "Not recorded"]);
});

test("a change's kind reads as one word, and each filter names what it shows", () => {
  assert.deepEqual((["offer", "fee", "earn", "partner", "chart", "other"] as const).map(eventKindText), ["Offer", "Fee", "Earn", "Partner", "Chart", "Terms"]);
  assert.deepEqual((["offers", "fees", "earn", "partners", "other"] as const).map(filterText), ["Offers", "Fees", "Earn", "Partners & charts", "Other"]);
});

test("a change's date reads as a day, or as a window when the record isn't exact", () => {
  assert.equal(whenText({ exact: true, start: "2026-12-09", end: "2026-12-09" }), "on Dec 9, 2026");
  assert.equal(whenText({ exact: false, start: "2026-11-01", end: "2026-11-30" }), "between Nov 1, 2026 and Nov 30, 2026");
});

test("a member count says at least when the list may be incomplete", () => {
  assert.equal(memberCount(26, true, "member"), "26 members");
  assert.equal(memberCount(1, true, "member airline"), "1 member airline");
  assert.equal(memberCount(26, false, "member"), "at least 26 members");
});

test("a value recorded as none reads None, a missing one Not recorded, anything else as itself", () => {
  const program = { id: "global/programs/x", name: "X", path: "/programs/x/" };
  assert.deepEqual([noneOrUnrecorded("none"), noneOrUnrecorded(null), noneOrUnrecorded(program)], ["None", "Not recorded", program]);
});

test("a card count adds closed cards only when there are some, and drops a zero open count", () => {
  assert.deepEqual([cardCount(3, 0), cardCount(3, 1), cardCount(0, 1), cardCount(0, 0)], ["3", "3 + 1 closed", "1 closed", "0"]);
});

test("a transfer's card rule reads the same everywhere: the gate's lead words, and an unrecorded rule", () => {
  assert.equal(`${onlyCardsLead()}Test Bank Premier`, "Of the cards we track, only Test Bank Premier");
  assert.equal(cardRuleUnrecorded(), "Which cards can transfer: not recorded");
});

test("a series entry names its points and its extras", () => {
  assert.equal(seriesPoints({ points: 30000, upTo: false, extras: [] }), "30,000 points");
  assert.equal(seriesPoints({ points: null, upTo: false, extras: ["4 free nights at any Category 1-4 Hyatt hotel"] }), "4 free nights at any Category 1-4 Hyatt hotel");
  assert.equal(seriesPoints({ points: 130000, upTo: false, extras: ["Free Night Reward"] }), "130,000 points + Free Night Reward");
});

test("an unknown stretch in a series reads as not known", () => {
  assert.equal(seriesPoints({ points: null, upTo: false, extras: [], unknown: true }), "Not known");
});
