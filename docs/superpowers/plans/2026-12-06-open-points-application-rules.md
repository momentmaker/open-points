# Issuer Application Rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add issuer application rules as a dated, sourced `rule` record kind, and a reference `eligibility()` evaluator that applies a card's rules to a person's card history on a date.

**Architecture:** `rule` is a new timeline kind (folder `rules`), validated by its own schemas and reference checks like every other kind. The evaluator lives in `src/rules.ts`, reads rules and cards through `stateOf(..., { asOf })`, and returns approval and bonus verdicts with reasons. Cards gain a `card_type` field (credit / charge) that one rule type needs. Rules themselves are researched and written by hand, one PR per issuer, after the code lands.

**Tech Stack:** TypeScript ESM, `tsx`, `node:test`, ajv 2020 JSON Schemas, the existing `src/` library.

**Spec:** `docs/superpowers/specs/2026-12-06-open-points-application-rules-design.md` (parent: `docs/superpowers/specs/2026-11-29-open-points-v1-design.md`)

## Global Constraints

- Data files are written with `formatJson` from `src/canonical.ts`; ids are their paths (`us/rules/<issuer-slug>/<rule-slug>`).
- `null` means unknown; `"none"` means known to be absent. The history's `bonus_received` follows this: a date, `"none"` (never received), or `null` (unknown).
- Rules are timelines: `initial` plus dated `events`; verification is `isVerifiedAsOf(timeline, date, "new")`.
- No new dependencies. Tests use `node:test` and the helpers in `src/test-fixtures.ts`.
- `npm test`, `npm run typecheck` and `npm run validate` pass after every task.
- Never run the backfill, leads, partners or watcher scripts against real pages or the API while implementing Tasks 1–6.

**Spec refinements adopted here (the spec is updated in Task 2 to match):**
- The limit parameter of `new-account-limit` and `holding-limit` is `max_existing`: the most qualifying accounts a person can already have and still be approved. Chase 5/24 is `max_existing: 4`; Capital One one-per-six-months is `max_existing: 0`; Amex 2/90 is `max_existing: 1`; Capital One's two personal cards is `max_existing: 1`. A rule blocks when the count is greater than `max_existing`.
- `bonus_received` is `"YYYY-MM-DD" | "none" | null`.

## Review Focus

1. **An account exactly on a window edge** (opened 24 months to the day before `asOf`): it no longer counts, and `until` is that day. Test in Task 4.
2. **A history entry for a card outside the dataset with `reports_to_personal_credit: null`** under a rule that counts only personal-reporting accounts: the verdict is `uncertain` with a reason, never a crash. Test in Task 4.
3. **A rule that starts after `asOf`** (its `initial.effective` is later): it doesn't apply. Test in Task 5.
4. **A closed account inside the window**: it still counts toward `new-account-limit` (5/24 counts opened accounts, open or closed) but not toward `holding-limit`. Test in Task 4.
5. **A history entry naming a card id that isn't in the dataset, or an unknown candidate card**: a clear error naming the id. Test in Task 4.

---

### Task 1: `card_type` on cards

**Files:**
- Modify: `schema/v0/card.state.schema.json`
- Modify: `pipelines/backfill/assemble.ts` (`baseState`)
- Modify: `src/test-fixtures.ts` (`cardState`), `pipelines/watch/fixtures.ts`, any other fixture that builds a full card state (find with `grep -rln "requires_local_credit_history" src pipelines`)
- Modify: every file under `data/*/cards/**` (migration)
- Test: `src/schema.test.ts`, `pipelines/backfill/assemble.test.ts`

**Interfaces:**
- Produces: card state field `card_type: "credit" | "charge" | null`, required.

- [ ] **Step 1: Write the failing tests**

In `src/schema.test.ts`, next to the existing card-state tests (reuse its validator and `cardState` import):

```ts
test("a card state needs card_type, which is credit, charge or null", () => {
  const schemas = createSchemaValidator();
  const { card_type: _omit, ...withoutType } = cardState();
  assert.notDeepEqual(schemas.validateState("card", withoutType), []);
  for (const value of ["credit", "charge", null]) assert.deepEqual(schemas.validateState("card", { ...cardState(), card_type: value }), []);
  assert.notDeepEqual(schemas.validateState("card", { ...cardState(), card_type: "debit" }), []);
});
```

In `pipelines/backfill/assemble.test.ts`:

```ts
test("a target without card_type starts with card_type unknown", () => {
  assert.equal(baseState({ card: "X", urls: ["https://x"], static: { name: { en: "X" } } }).card_type, null);
});

test("a target's card_type is kept", () => {
  assert.equal(baseState({ card: "X", urls: ["https://x"], static: { name: { en: "X" }, card_type: "charge" } }).card_type, "charge");
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx tsx --test src/schema.test.ts pipelines/backfill/assemble.test.ts`
Expected: FAIL (`card_type` isn't in the schema; `baseState` has no `card_type`).

- [ ] **Step 3: Implement**

`schema/v0/card.state.schema.json`: add `"card_type"` to `required` and to `properties`:

```json
"card_type": { "enum": ["credit", "charge", null] },
```

`pipelines/backfill/assemble.ts` `baseState`: put `card_type: null` before `...target.static` so a target can set it:

```ts
return {
  card_type: null,
  ...target.static,
  // existing fields unchanged
};
```

(Read `baseState` first and keep its existing shape; only add the default.)

`src/test-fixtures.ts` `cardState`: add `card_type: "credit",`. Add `card_type: null` (or `"credit"`) to every other fixture that builds a full card state.

- [ ] **Step 4: Migrate the data**

Write a one-off script in the session scratchpad (not committed) that walks `data/*/cards/**/*.json` and, for each file, sets `initial.state.card_type = null` and adds `card_type: null` to any event change whose `path` is `""` or `/` (whole-state replacement; there are none today, so assert that and fail loudly if one is found). Write each file with `formatJson`. Run it.

- [ ] **Step 5: Run everything**

Run: `npm test && npm run typecheck && npm run validate`
Expected: all pass; "All data is valid."

- [ ] **Step 6: Commit**

```bash
git add schema/v0/card.state.schema.json pipelines src data
git commit -m "feat(schema): record whether a card is a credit or charge card

Amex counts credit and charge cards separately in its holding limit, so
application rules need to know which a card is. Every card starts with
card_type null (unknown)."
```

---

### Task 2: The `rule` kind and its schemas

**Files:**
- Create: `schema/v0/rule.schema.json`, `schema/v0/rule.state.schema.json`
- Modify: `src/kinds.ts`, `src/schema.ts`
- Modify: `src/test-fixtures.ts` (add `ruleState`)
- Modify: `docs/superpowers/specs/2026-12-06-open-points-application-rules-design.md` (the two refinements in Global Constraints), `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§3 layout folder list and §4.4: a `rule` entry and `card_type`)
- Test: `src/schema.test.ts`, `src/validate.test.ts`

**Interfaces:**
- Consumes: `card_type` (Task 1).
- Produces: kind `"rule"`, folder `rules`, in `TIMELINE_KINDS`; `ruleState(overrides)` fixture returning a valid `new-account-limit` rule state for issuer `us/issuers/test-bank`.

- [ ] **Step 1: Write the failing tests**

`src/test-fixtures.ts`, add:

```ts
export function ruleState(overrides: Record<string, unknown> = {}) {
  return {
    issuer: "us/issuers/test-bank",
    effect: "no-approval",
    applies_to: { issuer: true },
    type: "new-account-limit",
    params: {
      max_existing: 4,
      window: { months: 24 },
      counts: { issuers: "all", segments: ["personal", "business"], reports_to_personal_credit: true, authorized_user: true },
    },
    summary: { en: "Applications are usually denied with 5 or more new personal accounts in 24 months." },
    status: "active",
    ...overrides,
  };
}
```

`src/schema.test.ts`:

```ts
test("each rule type validates with its own parameters", () => {
  const schemas = createSchemaValidator();
  const cases = [
    ruleState(),
    ruleState({ type: "holding-limit", params: { max_existing: 1, counts: { segments: ["personal"], card_types: null } } }),
    ruleState({ effect: "no-bonus", type: "bonus-lookback", params: { lookback: "lifetime", trigger: "held", on: "this-card" } }),
    ruleState({ effect: "no-bonus", type: "bonus-lookback", params: { lookback: { months: 48 }, trigger: "bonus-received", on: { family: "sapphire" } } }),
    ruleState({ type: "exclusive-holding", params: { while_holding: { cards: ["us/cards/test-bank/test-card"] } } }),
    ruleState({ type: "discretionary", params: {} }),
    ruleState({ applies_to: { family: "sapphire" } }),
    ruleState({ applies_to: { cards: ["us/cards/test-bank/test-card"] } }),
  ];
  for (const state of cases) assert.deepEqual(schemas.validateState("rule", state), [], JSON.stringify(state));
});

test("a rule's parameters must match its type", () => {
  const schemas = createSchemaValidator();
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ type: "holding-limit" })), []);
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ type: "bonus-lookback", params: { lookback: "forever", trigger: "held", on: "this-card" } })), []);
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ effect: "maybe" })), []);
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ params: { ...ruleState().params, max_existing: -1 } })), []);
});
```

`src/validate.test.ts` (use its existing `smallWorld`/`writeData` pattern):

```ts
test("a rule file in data/us/rules/ is loaded and validated like other timelines", () => {
  const world = smallWorld();
  world["us/rules/test-bank/five-24"] = timeline("rule", "us/rules/test-bank/five-24", ruleState());
  assert.deepEqual(validate(writeData(world)), []);
  world["us/rules/test-bank/five-24"] = timeline("rule", "us/rules/test-bank/five-24", ruleState({ effect: "maybe" }));
  assert.match(validate(writeData(world)).map((i) => i.message).join("\n"), /effect/);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/schema.test.ts src/validate.test.ts`
Expected: FAIL ("Schema rule… not found" / unknown kind).

- [ ] **Step 3: Write the schemas**

`schema/v0/rule.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/rule.schema.json",
  "$ref": "timeline.schema.json",
  "properties": {
    "$schema": { "const": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/rule.schema.json" },
    "initial": { "properties": { "state": { "$ref": "rule.state.schema.json" } } }
  }
}
```

`schema/v0/rule.state.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/rule.state.schema.json",
  "type": "object",
  "required": ["issuer", "effect", "applies_to", "type", "params", "summary", "status"],
  "properties": {
    "issuer": { "$ref": "common.schema.json#/$defs/id" },
    "effect": { "enum": ["no-approval", "no-bonus"] },
    "applies_to": { "$ref": "#/$defs/cardSet" },
    "type": { "enum": ["new-account-limit", "holding-limit", "bonus-lookback", "exclusive-holding", "discretionary"] },
    "params": { "type": "object" },
    "summary": { "$ref": "common.schema.json#/$defs/localizedName" },
    "status": { "enum": ["active", "ended"] }
  },
  "additionalProperties": false,
  "allOf": [
    { "if": { "properties": { "type": { "const": "new-account-limit" } } }, "then": { "properties": { "params": { "$ref": "#/$defs/newAccountLimit" } } } },
    { "if": { "properties": { "type": { "const": "holding-limit" } } }, "then": { "properties": { "params": { "$ref": "#/$defs/holdingLimit" } } } },
    { "if": { "properties": { "type": { "const": "bonus-lookback" } } }, "then": { "properties": { "params": { "$ref": "#/$defs/bonusLookback" } } } },
    { "if": { "properties": { "type": { "const": "exclusive-holding" } } }, "then": { "properties": { "params": { "$ref": "#/$defs/exclusiveHolding" } } } },
    { "if": { "properties": { "type": { "const": "discretionary" } } }, "then": { "properties": { "params": { "type": "object", "maxProperties": 0 } } } }
  ],
  "$defs": {
    "cardList": { "type": "array", "minItems": 1, "items": { "$ref": "common.schema.json#/$defs/id" } },
    "cardSet": {
      "oneOf": [
        { "type": "object", "required": ["issuer"], "properties": { "issuer": { "const": true } }, "additionalProperties": false },
        { "type": "object", "required": ["family"], "properties": { "family": { "$ref": "common.schema.json#/$defs/slug" } }, "additionalProperties": false },
        { "type": "object", "required": ["cards"], "properties": { "cards": { "$ref": "#/$defs/cardList" } }, "additionalProperties": false }
      ]
    },
    "window": {
      "oneOf": [
        { "type": "object", "required": ["months"], "properties": { "months": { "type": "integer", "minimum": 1 } }, "additionalProperties": false },
        { "type": "object", "required": ["days"], "properties": { "days": { "type": "integer", "minimum": 1 } }, "additionalProperties": false }
      ]
    },
    "segments": { "type": "array", "minItems": 1, "items": { "enum": ["personal", "business", "corporate"] } },
    "newAccountLimit": {
      "type": "object",
      "required": ["max_existing", "window", "counts"],
      "properties": {
        "max_existing": { "type": "integer", "minimum": 0 },
        "window": { "$ref": "#/$defs/window" },
        "counts": {
          "type": "object",
          "required": ["issuers", "segments", "reports_to_personal_credit", "authorized_user"],
          "properties": {
            "issuers": { "enum": ["all", "same"] },
            "segments": { "$ref": "#/$defs/segments" },
            "reports_to_personal_credit": { "enum": [true, null] },
            "authorized_user": { "type": "boolean" }
          },
          "additionalProperties": false
        }
      },
      "additionalProperties": false
    },
    "holdingLimit": {
      "type": "object",
      "required": ["max_existing", "counts"],
      "properties": {
        "max_existing": { "type": "integer", "minimum": 0 },
        "counts": {
          "type": "object",
          "required": ["segments", "card_types"],
          "properties": {
            "segments": { "$ref": "#/$defs/segments" },
            "card_types": { "anyOf": [{ "type": "array", "minItems": 1, "items": { "enum": ["credit", "charge"] } }, { "type": "null" }] }
          },
          "additionalProperties": false
        }
      },
      "additionalProperties": false
    },
    "bonusLookback": {
      "type": "object",
      "required": ["lookback", "trigger", "on"],
      "properties": {
        "lookback": { "anyOf": [{ "$ref": "#/$defs/window" }, { "const": "lifetime" }] },
        "trigger": { "enum": ["bonus-received", "opened", "held"] },
        "on": { "anyOf": [{ "const": "this-card" }, { "$ref": "#/$defs/cardSet" }] }
      },
      "additionalProperties": false
    },
    "exclusiveHolding": {
      "type": "object",
      "required": ["while_holding"],
      "properties": { "while_holding": { "$ref": "#/$defs/cardSet" } },
      "additionalProperties": false
    }
  }
}
```

(`bonus-lookback`'s `on` reuses `cardSet`, so `{ "issuer": true }` is allowed too; the evaluator treats it as every card of the rule's issuer.)

- [ ] **Step 4: Register the kind**

`src/kinds.ts`: add `"rule"` to the `Kind` union, `rules: "rule"` to `KIND_BY_FOLDER`, and `"rule"` to `TIMELINE_KINDS`.
`src/schema.ts`: add `rule: "rule.schema.json"` to `FILE_SCHEMA` and `rule: "rule.state.schema.json"` to `STATE_SCHEMA`.
`src/checks.ts` `refsOf`: add an empty `case "rule": break;` for now (Task 3 fills it) so the switch stays exhaustive.

- [ ] **Step 5: Update the specs**

In the application-rules spec, rename `max` to `max_existing` everywhere and add its definition (from Global Constraints) under §3.1; change §4.1 so `bonus_received` is `"YYYY-MM-DD" | "none" | null` with "none" = never received and null = unknown. In the v1 spec, add `rules/` to the §3 folder list and a §4.4 bullet: "**rule**: an issuer's application or bonus rule; see `2026-12-06-open-points-application-rules-design.md`", and add `card_type` to the card fields.

- [ ] **Step 6: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`
Expected: all pass.

```bash
git add schema/v0/rule.schema.json schema/v0/rule.state.schema.json src docs
git commit -m "feat(schema): add the rule kind for issuer application rules

Rules are timelines with five computable types (new-account limits,
holding limits, bonus lookbacks, exclusive holdings, discretionary),
each with its own parameter schema."
```

---

### Task 3: Reference checks for rules

**Files:**
- Modify: `src/checks.ts`
- Test: `src/checks.test.ts`

**Interfaces:**
- Consumes: kind `"rule"` (Task 2), `ruleState` fixture.
- Produces: `checkReferences` reports a rule's unknown issuer or card ids, and `checkRuleCards(dataset): Issue[]` reports `applies_to` / `while_holding` cards that belong to another issuer. `validate()` calls it.

- [ ] **Step 1: Write the failing tests**

```ts
test("a rule's issuer and card ids must exist", () => {
  const world = smallWorld();
  world["us/rules/test-bank/r"] = timeline("rule", "us/rules/test-bank/r", ruleState({ issuer: "us/issuers/nope", applies_to: { cards: ["us/cards/test-bank/nope"] } }));
  const text = messages(checkReferences(load(world)));
  assert.match(text, /issuer → "us\/issuers\/nope": no such issuer/);
  assert.match(text, /applies_to\.cards\[0\] → "us\/cards\/test-bank\/nope": no such card/);
});

test("a rule applies only to its own issuer's cards, but a bonus lookback may name other issuers' cards", () => {
  const world = smallWorld();
  world["us/issuers/other-bank"] = timeline("issuer", "us/issuers/other-bank", issuerState({ name: { en: "Other" } }));
  world["us/cards/other-bank/other-card"] = timeline("card", "us/cards/other-bank/other-card", cardState({ issuer: "us/issuers/other-bank" }));
  world["us/rules/test-bank/wrong"] = timeline("rule", "us/rules/test-bank/wrong", ruleState({ applies_to: { cards: ["us/cards/other-bank/other-card"] } }));
  world["us/rules/test-bank/cross"] = timeline("rule", "us/rules/test-bank/cross", ruleState({
    effect: "no-bonus", type: "bonus-lookback", applies_to: { cards: ["us/cards/test-bank/test-card"] },
    params: { lookback: { months: 24 }, trigger: "bonus-received", on: { cards: ["us/cards/other-bank/other-card"] } },
  }));
  const text = messages(checkRuleCards(load(world)));
  assert.match(text, /us\/rules\/test-bank\/wrong.*applies_to.*us\/cards\/other-bank\/other-card.*us\/issuers\/other-bank/);
  assert.doesNotMatch(text, /cross/);
});
```

(Import `checkRuleCards`, `issuerState`, `ruleState`, `cardState`, `timeline` as needed.)

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/checks.test.ts`
Expected: FAIL (`checkRuleCards` not exported; no rule refs).

- [ ] **Step 3: Implement**

In `refsOf`, replace the empty rule case:

```ts
case "rule": {
  add("issuer", state.issuer, "issuer");
  const cardsIn = (field: string, set: unknown) => {
    const cards = (set as { cards?: unknown })?.cards;
    if (Array.isArray(cards)) cards.forEach((card, i) => add(`${field}.cards[${i}]`, card, "card"));
  };
  cardsIn("applies_to", state.applies_to);
  const params = (state.params ?? {}) as { on?: unknown; while_holding?: unknown };
  cardsIn("params.on", params.on);
  cardsIn("params.while_holding", params.while_holding);
  break;
}
```

Add and export:

```ts
export function checkRuleCards(dataset: Dataset): Issue[] {
  const issues: Issue[] = [];
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "rule") continue;
    for (const state of statesOf(entity)) {
      const issuer = state.issuer as string;
      const cards = [
        ...(((state.applies_to as { cards?: string[] }).cards ?? []).map((id) => ["applies_to", id] as const)),
        ...((((state.params ?? {}) as { while_holding?: { cards?: string[] } }).while_holding?.cards ?? []).map((id) => ["params.while_holding", id] as const)),
      ];
      for (const [field, id] of cards) {
        const card = dataset.entities.get(id);
        const cardIssuer = card ? (stateOf(card) as { issuer?: string } | null)?.issuer : undefined;
        if (cardIssuer && cardIssuer !== issuer) {
          issues.push({ file: entity.file, message: `${entity.id}: ${field} names ${id}, a card of ${cardIssuer}, but the rule is ${issuer}'s` });
        }
      }
    }
  }
  return issues;
}
```

(Import `stateOf` from `./dataset.js`.) In `src/validate.ts`, call `checkRuleCards(dataset)` alongside the other checks.

- [ ] **Step 4: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add src
git commit -m "feat(checks): rules must name existing issuers and cards, and govern only their issuer's cards"
```

---

### Task 4: The evaluator: core, account limits and exclusive holding

**Files:**
- Create: `src/rules.ts`
- Test: `src/rules.test.ts`

**Interfaces:**
- Consumes: `Dataset`, `stateOf` (`src/dataset.ts`); `isVerifiedAsOf`, `Timeline` (`src/replay.ts`); `ruleState`, `cardState`, `issuerState`, `timeline`, `smallWorld`, `writeData` fixtures.
- Produces (exported from `src/rules.ts`):

```ts
export interface HistoryEntry {
  card: string | { issuer: string; segment: "personal" | "business" | "corporate"; reports_to_personal_credit: boolean | null };
  opened: string;
  closed: string | null;
  bonus_received: string | "none" | null;
  authorized_user: boolean;
}
export type Status = "likely" | "blocked" | "uncertain";
export interface Reason { rule: string; status: "blocked" | "uncertain"; until: string | null; verified: boolean; summary: string; }
export interface Verdict { status: Status; reasons: Reason[]; }
export interface Eligibility { approval: Verdict; bonus: Verdict; }
export function eligibility(dataset: Dataset, cardId: string, history: HistoryEntry[], opts?: { asOf?: string }): Eligibility;
export function addWindow(date: string, window: { months: number } | { days: number }): string;
```

- [ ] **Step 1: Write the failing tests**

`src/rules.test.ts`. A world helper builds two issuers, cards, and named rules:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDataset } from "./dataset.js";
import { addWindow, eligibility, type HistoryEntry } from "./rules.js";
import { cardState, issuerState, ruleState, smallWorld, source, timeline, writeData } from "./test-fixtures.js";

const ASOF = "2026-06-15";
const CARD = "us/cards/test-bank/test-card";
const SIBLING = "us/cards/test-bank/sibling-card";
const OTHER = "us/cards/other-bank/other-card";

function world(rules: Record<string, Record<string, unknown>>) {
  const w = smallWorld();
  w["us/issuers/other-bank"] = timeline("issuer", "us/issuers/other-bank", issuerState({ name: { en: "Other Bank" } }));
  w[SIBLING] = timeline("card", SIBLING, cardState({ name: { en: "Sibling" }, family: "gems" }));
  w[OTHER] = timeline("card", OTHER, cardState({ name: { en: "Other" }, issuer: "us/issuers/other-bank" }));
  for (const [slug, state] of Object.entries(rules)) w[`us/rules/test-bank/${slug}`] = timeline("rule", `us/rules/test-bank/${slug}`, state);
  return loadDataset(writeData(w)).dataset;
}
const opened = (card: HistoryEntry["card"], date: string, extra: Partial<HistoryEntry> = {}): HistoryEntry =>
  ({ card, opened: date, closed: null, bonus_received: "none", authorized_user: false, ...extra });

test("addWindow adds months and clamps to the month's end", () => {
  assert.equal(addWindow("2024-01-31", { months: 1 }), "2024-02-29");
  assert.equal(addWindow("2024-06-15", { months: 24 }), "2026-06-15");
  assert.equal(addWindow("2026-06-15", { days: 90 }), "2026-09-13");
});

test("with no rules, approval and bonus are likely", () => {
  const verdict = eligibility(world({}), CARD, [], { asOf: ASOF });
  assert.deepEqual(verdict, { approval: { status: "likely", reasons: [] }, bonus: { status: "likely", reasons: [] } });
});

test("5/24 blocks with five accounts in 24 months and says when the oldest leaves the window", () => {
  const history = ["2024-08-01", "2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d));
  const verdict = eligibility(world({ "five-24": ruleState() }), CARD, history, { asOf: ASOF });
  assert.equal(verdict.approval.status, "blocked");
  assert.deepEqual(verdict.approval.reasons.map((r) => [r.rule, r.until]), [["us/rules/test-bank/five-24", "2026-08-01"]]);
  assert.equal(verdict.bonus.status, "likely");
});

test("an account opened exactly 24 months before no longer counts", () => {
  const history = ["2024-06-15", "2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d));
  assert.equal(eligibility(world({ "five-24": ruleState() }), CARD, history, { asOf: ASOF }).approval.status, "likely");
});

test("closed accounts count toward a new-account limit", () => {
  const history = ["2024-08-01", "2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d, { closed: "2026-04-01" }));
  assert.equal(eligibility(world({ "five-24": ruleState() }), CARD, history, { asOf: ASOF }).approval.status, "blocked");
});

test("authorized-user accounts count only when the rule says so", () => {
  const history = ["2024-08-01", "2025-01-01", "2025-06-01", "2026-01-01"].map((d) => opened(OTHER, d)).concat(opened(OTHER, "2026-03-01", { authorized_user: true }));
  const counting = ruleState();
  const notCounting = ruleState({ params: { ...ruleState().params, counts: { ...ruleState().params.counts, authorized_user: false } } });
  assert.equal(eligibility(world({ r: counting }), CARD, history, { asOf: ASOF }).approval.status, "blocked");
  assert.equal(eligibility(world({ r: notCounting }), CARD, history, { asOf: ASOF }).approval.status, "likely");
});

test("accounts outside the dataset count by issuer and segment; an unknown reporting flag is uncertain", () => {
  const outside = (reports: boolean | null) => ({ issuer: "Discover", segment: "business" as const, reports_to_personal_credit: reports });
  const four = ["2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d));
  const rules = { "five-24": ruleState() };
  assert.equal(eligibility(world(rules), CARD, [...four, opened(outside(true), "2026-04-01")], { asOf: ASOF }).approval.status, "blocked");
  assert.equal(eligibility(world(rules), CARD, [...four, opened(outside(false), "2026-04-01")], { asOf: ASOF }).approval.status, "likely");
  const unknown = eligibility(world(rules), CARD, [...four, opened(outside(null), "2026-04-01")], { asOf: ASOF });
  assert.equal(unknown.approval.status, "uncertain");
  assert.match(unknown.approval.reasons[0].summary, /5 or more/);
});

test("a same-issuer limit ignores other issuers' accounts", () => {
  const rule = ruleState({ params: { max_existing: 0, window: { months: 6 }, counts: { issuers: "same", segments: ["personal"], reports_to_personal_credit: null, authorized_user: false } } });
  assert.equal(eligibility(world({ r: rule }), CARD, [opened(OTHER, "2026-05-01")], { asOf: ASOF }).approval.status, "likely");
  const blocked = eligibility(world({ r: rule }), CARD, [opened(SIBLING, "2026-05-01")], { asOf: ASOF });
  assert.deepEqual([blocked.approval.status, blocked.approval.reasons[0].until], ["blocked", "2026-11-01"]);
});

test("a holding limit counts open accounts with the issuer and has no until", () => {
  const rule = ruleState({ type: "holding-limit", params: { max_existing: 1, counts: { segments: ["personal"], card_types: null } } });
  const two = [opened(SIBLING, "2020-01-01"), opened(SIBLING, "2021-01-01")];
  const verdict = eligibility(world({ r: rule }), CARD, two, { asOf: ASOF });
  assert.deepEqual([verdict.approval.status, verdict.approval.reasons[0].until], ["blocked", null]);
  assert.equal(eligibility(world({ r: rule }), CARD, [opened(SIBLING, "2020-01-01"), opened(SIBLING, "2021-01-01", { closed: "2022-01-01" })], { asOf: ASOF }).approval.status, "likely");
});

test("exclusive holding blocks while a listed card is open", () => {
  const rule = ruleState({ type: "exclusive-holding", applies_to: { family: "gems" }, params: { while_holding: { family: "gems" } } });
  const w = world({ r: rule });
  assert.equal(eligibility(w, SIBLING, [opened(SIBLING, "2020-01-01")], { asOf: ASOF }).approval.status, "blocked");
  assert.equal(eligibility(w, SIBLING, [opened(SIBLING, "2020-01-01", { closed: "2025-01-01" })], { asOf: ASOF }).approval.status, "likely");
  assert.equal(eligibility(w, CARD, [opened(SIBLING, "2020-01-01")], { asOf: ASOF }).approval.status, "likely");
});

test("an unverified rule's reason says so", () => {
  const w = smallWorld();
  const blog = source({ type: "secondary", kind: "blog", quote: null, url: "https://blog.example/5-24" });
  const rule = timeline("rule", "us/rules/test-bank/five-24", ruleState());
  rule.initial.sources = [blog];
  w["us/rules/test-bank/five-24"] = rule;
  const history = ["2024-08-01", "2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened("us/cards/test-bank/test-card", d));
  const verdict = eligibility(loadDataset(writeData(w)).dataset, CARD, history, { asOf: ASOF });
  assert.equal(verdict.approval.reasons[0].verified, false);
});

test("unknown card ids fail with the id", () => {
  assert.throws(() => eligibility(world({}), "us/cards/test-bank/nope", [], { asOf: ASOF }), /us\/cards\/test-bank\/nope/);
  assert.throws(() => eligibility(world({}), CARD, [opened("us/cards/x/nope", "2025-01-01")], { asOf: ASOF }), /us\/cards\/x\/nope/);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/rules.test.ts`
Expected: FAIL (`./rules.js` not found).

- [ ] **Step 3: Implement `src/rules.ts`**

```ts
import { stateOf, type Dataset } from "./dataset.js";
import { isVerifiedAsOf, type Timeline } from "./replay.js";

export interface HistoryEntry {
  card: string | { issuer: string; segment: "personal" | "business" | "corporate"; reports_to_personal_credit: boolean | null };
  opened: string;
  closed: string | null;
  bonus_received: string | "none" | null;
  authorized_user: boolean;
}
export type Status = "likely" | "blocked" | "uncertain";
export interface Reason { rule: string; status: "blocked" | "uncertain"; until: string | null; verified: boolean; summary: string }
export interface Verdict { status: Status; reasons: Reason[] }
export interface Eligibility { approval: Verdict; bonus: Verdict }

type Window = { months: number } | { days: number };
type CardSet = { issuer: true } | { family: string } | { cards: string[] };
interface RuleState {
  issuer: string;
  effect: "no-approval" | "no-bonus";
  applies_to: CardSet;
  type: "new-account-limit" | "holding-limit" | "bonus-lookback" | "exclusive-holding" | "discretionary";
  params: Record<string, any>;
  summary: { en: string };
  status: "active" | "ended";
}
interface Account {
  id: string | null;
  issuer: string;
  family: string | null;
  segment: string;
  reportsToPersonal: boolean | null;
  cardType: string | null;
  entry: HistoryEntry;
}
type Outcome = { status: "blocked" | "uncertain"; until: string | null } | null;

export function addWindow(date: string, window: Window): string {
  const [y, m, d] = date.split("-").map(Number);
  if ("days" in window) return new Date(Date.UTC(y, m - 1, d + window.days)).toISOString().slice(0, 10);
  const total = m - 1 + window.months;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d, last))).toISOString().slice(0, 10);
}

function subtractWindow(date: string, window: Window): string {
  return "days" in window ? addWindow(date, { days: -window.days }) : addWindow(date, { months: -window.months });
}

function cardInfo(dataset: Dataset, id: string, asOf: string) {
  const entity = dataset.entities.get(id);
  if (!entity || entity.kind !== "card") throw new Error(`Unknown card "${id}"`);
  const state = (stateOf(entity, { asOf }) ?? stateOf(entity)) as Record<string, any>;
  const business = state.business;
  return {
    issuer: state.issuer as string,
    family: typeof state.family === "string" && state.family !== "none" ? state.family : null,
    segment: state.segment as string,
    reportsToPersonal: state.segment === "personal" ? true : business && typeof business === "object" ? (business.reports_to_personal_credit ?? null) : null,
    cardType: (state.card_type ?? null) as string | null,
  };
}

function account(dataset: Dataset, entry: HistoryEntry, asOf: string): Account {
  if (typeof entry.card === "string") return { id: entry.card, ...cardInfo(dataset, entry.card, asOf), entry };
  return { id: null, issuer: entry.card.issuer, family: null, segment: entry.card.segment, reportsToPersonal: entry.card.reports_to_personal_credit, cardType: null, entry };
}

function inSet(set: CardSet, ruleIssuer: string, card: { id: string | null; issuer: string; family: string | null }): boolean {
  if ("issuer" in set) return card.issuer === ruleIssuer;
  if ("family" in set) return card.issuer === ruleIssuer && card.family === set.family;
  return card.id !== null && set.cards.includes(card.id);
}

const isOpenOn = (a: Account, date: string): boolean => a.entry.opened <= date && (a.entry.closed === null || a.entry.closed > date);

function newAccountLimit(rule: RuleState, accounts: Account[], asOf: string): Outcome {
  const p = rule.params;
  const since = subtractWindow(asOf, p.window);
  let unknown = false;
  const counted = accounts.filter((a) => {
    if (a.entry.opened <= since || a.entry.opened > asOf) return false;
    if (p.counts.issuers === "same" && a.issuer !== rule.issuer) return false;
    if (!p.counts.segments.includes(a.segment)) return false;
    if (!p.counts.authorized_user && a.entry.authorized_user) return false;
    if (p.counts.reports_to_personal_credit === true) {
      if (a.reportsToPersonal === null) { unknown = true; return false; }
      if (!a.reportsToPersonal) return false;
    }
    return true;
  });
  if (counted.length > p.max_existing) {
    const dates = counted.map((a) => a.entry.opened).sort();
    return { status: "blocked", until: addWindow(dates[counted.length - p.max_existing - 1], p.window) };
  }
  return unknown && counted.length + 1 > p.max_existing ? { status: "uncertain", until: null } : null;
}

function holdingLimit(rule: RuleState, accounts: Account[], asOf: string): Outcome {
  const p = rule.params;
  let unknown = false;
  const held = accounts.filter((a) => {
    if (a.issuer !== rule.issuer || !isOpenOn(a, asOf) || !p.counts.segments.includes(a.segment)) return false;
    if (p.counts.card_types) {
      if (a.cardType === null) { unknown = true; return false; }
      if (!p.counts.card_types.includes(a.cardType)) return false;
    }
    return true;
  });
  if (held.length > p.max_existing) return { status: "blocked", until: null };
  return unknown && held.length + 1 > p.max_existing ? { status: "uncertain", until: null } : null;
}

function exclusiveHolding(rule: RuleState, accounts: Account[], asOf: string): Outcome {
  return accounts.some((a) => isOpenOn(a, asOf) && inSet(rule.params.while_holding, rule.issuer, a)) ? { status: "blocked", until: null } : null;
}

const EVALUATE: Partial<Record<RuleState["type"], (rule: RuleState, accounts: Account[], asOf: string, candidate: Account) => Outcome>> = {
  "new-account-limit": newAccountLimit,
  "holding-limit": holdingLimit,
  "exclusive-holding": exclusiveHolding,
};

function verdict(reasons: Reason[]): Verdict {
  const status: Status = reasons.some((r) => r.status === "blocked") ? "blocked" : reasons.length > 0 ? "uncertain" : "likely";
  return { status, reasons };
}

export function eligibility(dataset: Dataset, cardId: string, history: HistoryEntry[], opts: { asOf?: string } = {}): Eligibility {
  const asOf = opts.asOf ?? new Date().toISOString().slice(0, 10);
  const candidateInfo = cardInfo(dataset, cardId, asOf);
  const candidate: Account = { id: cardId, ...candidateInfo, entry: { card: cardId, opened: asOf, closed: null, bonus_received: "none", authorized_user: false } };
  const accounts = history.map((entry) => account(dataset, entry, asOf));
  const reasons: Record<RuleState["effect"], Reason[]> = { "no-approval": [], "no-bonus": [] };

  for (const entity of [...dataset.entities.values()].filter((e) => e.kind === "rule").sort((a, b) => a.id.localeCompare(b.id))) {
    const rule = stateOf(entity, { asOf }) as RuleState | null;
    if (!rule || rule.status !== "active" || !inSet(rule.applies_to, rule.issuer, candidate)) continue;
    const outcome: Outcome = rule.type === "discretionary" ? { status: "uncertain", until: null } : (EVALUATE[rule.type]?.(rule, accounts, asOf, candidate) ?? null);
    if (!outcome) continue;
    reasons[rule.effect].push({ rule: entity.id, ...outcome, verified: isVerifiedAsOf(entity.json as Timeline, asOf, "new"), summary: rule.summary.en });
  }
  return { approval: verdict(reasons["no-approval"]), bonus: verdict(reasons["no-bonus"]) };
}
```

Note on `newAccountLimit`'s `until`: with `n` counted accounts sorted oldest first and `max_existing` `k`, the block lifts when `n - k` accounts have left the window, that is on `addWindow(dates[n - k - 1], window)`. The 5/24 test (5 accounts, `k` 4) uses the oldest: `2024-08-01 + 24 months = 2026-08-01`.

- [ ] **Step 4: Run and watch them pass**

Run: `npx tsx --test src/rules.test.ts`
Expected: PASS (all tests in this file).

- [ ] **Step 5: Run everything and commit**

Run: `npm test && npm run typecheck`

```bash
git add src/rules.ts src/rules.test.ts
git commit -m "feat(rules): evaluate account limits and exclusive holdings against a card history"
```

---

### Task 5: Bonus lookbacks, discretionary rules and rule history

**Files:**
- Modify: `src/rules.ts`
- Test: `src/rules.test.ts`

**Interfaces:**
- Consumes: Task 4's `eligibility`, `addWindow`, `Account`, `inSet`, `EVALUATE`.
- Produces: `bonus-lookback` and `discretionary` evaluated; `eligibility` reads rules as of `asOf`.

- [ ] **Step 1: Write the failing tests**

```ts
const lifetime = ruleState({ effect: "no-bonus", type: "bonus-lookback", applies_to: { cards: [CARD] }, params: { lookback: "lifetime", trigger: "held", on: "this-card" }, summary: { en: "Welcome offer not available if you have or have had this card." } });
const family48 = ruleState({ effect: "no-bonus", type: "bonus-lookback", applies_to: { family: "gems" }, params: { lookback: { months: 48 }, trigger: "bonus-received", on: { family: "gems" } } });

test("a lifetime rule blocks the bonus for anyone who has held the card, with no until", () => {
  const verdict = eligibility(world({ r: lifetime }), CARD, [opened(CARD, "2015-01-01", { closed: "2016-01-01" })], { asOf: ASOF });
  assert.deepEqual([verdict.bonus.status, verdict.bonus.reasons[0].until, verdict.approval.status], ["blocked", null, "likely"]);
  assert.equal(eligibility(world({ r: lifetime }), CARD, [], { asOf: ASOF }).bonus.status, "likely");
});

test("a 48-month family rule blocks until 48 months after the last family bonus", () => {
  const history = [opened(SIBLING, "2023-01-01", { bonus_received: "2023-04-10" })];
  const sib2 = "us/cards/test-bank/sibling-two";
  const w = smallWorld();
  w[SIBLING] = timeline("card", SIBLING, cardState({ name: { en: "Sibling" }, family: "gems" }));
  w[sib2] = timeline("card", sib2, cardState({ name: { en: "Sibling Two" }, family: "gems" }));
  w["us/rules/test-bank/r"] = timeline("rule", "us/rules/test-bank/r", family48);
  const verdict = eligibility(loadDataset(writeData(w)).dataset, sib2, history, { asOf: ASOF });
  assert.deepEqual([verdict.bonus.status, verdict.bonus.reasons[0].until], ["blocked", "2027-04-10"]);
});

test("an unknown bonus date makes a bonus-received rule uncertain; 'none' clears it", () => {
  assert.equal(eligibility(world({ r: family48 }), SIBLING, [opened(SIBLING, "2024-01-01", { bonus_received: null })], { asOf: ASOF }).bonus.status, "uncertain");
  assert.equal(eligibility(world({ r: family48 }), SIBLING, [opened(SIBLING, "2024-01-01", { bonus_received: "none" })], { asOf: ASOF }).bonus.status, "likely");
});

test("a bonus lookback can name another issuer's cards", () => {
  const cross = ruleState({ effect: "no-bonus", type: "bonus-lookback", applies_to: { cards: [CARD] }, params: { lookback: { months: 24 }, trigger: "bonus-received", on: { cards: [OTHER] } } });
  const verdict = eligibility(world({ r: cross }), CARD, [opened(OTHER, "2025-03-01", { bonus_received: "2025-05-01" })], { asOf: ASOF });
  assert.deepEqual([verdict.bonus.status, verdict.bonus.reasons[0].until], ["blocked", "2027-05-01"]);
});

test("a discretionary rule makes an otherwise-likely verdict uncertain", () => {
  const popup = ruleState({ effect: "no-bonus", type: "discretionary", params: {}, summary: { en: "The issuer may decline the bonus at its discretion." } });
  const verdict = eligibility(world({ r: popup }), CARD, [], { asOf: ASOF });
  assert.deepEqual([verdict.bonus.status, verdict.bonus.reasons[0].summary], ["uncertain", "The issuer may decline the bonus at its discretion."]);
});

test("several blocking rules are all listed, each with its own until", () => {
  const history = ["2024-08-01", "2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d));
  const sameIssuer = ruleState({ params: { max_existing: 0, window: { months: 6 }, counts: { issuers: "all", segments: ["personal"], reports_to_personal_credit: null, authorized_user: false } } });
  const verdict = eligibility(world({ a: ruleState(), b: sameIssuer }), CARD, history, { asOf: ASOF });
  assert.deepEqual(verdict.approval.reasons.map((r) => [r.rule, r.until]), [["us/rules/test-bank/a", "2026-08-01"], ["us/rules/test-bank/b", "2026-09-01"]]);
});

test("rules are read as of the date: a rule that starts later doesn't apply yet, and a change applies from its date", () => {
  const w = smallWorld();
  const rule = timeline("rule", "us/rules/test-bank/r", ruleState(), [
    event("2026-07-tighter", "2026-07-01", [{ op: "set", path: "/params/max_existing", from: 4, to: 2 }]),
  ]);
  rule.initial.effective = "2026-01-01";
  w["us/rules/test-bank/r"] = rule;
  const dataset = loadDataset(writeData(w)).dataset;
  const three = ["2025-01-01", "2025-06-01", "2026-01-01"].map((d) => opened("us/cards/test-bank/test-card", d));
  assert.equal(eligibility(dataset, CARD, three, { asOf: "2025-12-01" }).approval.status, "likely");
  assert.equal(eligibility(dataset, CARD, three, { asOf: "2026-06-15" }).approval.status, "likely");
  assert.equal(eligibility(dataset, CARD, three, { asOf: "2026-07-15" }).approval.status, "blocked");
});
```

(Import `event` from the fixtures. In the last test the history uses the test card itself so no extra cards are needed.)

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/rules.test.ts`
Expected: FAIL on the bonus-lookback tests (`EVALUATE` has no `bonus-lookback`). The discretionary and as-of tests may already pass; that's fine, they pin behaviour.

- [ ] **Step 3: Implement**

```ts
function latest(dates: string[]): string | null {
  return dates.length === 0 ? null : [...dates].sort().at(-1) ?? null;
}

function bonusLookback(rule: RuleState, accounts: Account[], asOf: string, candidate: Account): Outcome {
  const p = rule.params;
  const matching = accounts.filter((a) => (p.on === "this-card" ? a.id === candidate.id : inSet(p.on, rule.issuer, a)));
  const since = p.lookback === "lifetime" ? null : subtractWindow(asOf, p.lookback);
  const recent = (date: string) => since === null || date > since;
  const until = (date: string) => (p.lookback === "lifetime" ? null : addWindow(date, p.lookback));

  if (p.trigger === "bonus-received") {
    const dated = matching.map((a) => a.entry.bonus_received).filter((d): d is string => typeof d === "string" && d !== "none" && recent(d));
    const hit = latest(dated);
    if (hit) return { status: "blocked", until: until(hit) };
    return matching.some((a) => a.entry.bonus_received === null && recent(a.entry.opened)) ? { status: "uncertain", until: null } : null;
  }
  if (p.trigger === "opened") {
    const hit = latest(matching.map((a) => a.entry.opened).filter(recent));
    return hit ? { status: "blocked", until: until(hit) } : null;
  }
  const lastHeld = latest(matching.filter((a) => a.entry.opened <= asOf).map((a) => (a.entry.closed === null || a.entry.closed > asOf ? asOf : a.entry.closed)));
  return lastHeld && recent(lastHeld) ? { status: "blocked", until: isOpenOrNull(matching, asOf) ? null : until(lastHeld) } : null;
}

const isOpenOrNull = (accounts: Account[], asOf: string): boolean => accounts.some((a) => isOpenOn(a, asOf));
```

Add `"bonus-lookback": bonusLookback` to `EVALUATE`. (`discretionary` is already handled in `eligibility`; `stateOf(entity, { asOf })` already returns `null` before a rule's start and applies events by date.)

For a `held` trigger, the block lifts a lookback after the last day the card was held; while it is still open there's no date (`until: null`).

- [ ] **Step 4: Run and watch them pass, then everything**

Run: `npx tsx --test src/rules.test.ts && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/rules.ts src/rules.test.ts
git commit -m "feat(rules): evaluate bonus lookbacks and discretionary rules, as of a date"
```

---

### Task 6: Build outputs and the watcher tie-in

**Files:**
- Modify: `src/rules.ts` (export `rulesGoverning`)
- Modify: `pipelines/watch/check.ts` (`PageDeps`, `prBody`), and the script that builds `PageDeps` for the pages run (find it with `grep -rln "PageDeps" scripts pipelines/watch | grep -v test`)
- Test: `src/rules.test.ts`, `pipelines/watch/check.test.ts`, `src/build.test.ts`

**Interfaces:**
- Produces: `rulesGoverning(dataset: Dataset, cardId: string, opts?: { asOf?: string }): string[]` (ids of active rules whose `applies_to` covers the card); optional `PageDeps.rulesFor?: (cardId: string) => string[]`.

- [ ] **Step 1: Write the failing tests**

`src/rules.test.ts`:

```ts
test("rulesGoverning lists the active rules that apply to a card", () => {
  const w = world({ "five-24": ruleState(), gems: ruleState({ applies_to: { family: "gems" } }), ended: ruleState({ status: "ended" }) });
  assert.deepEqual(rulesGoverning(w, CARD, { asOf: ASOF }), ["us/rules/test-bank/five-24"]);
  assert.deepEqual(rulesGoverning(w, SIBLING, { asOf: ASOF }), ["us/rules/test-bank/five-24", "us/rules/test-bank/gems"]);
});
```

`src/build.test.ts`:

```ts
test("rules appear in the index and current files with verified", () => {
  const world = smallWorld();
  world["us/rules/test-bank/five-24"] = timeline("rule", "us/rules/test-bank/five-24", ruleState());
  const files = build(world);
  assert.equal(readJson(files, "current/us/rules/test-bank/five-24.json").verified, true);
  assert.equal(readJson(files, "index.json").entities.find((e: { id: string }) => e.id === "us/rules/test-bank/five-24").kind, "rule");
});
```

`pipelines/watch/check.test.ts`: find the existing test that checks a changed card page opens a PR with a body (search for `prBody` or the "Changes:" text in assertions) and add a sibling test that passes `rulesFor: () => ["us/rules/chase/five-24"]` in the deps and asserts the PR body contains `**Rules that govern this card:** us/rules/chase/five-24` when a change touches `/offers/`. Mirror that test's setup exactly.

- [ ] **Step 2: Run and watch them fail**

Run: `npx tsx --test src/rules.test.ts src/build.test.ts pipelines/watch/check.test.ts`
Expected: `rulesGoverning` and the watcher test FAIL; the build test may already pass (rules are a timeline kind since Task 2), which is fine: it pins the behaviour.

- [ ] **Step 3: Implement**

`src/rules.ts`:

```ts
export function rulesGoverning(dataset: Dataset, cardId: string, opts: { asOf?: string } = {}): string[] {
  const asOf = opts.asOf ?? new Date().toISOString().slice(0, 10);
  const card = { id: cardId, ...cardInfo(dataset, cardId, asOf) };
  return [...dataset.entities.values()]
    .filter((e) => e.kind === "rule")
    .filter((e) => {
      const rule = stateOf(e, { asOf }) as RuleState | null;
      return rule !== null && rule.status === "active" && inSet(rule.applies_to, rule.issuer, card);
    })
    .map((e) => e.id)
    .sort();
}
```

`pipelines/watch/check.ts`: add `rulesFor?: (cardId: string) => string[]` to `PageDeps`. In the code that builds the change PR, when `target.kind === "card"` and some change's path starts with `/offers`, append to `prBody`'s lines: `""`, `` `**Rules that govern this card:** ${ids.join(", ")}` `` (only if `ids` is non-empty), and `"Check whether the offer's eligibility wording changed any of them."`. Pass the ids into `prBody` through its `ctx`.

In the pages script, set `rulesFor` with the local checkout: `const { dataset } = loadDataset(join(root, "data")); rulesFor: (id) => rulesGoverning(dataset, id)`.

- [ ] **Step 4: Run everything and commit**

Run: `npm test && npm run typecheck && npm run validate`

```bash
git add src pipelines scripts
git commit -m "feat(watch): name the rules that govern a card when its offer changes"
```

---

### Task 7: The first rules (operational; one PR per issuer; stops for merges)

**Files:**
- Create: `data/us/rules/<issuer>/<slug>.json` (hand-written with `formatJson`)

- [ ] **Step 1: Research, issuer by issuer**

For Chase, Amex, Capital One, Citi, Wells Fargo, Column (Bilt) and U.S. Bank, find each rule the spec's §6 lists, from current (2026) sources:
- For bonus rules, the card's own offer terms or application page: quote the sentence verbatim (≤ 200 characters) and cite it as a primary `official-page` (or `terms`) source.
- For unpublished rules, a reputable blog or forum (Doctor of Credit, Frequent Miler, Upgraded Points, The Points Guy, FlyerTalk): a `secondary` source with `quote: null`.
- Record the rule's start date when a source states it (for example a dated announcement); otherwise use the read date as `initial.effective`.
- Use the card and family ids that exist in `data/` (check `family` values on the cards; a rule's `applies_to.family` must match them).

Use the spec's parameter definitions exactly; recheck `max_existing` against Global Constraints for each limit rule.

- [ ] **Step 2: Write, validate and dry-check each issuer's rules**

For each issuer, write its rule files, then run `npm run validate` and a short scratch script that calls `eligibility()` on two or three realistic histories for that issuer's cards and prints the verdicts, to confirm each rule does what its summary says. Put the printed verdicts in the PR body.

- [ ] **Step 3: One PR per issuer, merged before the next**

Branch `rules/<issuer>`, commit "data: <issuer> application rules", push, open the PR listing each rule with its type, parameters, verified status and source. Merge on green CI (standing approval for batch work), `git pull`, then the next issuer.

---

## Self-review notes

- Spec §3 (record, types) → Tasks 2–3; §4 (input/output, until, uncertain, verified, asOf) → Tasks 4–5; §5 watcher tie-in → Task 6; §6 first rules → Task 7; §7 build/schema/docs → Tasks 1, 2, 6; §8 tests → Tasks 2–6.
- Names used across tasks: `ruleState`, `eligibility`, `addWindow`, `rulesGoverning`, `checkRuleCards`, `HistoryEntry`, `max_existing`, `card_type`: consistent.
