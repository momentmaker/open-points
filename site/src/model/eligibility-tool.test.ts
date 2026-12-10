import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { eligibility, type HistoryEntry } from "../../../src/rules.js";
import { stateOf, type Dataset } from "../../../src/state.js";
import { cardState, issuerState, ruleState, source, timeline } from "../../../src/test-fixtures.js";
import { REPO_ROOT } from "../lib/data.js";
import { fromRaw } from "../lib/tool-data.js";
import {
  cardOptions,
  cardVerdicts,
  heldLabels,
  heldSummary,
  historyVariants,
  issuerOptions,
  joinDate,
  NO_BLOCK,
  readStored,
  resolveFocus,
  RESULT_LABEL,
  bankWarnings,
  typedBankMatch,
  variantRuns,
  resultGroups,
  resultSummary,
  splitDate,
  STORAGE_KEY,
  validateHeld,
  writeStored,
  type HeldCard,
} from "./eligibility-tool.js";

const TODAY = "2026-12-10";
const GEM = "us/cards/test-bank/gem";
const AGATE = "us/cards/test-bank/agate";
const OLD = "us/cards/test-bank/old";
const PLAIN = "us/cards/other-bank/plain";
const FIVE_24 = "us/rules/test-bank/five-24";
const GEM_BONUS = "us/rules/test-bank/gem-bonus";
const ONE_30 = "us/rules/test-bank/one-in-30";
const ONE_30_SUMMARY = "Applications are usually denied with a new account in the past 30 days.";
const FIVE_24_SUMMARY = "Applications are usually denied with 5 or more new personal accounts in 24 months.";
const GEM_BONUS_SUMMARY = "The Gem bonus isn't available within 24 months of getting it.";

function world(): Dataset {
  const files: Record<string, unknown> = {
    "us/issuers/test-bank": timeline("issuer", "us/issuers/test-bank", issuerState()),
    "us/issuers/other-bank": timeline("issuer", "us/issuers/other-bank", issuerState({ name: { en: "Other Bank" } })),
    [GEM]: timeline("card", GEM, cardState({ name: { en: "Gem" } })),
    [AGATE]: timeline("card", AGATE, cardState({ name: { en: "Agate" } })),
    [OLD]: timeline("card", OLD, cardState({ name: { en: "Old" }, status: "closed-to-new" })),
    [PLAIN]: timeline("card", PLAIN, cardState({ name: { en: "Plain" }, issuer: "us/issuers/other-bank" })),
    [FIVE_24]: timeline("rule", FIVE_24, ruleState()),
    [ONE_30]: timeline("rule", ONE_30, ruleState({
      params: { ...ruleState().params, max_existing: 0, window: { days: 30 } },
      summary: { en: ONE_30_SUMMARY },
    })),
    [GEM_BONUS]: timeline("rule", GEM_BONUS, ruleState({
      effect: "no-bonus",
      type: "bonus-lookback",
      applies_to: { cards: [GEM] },
      params: { lookback: { months: 24 }, trigger: "bonus-received", on: "this-card" },
      summary: { en: GEM_BONUS_SUMMARY },
    })),
  };
  return fromRaw(Object.entries(files).map(([id, json]) => ({ id, json })));
}

const DATASET = world();

const held = (card: HeldCard["card"], opened: string, extra: Partial<HeldCard> = {}): HeldCard =>
  ({ card, opened, closed: null, bonus: "no", bonusDate: null, authorizedUser: false, ...extra });
const lender = (segment: "personal" | "business" = "personal") => ({ issuer: "Another Lender", segment });
const fourInWindow = (): HeldCard[] => ["2025-06-01", "2025-09-01", "2026-01-01", "2026-03-01"].map((d) => held(lender(), d));

function resultFor(list: HeldCard[], card = GEM) {
  const found = cardVerdicts(DATASET, list, TODAY).find((r) => r.card === card);
  assert.ok(found, `no result for ${card}`);
  return found;
}

test("with no cards held, nothing blocks and there are no lines", () => {
  const { approval, bonus } = resultFor([]);
  assert.deepEqual(approval, { status: "likely", lines: [], notes: [], decidingCards: [] });
  assert.deepEqual(bonus, { status: "likely", lines: [], notes: [], decidingCards: [] });
  assert.equal(NO_BLOCK, "No published rule we track blocks this");
  assert.equal(RESULT_LABEL, "Published rules only; issuers also decide case by case.");
});

test("a block with full dates says until when, with the rule's summary, link and source mark", () => {
  const list = [held(lender(), "2025-03-01"), ...fourInWindow()];
  const { approval } = resultFor(list);
  assert.equal(approval.status, "blocked");
  assert.deepEqual(approval.lines, [{
    text: `Blocked until Mar 1, 2027: ${FIVE_24_SUMMARY}`,
    rule: FIVE_24,
    ruleUrl: "https://github.com/momentmaker/open-points/blob/main/data/us/rules/test-bank/five-24.json",
    verified: true,
  }]);
  assert.deepEqual(approval.notes, []);
  assert.deepEqual(approval.decidingCards, []);
});

test("an unverified rule is marked so", () => {
  const files = Object.fromEntries([...DATASET.entities.values()].map((e) => [e.id, e.json]));
  files[FIVE_24] = { ...(files[FIVE_24] as object), initial: { effective: "2020-01-01", state: ruleState(), sources: [source({ type: "secondary" })] } };
  const dataset = fromRaw(Object.entries(files).map(([id, json]) => ({ id, json })));
  const gem = cardVerdicts(dataset, [held(lender(), "2025-03-01"), ...fourInWindow()], TODAY).find((r) => r.card === GEM)!;
  assert.equal(gem.approval.lines[0]!.verified, false);
});

test("a month whose first day is outside the 24-month window and last day inside is uncertain, naming that card", () => {
  const list = [held(PLAIN, "2024-12"), ...fourInWindow()];
  const { approval } = resultFor(list);
  assert.equal(approval.status, "uncertain");
  assert.deepEqual(approval.lines.map((l) => l.text), [`Uncertain: ${FIVE_24_SUMMARY}`]);
  assert.deepEqual(approval.notes, ["Depends on the exact day you opened Other Bank Plain"]);
  assert.deepEqual(approval.decidingCards, ["Other Bank Plain"]);
});

test("a month that only moves the end of a certain block stays blocked and shows the end as a range", () => {
  const list = [held(PLAIN, "2025-03"), ...fourInWindow()];
  const { approval } = resultFor(list);
  assert.equal(approval.status, "blocked");
  assert.deepEqual(approval.lines.map((l) => l.text), [`Blocked until between Mar 1, 2027 and Mar 31, 2027: ${FIVE_24_SUMMARY}`]);
  assert.deepEqual(approval.notes, ["The end date depends on the exact day you opened Other Bank Plain"]);
  assert.deepEqual(approval.decidingCards, ["Other Bank Plain"]);
});

test("a month-only date that changes nothing names no card", () => {
  const list = [held(PLAIN, "2026-05"), held(lender(), "2025-03-01"), ...fourInWindow()];
  const { approval } = resultFor(list);
  assert.equal(approval.status, "blocked");
  assert.deepEqual(approval.decidingCards, []);
  assert.deepEqual(approval.notes, []);
});

test("an account whose reporting is unknown makes the count uncertain", () => {
  const list = [held(lender("business"), "2025-04-01"), ...fourInWindow()];
  const { approval } = resultFor(list);
  assert.equal(approval.status, "uncertain");
  assert.deepEqual(approval.lines.map((l) => l.text), [`Uncertain: ${FIVE_24_SUMMARY}`]);
});

test("a bonus marked not sure is uncertain; no is not blocked; yes with a date blocks until then", () => {
  assert.deepEqual(resultFor([held(GEM, "2025-01-01", { bonus: "unknown" })]).bonus.lines.map((l) => l.text), [`Uncertain: ${GEM_BONUS_SUMMARY}`]);
  assert.equal(resultFor([held(GEM, "2025-01-01", { bonus: "no" })]).bonus.status, "likely");
  assert.deepEqual(resultFor([held(GEM, "2025-01-01", { bonus: "yes", bonusDate: "2025-06-01" })]).bonus.lines.map((l) => l.text), [`Blocked until Jun 1, 2027: ${GEM_BONUS_SUMMARY}`]);
});

test("a bonus month on the window's edge is uncertain, naming the bonus date", () => {
  const { bonus } = resultFor([held(GEM, "2024-06-01", { bonus: "yes", bonusDate: "2024-12" })]);
  assert.equal(bonus.status, "uncertain");
  assert.deepEqual(bonus.notes, ["Depends on the exact day you got the welcome bonus on Test Bank Gem"]);
});

test("two cards with the same name are told apart by when they were opened", () => {
  const list = [held(PLAIN, "2024-12"), held(PLAIN, "2025-06-01"), ...fourInWindow().slice(1)];
  assert.deepEqual(resultFor(list).approval.decidingCards, ["Other Bank Plain (opened Dec 2024)"]);
});

test("only cards open to new applicants are checked, grouped by issuer with blocked and uncertain first", () => {
  const results = cardVerdicts(DATASET, [held(GEM, "2025-01-01", { bonus: "yes", bonusDate: "2025-06-01" })], TODAY);
  assert.deepEqual(results.map((r) => r.card).sort(), [AGATE, GEM, PLAIN].sort());
  const groups = resultGroups(results);
  assert.deepEqual(groups.map((g) => [g.issuerName, g.cards.map((c) => c.name)]), [
    ["Other Bank", ["Other Bank Plain"]],
    ["Test Bank", ["Test Bank Gem", "Test Bank Agate"]],
  ]);
  const gem = results.find((r) => r.card === GEM)!;
  assert.equal(gem.key, "test-bank/gem");
  assert.equal(gem.path, "/cards/test-bank/gem/");
});

test("historyVariants maps each answer to the library's history", () => {
  const list: HeldCard[] = [
    held(GEM, "2025-01-02", { bonus: "yes", bonusDate: "2025-04-05" }),
    held(GEM, "2025-01-03", { bonus: "yes" }),
    held(AGATE, "2025-01-04", { bonus: "unknown", closed: "2026-01-01", authorizedUser: true }),
    held(lender("business"), "2025-01-05", { bonus: "no" }),
  ];
  assert.deepEqual(historyVariants(list, TODAY), [[
    { card: GEM, opened: "2025-01-02", closed: null, bonus_received: "2025-04-05", authorized_user: false },
    { card: GEM, opened: "2025-01-03", closed: null, bonus_received: null, authorized_user: false },
    { card: AGATE, opened: "2025-01-04", closed: "2026-01-01", bonus_received: null, authorized_user: true },
    { card: { issuer: "Another Lender", segment: "business", reports_to_personal_credit: null }, opened: "2025-01-05", closed: null, bonus_received: "none", authorized_user: false },
  ]]);
});

test("historyVariants tries a month-only date at its first and last day", () => {
  const dates = (list: HeldCard[]) => historyVariants(list, TODAY).map((h) => h.map((e) => [e.opened, e.closed, e.bonus_received]));
  assert.deepEqual(dates([held(GEM, "2025-03")]), [[["2025-03-01", null, "none"]], [["2025-03-31", null, "none"]]]);
  assert.deepEqual(dates([held(GEM, "2024-02")]), [[["2024-02-01", null, "none"]], [["2024-02-29", null, "none"]]]);
  assert.deepEqual(dates([held(GEM, "2026-12")]), [[["2026-12-01", null, "none"]], [["2026-12-10", null, "none"]]]);
  assert.deepEqual(dates([held(GEM, "2025-03", { closed: "2025-03" })]), [
    [["2025-03-01", "2025-03-01", "none"]],
    [["2025-03-01", "2025-03-31", "none"]],
    [["2025-03-31", "2025-03-31", "none"]],
  ]);
});

test("historyVariants covers six month-only dates and refuses a seventh", () => {
  const six = ["2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06"].map((m) => held(GEM, m));
  assert.equal(historyVariants(six, TODAY).length, 64);
  assert.throws(() => historyVariants([...six, held(GEM, "2025-07")], TODAY), /6/);
});

test("validateHeld accepts a good list", () => {
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2025-03"), held(lender(), "2026-12"), held(AGATE, "2026-12-10", { closed: "2026-12-10" })], TODAY), []);
});

test("validateHeld reports a date after today", () => {
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2027-01")], TODAY), ["Test Bank Gem: the date opened is after today."]);
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2026-12-11")], TODAY), ["Test Bank Gem: the date opened is after today."]);
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2025-01-01", { closed: "2027-01" })], TODAY), ["Test Bank Gem: the date closed is after today."]);
});

test("validateHeld reports closed before opened, by month when either is a month", () => {
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2025-05", { closed: "2025-04-30" })], TODAY), ["Test Bank Gem: the date closed is before the date opened."]);
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2025-05-10", { closed: "2025-05-09" })], TODAY), ["Test Bank Gem: the date closed is before the date opened."]);
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2025-05-10", { closed: "2025-05" })], TODAY), []);
});

test("validateHeld reports bad formats and impossible dates", () => {
  for (const bad of ["2025-13", "2025-02-30", "March 2025", "", "2025-3"]) {
    assert.deepEqual(validateHeld(DATASET, [held(GEM, bad)], TODAY), ["Test Bank Gem: the date opened isn't a real date. Give a month, and the day if you know it."], bad);
  }
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2025-01-01", { bonus: "yes", bonusDate: "2025-02-31" })], TODAY), ["Test Bank Gem: the bonus date isn't a real date. Give a month, and the day if you know it."]);
});

test("validateHeld reports a bonus date before the card was opened or after today", () => {
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2025-05", { bonus: "yes", bonusDate: "2025-04" })], TODAY), ["Test Bank Gem: the bonus date is before the date opened."]);
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2025-05", { bonus: "yes", bonusDate: "2027-01-01" })], TODAY), ["Test Bank Gem: the bonus date is after today."]);
  assert.deepEqual(validateHeld(DATASET, [held(GEM, "2025-05", { bonus: "no", bonusDate: "junk" })], TODAY), []);
});

test("validateHeld reports an unknown card without echoing its id", () => {
  const messages = validateHeld(DATASET, [held("us/cards/nope/zzz", "2025-01")], TODAY);
  assert.equal(messages.length, 1);
  assert.match(messages[0]!, /isn't one of the cards we track/);
  assert.doesNotMatch(messages[0]!, /nope|zzz/);
  assert.match(validateHeld(DATASET, [held("us/issuers/test-bank", "2025-01")], TODAY)[0]!, /isn't one of the cards we track/);
});

test("validateHeld asks for the bank's name on a card from another bank", () => {
  assert.deepEqual(validateHeld(DATASET, [held({ issuer: "  ", segment: "personal" }, "2025-01")], TODAY), ["A card from another bank needs the bank's name."]);
});

test("validateHeld asks for days past six month-only dates", () => {
  const six = ["2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06"].map((m) => held(GEM, m));
  assert.deepEqual(validateHeld(DATASET, six, TODAY), []);
  assert.deepEqual(validateHeld(DATASET, [...six, held(AGATE, "2025-07", { closed: "2025-08" })], TODAY), [
    "8 of your dates are a month only. Add the day to at least 2 of them, so every case can be checked.",
  ]);
});

test("stored cards round-trip under one versioned key", () => {
  assert.equal(STORAGE_KEY, "op-eligibility-v1");
  const list = [held(GEM, "2025-03", { bonus: "yes", bonusDate: "2025-05" }), held(lender("business"), "2025-04-02", { closed: "2026-01", authorizedUser: true })];
  assert.deepEqual(readStored(writeStored(list)), { cards: list, problem: null });
  assert.deepEqual(JSON.parse(writeStored(list)).version, 1);
});

test("nothing stored is an empty list with no problem", () => {
  assert.deepEqual(readStored(null), { cards: [], problem: null });
});

test("unreadable stored data is ignored and reported", () => {
  for (const text of ["{", "[]", "null", JSON.stringify({ version: 2, cards: [] }), JSON.stringify({ version: 1, cards: "x" })]) {
    const { cards, problem } = readStored(text);
    assert.deepEqual(cards, [], text);
    assert.match(problem ?? "", /couldn't be read/, text);
  }
});

test("stored entries that don't parse are dropped and counted", () => {
  const good = held(GEM, "2025-03");
  const text = JSON.stringify({ version: 1, cards: [good, { card: GEM }, { ...good, bonus: "maybe" }, { ...good, card: { issuer: "X", segment: "corporate" } }] });
  assert.deepEqual(readStored(text), { cards: [good], problem: "3 of your saved cards couldn't be read and were left out." });
});

test("resolveFocus finds an open card by issuer and slug", () => {
  assert.deepEqual(resolveFocus(DATASET, "test-bank/gem", TODAY), { card: GEM, name: "Test Bank Gem" });
  assert.equal(resolveFocus(DATASET, undefined, TODAY), null);
});

test("resolveFocus explains an unknown or closed card without echoing the input", () => {
  for (const value of ["nope/zzz", "", "test-bank", "../../x", "test-bank/five-24"]) {
    const result = resolveFocus(DATASET, value, TODAY) as { message: string };
    assert.match(result.message, /isn't one of the cards we track/, value);
    if (value !== "") assert.ok(!result.message.includes(value), value);
  }
  assert.deepEqual(resolveFocus(DATASET, "test-bank/old", TODAY), { message: "Test Bank Old isn't open to new applicants, so there's nothing to check." });
});

const REAL = (() => {
  let cached: Dataset | null = null;
  return () => (cached ??= loadDataset(join(REPO_ROOT, "data")).dataset);
})();

test("real data: five personal cards opened in the last 24 months block a Chase card's approval", () => {
  const dataset = REAL();
  const five = ["2025-01-15", "2025-05-01", "2025-09-01", "2026-02-01", "2026-06-01"].map((d) => held({ issuer: "Another Lender", segment: "personal" }, d));
  const sapphire = cardVerdicts(dataset, five, TODAY).find((r) => r.card === "us/cards/chase/sapphire-preferred");
  assert.ok(sapphire);
  assert.equal(sapphire.approval.status, "blocked");
  const summary = (stateOf(dataset.entities.get("us/rules/chase/five-24")!, { asOf: TODAY }) as { summary: { en: string } }).summary.en;
  assert.ok(sapphire.approval.lines.some((l) => l.rule === "us/rules/chase/five-24" && l.text === `Blocked until Jan 15, 2027: ${summary}`), JSON.stringify(sapphire.approval.lines));
});

test("real data: with full dates, every verdict matches the library run directly", () => {
  const dataset = REAL();
  const list: HeldCard[] = [
    held("us/cards/chase/sapphire-preferred", "2025-02-03", { bonus: "yes", bonusDate: "2025-05-01" }),
    held("us/cards/amex/gold", "2025-08-09", { bonus: "unknown" }),
    held("us/cards/citi/strata-premier", "2024-11-20", { closed: "2026-03-01" }),
    held({ issuer: "Discover", segment: "personal" }, "2026-04-04"),
    held({ issuer: "us/issuers/chase", segment: "business" }, "2026-07-01", { bonus: "no" }),
  ];
  const [history] = historyVariants(list, TODAY);
  const results = cardVerdicts(dataset, list, TODAY);
  assert.ok(results.length > 50);
  for (const result of results) {
    const direct = eligibility(dataset, result.card, history!, { asOf: TODAY });
    for (const effect of ["approval", "bonus"] as const) {
      assert.equal(result[effect].status, direct[effect].status, `${result.card} ${effect}`);
      assert.deepEqual(result[effect].lines.map((l) => l.rule), direct[effect].reasons.map((r) => r.rule), `${result.card} ${effect}`);
    }
  }
});

test("real data: no visitor-facing text carries an entity id", () => {
  const dataset = REAL();
  const list = [held("us/cards/chase/sapphire-preferred", "2024-12"), held({ issuer: "Discover", segment: "personal" }, "2026-04")];
  for (const result of cardVerdicts(dataset, list, TODAY)) {
    for (const text of [result.name, result.issuerName, ...[result.approval, result.bonus].flatMap((v) => [...v.lines.map((l) => l.text), ...v.notes, ...v.decidingCards])]) {
      assert.doesNotMatch(text, /\b(us|global)\/[a-z-]+\//, text);
    }
  }
});

test("joinDate puts an optional day on a month", () => {
  assert.equal(joinDate("2025-03", ""), "2025-03");
  assert.equal(joinDate(" 2025-03 ", "7"), "2025-03-07");
  assert.equal(joinDate("2025-03", "17"), "2025-03-17");
  assert.equal(joinDate("", ""), "");
});

test("splitDate gives back the month and the day without its zero", () => {
  assert.deepEqual(splitDate("2025-03-07"), { month: "2025-03", day: "7" });
  assert.deepEqual(splitDate("2025-03"), { month: "2025-03", day: "" });
  assert.deepEqual(splitDate("junk"), { month: "junk", day: "" });
});

test("heldLabels names tracked cards, other banks' cards and unknown cards", () => {
  const list = [held(GEM, "2025-01"), held({ issuer: "us/issuers/other-bank", segment: "business" }, "2025-01"), held({ issuer: "other bank", segment: "personal" }, "2025-01"), held("us/cards/nope/zzz", "2025-01")];
  assert.deepEqual(heldLabels(DATASET, list, TODAY), ["Test Bank Gem", "your Other Bank business card", "your Other Bank personal card", "an unknown card"]);
});

test("heldSummary says when, the bonus and authorized use in words", () => {
  assert.equal(heldSummary(held(GEM, "2025-03")), "Opened Mar 2025 · no bonus");
  assert.equal(heldSummary(held(GEM, "2025-03-07", { closed: "2026-01", bonus: "yes", bonusDate: "2025-05-02", authorizedUser: true })), "Opened Mar 7, 2025 · closed Jan 2026 · bonus received May 2, 2025 · authorized user");
  assert.equal(heldSummary(held(GEM, "2025-03", { bonus: "yes" })), "Opened Mar 2025 · bonus received");
  assert.equal(heldSummary(held(GEM, "2025-03", { bonus: "unknown" })), "Opened Mar 2025 · not sure about the bonus");
  assert.equal(heldSummary(held(GEM, "")), "Opened (no date) · no bonus");
});

test("the card picker lists every card we track by issuer, marking those not open to new applicants", () => {
  assert.deepEqual(cardOptions(DATASET, TODAY), [
    { issuer: "Other Bank", options: [{ value: PLAIN, label: "Other Bank Plain" }] },
    { issuer: "Test Bank", options: [{ value: AGATE, label: "Test Bank Agate" }, { value: GEM, label: "Test Bank Gem" }, { value: OLD, label: "Test Bank Old (not open to new applicants)" }] },
  ]);
});

test("the bank picker lists the issuers we track by name", () => {
  assert.deepEqual(issuerOptions(DATASET, TODAY), [{ value: "us/issuers/other-bank", label: "Other Bank" }, { value: "us/issuers/test-bank", label: "Test Bank" }]);
});

test("a month-only opened date runs only to a closed or bonus date in the same month", () => {
  const opened = (list: HeldCard[]) => historyVariants(list, TODAY).map((h) => [h[0]!.opened, h[0]!.closed, h[0]!.bonus_received]);
  assert.deepEqual(opened([held(PLAIN, "2024-12", { closed: "2024-12-20" })]), [["2024-12-01", "2024-12-20", "none"], ["2024-12-20", "2024-12-20", "none"]]);
  assert.deepEqual(opened([held(PLAIN, "2024-12", { bonus: "yes", bonusDate: "2024-12-20" })]), [["2024-12-01", null, "2024-12-20"], ["2024-12-20", null, "2024-12-20"]]);
});

test("a month-only closed or bonus date starts no earlier than a full opened date in the same month", () => {
  const dates = (list: HeldCard[]) => historyVariants(list, TODAY).map((h) => [h[0]!.opened, h[0]!.closed, h[0]!.bonus_received]);
  assert.deepEqual(dates([held(PLAIN, "2024-12-05", { closed: "2024-12" })]), [["2024-12-05", "2024-12-05", "none"], ["2024-12-05", "2024-12-31", "none"]]);
  assert.deepEqual(dates([held(PLAIN, "2024-12-05", { bonus: "yes", bonusDate: "2024-12" })]), [["2024-12-05", null, "2024-12-05"], ["2024-12-05", null, "2024-12-31"]]);
  assert.deepEqual(dates([held(PLAIN, "2024-12-31", { closed: "2024-12" })]), [["2024-12-31", "2024-12-31", "none"]]);
});

test("opened in a month and closed later that month is uncertain on the window's edge", () => {
  const { approval } = resultFor([held(PLAIN, "2024-12", { closed: "2024-12-20" }), ...fourInWindow()]);
  assert.equal(approval.status, "uncertain");
  assert.deepEqual(approval.decidingCards, ["Other Bank Plain"]);
});

test("a bonus month after a full opened date in that month is uncertain on the window's edge, not blocked", () => {
  const { bonus } = resultFor([held(GEM, "2024-12-05", { bonus: "yes", bonusDate: "2024-12" })]);
  assert.equal(bonus.status, "uncertain");
  assert.deepEqual(bonus.notes, ["Depends on the exact day you got the welcome bonus on Test Bank Gem"]);
});

test("month-only dates that can only be one day don't count toward the six", () => {
  const six = ["2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06"].map((m) => held(GEM, m));
  assert.deepEqual(validateHeld(DATASET, [...six, held(AGATE, "2024-12", { closed: "2024-12-01" })], TODAY), []);
  assert.equal(historyVariants([...six, held(AGATE, "2024-12", { closed: "2024-12-01" })], TODAY).length, 64);
});

test("a rule that blocks on only some possible days is worded as a block when every day is blocked", () => {
  const { approval } = resultFor([held(lender(), "2025-03-01"), ...fourInWindow(), held(PLAIN, "2026-11")]);
  assert.equal(approval.status, "blocked");
  assert.deepEqual(approval.lines.map((l) => l.text), [
    `Blocked until Jun 1, 2027: ${FIVE_24_SUMMARY}`,
    `Blocked on some of the possible days: ${ONE_30_SUMMARY}`,
  ]);
  assert.deepEqual(approval.notes, ["Which rules apply depends on the exact day you opened Other Bank Plain"]);
});

test("resultSummary counts cards by their worse verdict", () => {
  const results = cardVerdicts(DATASET, [held(GEM, "2025-01-01", { bonus: "yes", bonusDate: "2025-06-01" }), held(lender("business"), "2025-04-01")], TODAY);
  assert.equal(resultSummary(results), "Of 3 cards open to new applicants: 1 blocked, 0 uncertain, 2 with no published block.");
});

test("a typed bank name close to a bank we track is matched for a warning", () => {
  assert.equal(typedBankMatch(DATASET, "Other Bank Inc.", TODAY), "Other Bank");
  assert.equal(typedBankMatch(DATASET, "Another Lender", TODAY), null);
  assert.equal(typedBankMatch(DATASET, "Other Bank", TODAY), null);
  assert.equal(typedBankMatch(DATASET, "us/issuers/other-bank", TODAY), null);
  assert.equal(typedBankMatch(DATASET, "o", TODAY), null);
});

test("bankWarnings asks the visitor to pick a tracked bank from the list, once per bank", () => {
  const list = [held({ issuer: "Other Bank Inc.", segment: "personal" }, "2025-01"), held({ issuer: "other bank card", segment: "business" }, "2025-02"), held(lender(), "2025-03")];
  assert.deepEqual(bankWarnings(DATASET, list, TODAY), [
    "A bank you typed looks like Other Bank. If the card is from Other Bank, choose Other Bank in the bank list, so its own rules count the card.",
  ]);
});

test("real data: typed names for tracked banks are matched, others aren't", () => {
  const dataset = REAL();
  assert.equal(typedBankMatch(dataset, "Chase Bank", TODAY), "Chase");
  assert.equal(typedBankMatch(dataset, "Citibank", TODAY), "Citi");
  assert.equal(typedBankMatch(dataset, "US Bank", TODAY), "U.S. Bank");
  assert.equal(typedBankMatch(dataset, "Column", TODAY), "Column N.A.");
  assert.equal(typedBankMatch(dataset, "Discover", TODAY), null);
  assert.equal(typedBankMatch(dataset, "Citizens Bank", TODAY), null);
  assert.equal(typedBankMatch(dataset, "Credit One Bank", TODAY), null);
  assert.equal(typedBankMatch(dataset, "American Express", TODAY), null);
});

test("real data: opened in Dec 2024 and closed Dec 20 makes a Chase card's approval uncertain", () => {
  const dataset = REAL();
  const four = ["2025-06-01", "2025-09-01", "2026-01-01", "2026-03-01"].map((d) => held(lender(), d));
  for (const edge of [held(lender(), "2024-12", { closed: "2024-12-20" }), held(lender(), "2024-12", { bonus: "yes", bonusDate: "2024-12-20" })]) {
    const sapphire = cardVerdicts(dataset, [edge, ...four], TODAY).find((r) => r.card === "us/cards/chase/sapphire-preferred")!;
    assert.equal(sapphire.approval.status, "uncertain", JSON.stringify(edge));
    assert.deepEqual(sapphire.approval.decidingCards, ["your Another Lender personal card (opened Dec 2024)"]);
  }
});

test("real data: every run of the shortcut equals eligibility() on the whole dataset, reason for reason", () => {
  const dataset = REAL();
  const histories: HeldCard[][] = [
    [held("us/cards/chase/sapphire-preferred", "2025-02-03", { bonus: "yes", bonusDate: "2025-05-01" }), held("us/cards/amex/gold", "2025-08-09", { bonus: "unknown" })],
    [held("us/cards/citi/strata-premier", "2024-12", { closed: "2026-03-01" }), held({ issuer: "Discover", segment: "personal" }, "2026-04"), held("us/cards/amex/platinum", "2026-11-20", { bonus: "yes", bonusDate: "2026-12" })],
    [held("us/cards/capital-one/venture-x", "2022-12-15", { bonus: "yes", bonusDate: "2023-03-01" }), held({ issuer: "us/issuers/chase", segment: "business" }, "2026-07-01", { bonus: "no", authorizedUser: true }), held("us/cards/chase/world-of-hyatt", "2025-05", { closed: "2026-02" })],
  ];
  for (const list of histories) {
    const variants: HistoryEntry[][] = historyVariants(list, TODAY);
    for (const { card, runs } of variantRuns(dataset, list, TODAY)) {
      assert.equal(runs.length, variants.length);
      runs.forEach((run, i) => assert.deepEqual(run, eligibility(dataset, card, variants[i]!, { asOf: TODAY }), `${card} variant ${i}`));
    }
  }
});
