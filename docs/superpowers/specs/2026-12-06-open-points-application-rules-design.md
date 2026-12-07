# open-points: Issuer application rules — Design

**Date:** 2026-12-06
**Status:** Draft for review
**Parent spec:** `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§4 data model, §4.6 sources)

## 1. Purpose

A card-sequencing planner (the first consumer is iexj.com) has to know whether a person is likely to be approved for a card and whether they'll get its welcome bonus. Issuers decide this with rules about a person's card history: Chase's 5/24, Amex's once-per-lifetime bonus terms, Citi's 48-month rule, Capital One's velocity limits, and so on. open-points has none of this today; offers carry only a free-text `eligibility_text`.

This part adds:
- **rules as data:** a new `rule` record kind, dated and sourced like every other record;
- **a reference evaluator** in the library that applies a card's rules to a person's history on a date.

### Success means

Given a person's card history, a consumer can ask, for any card in the dataset and any date: is approval likely, is the bonus available, and if not, which rule blocks it, from when it lifts, and whether that rule is verified. The planner can then say "apply for X now, Y after 10 Sept (5/24), skip Z's bonus (lifetime rule)", each with a source and a certainty.

### Not in this part

- Ordering applications, sequencing strategy, goal sizing: these stay in iexj.
- Applicant facts other than card history (credit score, income, inquiries).
- Award pricing. Published award charts are a separate open-points design; dynamic pricing belongs in iexj.

## 2. Decisions

| Decision | Choice |
|---|---|
| Scope | Rule data plus a reference evaluator. No sequencer |
| Structure | A new timeline kind, `rule`, one file per rule at `us/rules/<issuer>/<slug>.json` |
| Rule shape | A fixed set of five types with typed parameters, not free text |
| Verification | Rules quoted from issuer terms are primary (verified); community-derived rules are secondary (unverified) |
| Authoring | Researched and written by hand, one PR per issuer |

## 3. The rule record

A timeline (`initial` plus dated `events`, §4.2 of the parent spec) with this state:

| Field | Meaning |
|---|---|
| `issuer` | The issuer that applies the rule, e.g. `us/issuers/chase` |
| `effect` | `no-approval` (the application is likely denied) or `no-bonus` (approved, but no welcome bonus) |
| `applies_to` | Which applications it governs: `{ "issuer": true }` (every card of the issuer), `{ "family": "<slug>" }` (cards of that issuer with that `family`), or `{ "cards": [<card ids>] }` |
| `type` | One of the five types below |
| `params` | The type's parameters; the shape depends on `type` |
| `summary` | `{ "en": "..." }`, one plain sentence a person can read |
| `status` | `active` or `ended` |

A rule's history is ordinary events. When Citi moves from a 24-month to a 48-month lookback, that is one dated change to `/params/months`. A rule that stops being enforced gets `status: ended`.

### 3.1 Types

`max_existing` is the most qualifying accounts a person can already have and still be approved. A rule blocks when the count is greater than `max_existing`: 5/24 is 4, Capital One's one per six months is 0, Amex's 2/90 is 1, Capital One's two personal cards is 1.

1. **`new-account-limit`**: at most `max_existing` accounts opened within a window.
   ```
   params: { max_existing, window: { months } | { days },
             counts: { issuers: "all" | "same",
                       segments: ["personal", "business", ...],
                       reports_to_personal_credit: true | null,
                       authorized_user: true | false,
                       card_types: ["credit", "charge"] | null } }
   ```
   Examples: Chase 5/24 (`max_existing` 4, 24 months, all issuers, personal-reporting accounts, authorized-user accounts counted); Capital One one per 6 months; Amex two credit cards per 90 days (`card_types: ["credit"]`, so charge cards don't count).
2. **`holding-limit`**: at most `max_existing` open accounts with this issuer at once.
   ```
   params: { max_existing, counts: { segments: [...], card_types: ["credit", "charge"] | null } }
   ```
   Example: Capital One's two personal cards.
3. **`bonus-lookback`**: no bonus if a trigger happened within the lookback, or ever.
   ```
   params: { lookback: { months } | "lifetime",
             trigger: "bonus-received" | "opened" | "held",
             on: "this-card" | { family: "<slug>" } | { cards: [<card ids>] } }
   ```
   Examples: Amex "have or have had this Card" (lifetime, held, this card); Citi's 48 months since a bonus on the same family; Chase Sapphire's 48 months; Amex family rules ("no Gold bonus if you have or have had the Platinum"); the Marriott rules spanning Chase and Amex, where `on.cards` lists the other issuer's cards.
4. **`exclusive-holding`**: no approval while holding any of a set of cards.
   ```
   params: { while_holding: "this-card" | { family: "<slug>" } | { cards: [<card ids>] } }
   ```
   Example: Chase allows one Sapphire at a time.
5. **`discretionary`**: the issuer decides case by case in ways no rule predicts (Amex's application pop-ups). No parameters. The evaluator reports `uncertain` with the summary.

Authorized-user accounts count only for `new-account-limit`, and only when its `counts.authorized_user` is true; `holding-limit`, `exclusive-holding` and `bonus-lookback` ignore them.

`card_types` in `new-account-limit` and `holding-limit` needs a card attribute the dataset doesn't have yet (credit versus charge). It is added to the card state as part of this work, `null` where unknown. When a rule sets `card_types`, an account whose card type is unknown (including any card outside the dataset) makes the rule `uncertain` if it could change the outcome.

## 4. The evaluator

### 4.1 Input: a person's history

A list of accounts the person has opened:

```
{ "card": "<open-points card id>" | { "issuer": "<issuer id or name>", "segment": "personal" | "business", "reports_to_personal_credit": true | false | null },
  "opened": "YYYY-MM-DD",
  "closed": null | "YYYY-MM-DD",
  "bonus_received": "YYYY-MM-DD" | "none" | null,
  "authorized_user": false }
```

Cards outside the dataset (a Discover card, a store card) still count toward rules like 5/24, so an entry can describe a card by issuer and segment instead of an id. Its `issuer` matches a dataset issuer by id or by that issuer's English name, ignoring case, and is then treated as that issuer's id; a name that matches no dataset issuer stays an issuer of its own, so the card counts for rules over all issuers but never for a same-issuer rule. A personal card always counts as reporting to personal credit, whatever `reports_to_personal_credit` says. Every date must be a real `YYYY-MM-DD` date; the evaluator throws, naming the entry, rather than guess. `bonus_received: "none"` means a bonus was never received and `null` means unknown; a rule that needs it reports `uncertain` rather than guessing. Because bonuses post months after opening, an unknown bonus makes a `bonus-received` lookback uncertain whenever the account was open at some time inside the lookback, not only when it was opened inside it.

### 4.2 Output

```
eligibility(dataset, cardId, history, { asOf }) →
{ "approval": { "status": "likely" | "blocked" | "uncertain", "reasons": [reason, ...] },
  "bonus":    { "status": "likely" | "blocked" | "uncertain", "reasons": [reason, ...] } }

reason = { "rule": "<rule id>", "status": "blocked" | "uncertain",
           "until": "YYYY-MM-DD" | null,
           "verified": true | false,
           "summary": "..." }
```

- Rules are read as of `asOf` (default today), for new applicants, so a planner can ask about a future application date and see rule changes already recorded.
- A rule's start or change may be dated only to a month or a year. While `asOf` falls inside such a window the evaluator reads the rule both as before and as after it; if the two give different outcomes the rule is `uncertain` (`until` null). A rule that may already have started also counts as governing a card for the watcher.
- A verdict is `blocked` if any applicable rule blocks, `uncertain` if none blocks but one is discretionary or lacks a fact, otherwise `likely`. `reasons` lists every rule that blocks or is uncertain.
- `until` is the date the block lifts given the history alone: for a window, the day the oldest counted account leaves it; for a lookback, the trigger date plus the lookback. It is `null` when the block lifts only by closing a card, or for a lifetime rule.
- `verified` is the rule's verified status as of `asOf` (`isVerifiedAsOf`), so a planner can present a community rule as "widely reported".

The evaluator lives in `src/rules.ts` next to `routes.ts`, and is exported with the rest of the library.

## 5. Sourcing and verification

- A rule stated in an issuer's terms or offer page is cited as a primary source with the quote (for example, Chase's Sapphire terms: "not available to … previous cardmembers of any Sapphire credit card who received a new cardmember bonus within the last 48 months"). Such rules are verified.
- Rules issuers never publish (5/24, most velocity and holding limits, pop-ups) are cited to blogs or forums as secondary sources, so they are unverified wherever they appear.
- **Watcher tie-in:** offers' `eligibility_text` is already extracted from card pages by the backfill and watcher. When it changes, the watcher's issue also lists the rules whose sources cite that card's page, so a changed rule is reviewed rather than going stale.

## 6. First rules

Researched issuer by issuer from current sources, written by hand, one PR per issuer for review; about 25–35 rules:

- **Chase:** 5/24; one Sapphire at a time; Sapphire's 48-month bonus rule; co-brand bonus rules (Southwest, United, IHG, Marriott).
- **Amex:** once per lifetime per card; family rules (Delta, Hilton, Marriott, and Platinum / Gold / Green); 2/90; the credit-card holding limit; pop-ups as `discretionary`. The Marriott rules that span Chase and Amex are `bonus-lookback` rules naming the other issuer's cards.
- **Capital One:** one per six months; two personal cards.
- **Citi:** the 48-month family rule for Strata; its velocity limits.
- **Wells Fargo, Column (Bilt), U.S. Bank:** what is documented, which may be little; `discretionary` where that is the honest answer.

Research confirms which of these still hold in 2026; several issuers have changed their rules more than once.

## 7. Build, schema and docs

- New schemas `schema/v0/rule.schema.json` and `rule.state.schema.json`; `rule` joins the kinds and `TIMELINE_KINDS`; the folder is `rules`.
- `card_type` (`credit` | `charge` | `null`) joins the card state, migrated as `null` (amex charge cards can be filled when known).
- Rules appear in `build/index.json` and `build/current/` with `verified`, like every timeline record.
- The parent spec gets a §4.4 entry for rules and the new card field.

## 8. Testing

- **Schema:** each rule type valid and invalid; `params` must match `type`.
- **Checks:** `issuer`, `applies_to` and parameter card ids must exist; a rule's `applies_to` cards belong to its issuer; `bonus-lookback` `on.cards` may name other issuers' cards.
- **Evaluator,** on small fixture data, one or more tests per type:
  - a window edge: the account that leaves the 24-month window on day D unblocks on D;
  - authorized-user accounts counted or not, as the rule says;
  - accounts outside the dataset counted by issuer and segment;
  - an unknown `bonus_received` gives `uncertain`;
  - `asOf` before and after a recorded rule change gives the old and new answers;
  - several blocking rules: every reason is listed, each with its own `until`;
  - an unverified rule's reason says `verified: false`;
  - a `discretionary` rule makes an otherwise-likely verdict `uncertain`.

## 9. Risks

| Risk | Mitigation |
|---|---|
| Community rules are approximate and change without notice | Marked unverified; summaries say "widely reported"; the watcher flags changed eligibility text |
| A planner presents a guess as fact | `verified` and `uncertain` are part of every verdict, not optional metadata |
| Rule types don't cover a future rule | Add a type in a 0.x schema change; until then, `discretionary` with a summary |
| The history needs facts people don't know (bonus dates) | `uncertain` with the reason, never a guess |
