# op.iexj.com Phase 3 Implementation Plan: Tools

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the four tools to op.iexj.com: award price, where can my points go, compare cards, and can I get it? Also teach the ⌘K palette the tool shortcuts and add browser smoke tests that run each tool once.

**Architecture:** Same pattern as Phases 1 and 2 (`docs/superpowers/plans/2026-12-09-op-site-foundation.md`, `2026-12-10-op-site-browsable.md`): pure, tested models in `site/src/model/`, pages that only render. A tool is a static Astro page plus a small vanilla-TypeScript script in `site/src/scripts/`; there is no UI framework. Tools whose inputs are open-ended run the library itself in the browser over raw entities fetched on demand: award price runs `awardOptions` and can I get it? runs `eligibility`. Tools whose inputs are a finite list read data precomputed at build time by the same view models the pages use: where can my points go reads `programView`, and compare reads `cardView`. Either way a tool can't disagree with the pages. State lives in the URL, so a result is a shareable link.

**Tech Stack:** Astro 7.4.13 (static), TypeScript, node:test, Pagefind 1.6.0 (already in place), and Playwright (`@playwright/test`), a new site devDependency used only for the smoke tests. Pin it exactly, at a version at least two weeks old.

**Spec:** `docs/superpowers/specs/2026-12-09-op-site-design.md` §2 (tools are islands over the same `src/` code, data on demand), §5 (the tools and the palette), §6 (design, the 40 KB JS budget, accessibility), §8 (unit tests, browser smoke tests). Read it first.

## Global Constraints

- A wrong answer is worse than "unknown". Every tool says "unknown" with the reason instead of guessing. An unknown card rule, partner list, ratio or price is never shown as open, none or zero.
- Rules from earlier phases still apply. "Up to" offers get no standing badge. An unrecorded card rule means the transfer isn't open to the card (#393). Card lists read "of the cards we track". An ended offer or transfer isn't current.
- Models are pure functions, unit-tested with `node:test`, tests first. Build-time models take `today`. Browser-run models take the date they're given.
- **As-of date.** Every tool computes as of the build date; tools that run in the browser use the visitor's local date when it's later. Every result shows the date it used ("As of Dec 10, 2026").
- **URL state.** Every input is in the query string, and the page reads it on load. Unknown or malformed parameters give a plain message next to the form, never an exception. The canonical URL is the tool path without a query.
- **Privacy.** "Can I get it?" keeps the visitor's cards in `localStorage` only, wrapped in try/catch; the tool works with storage blocked. Nothing a visitor types is sent anywhere. The site has no analytics.
- **Rendering.** Scripts build results with DOM APIs and `textContent`. Data is never put into `innerHTML`.
- **No-JS.** Every tool page says in `<noscript>` that it needs JavaScript and links the static pages that answer part of the question (program pages, charts, card pages).
- **JS budget.** At most 40 KB gzipped of JavaScript referenced by any page's HTML: inline scripts, script `src`, `modulepreload` links and every statically imported chunk, counted once, transitively. Tool data (`/tools/data/*.json`) is fetched, so it doesn't count. Task 2 adds a site check for this.
- **Design.** Existing tokens and components (Panel, Readout, Badge, NameList and the table styles); colors only from tokens; light and dark; WCAG 2.2 AA; keyboard use; labelled form controls; results region `aria-live="polite"`; no horizontal page scroll at 380px.
- **Pages.** Each tool page has a unique title and description, a canonical, WebPage and BreadcrumbList JSON-LD, one `h1`, an answer-first intro sentence, the "Data as of" footer, and a sitemap entry with `lastmod` = data date.
- American English. Dependencies pinned exactly, none published in the last two weeks. No new root dependencies.
- After every task: `npm test && npm run typecheck && npm run validate && npm run site:build && npm run site:check` pass. From Task 8 on, `npm run site:smoke` passes too.

## Calls this plan makes (for the owner's review)

1. **Award price asks which airline operates the flight.** The dataset has no schedules, so it can't know who flies JFK–HND. `awardPrice` needs a carrier, so the tool takes one or more airlines (`carrier=JL,NH`) and groups results by airline. Without one, it asks for one rather than guessing. "JFK HND business" in the palette opens the form filled in, with the airline still to pick.
2. **Approximate dates in "Can I get it?"** A visitor may give a month instead of a day. The tool then runs `eligibility` twice, with the first and the last day of that month. If the two answers differ, the result is "uncertain" and names the card whose exact date decides it. It never picks a day.
3. **Browser-safe library core.** `src/dataset.ts` imports `node:fs`. `Entity`, `Dataset` and `stateOf` move to a new `src/state.ts` with no Node imports, and `dataset.ts` re-exports them, so existing imports (iexj's included) keep working.
4. **A `/tools/` index page** listing the four tools, and a "Tools" entry in the header. The spec lists only the four tool URLs.
5. **Where can my points go: the card's own program comes first.** For a card, the first entry is the card's own program, as zero hops (a United card's miles are already MileagePlus miles), then its transfers with the card's own ratios and gates.

## Review Focus

1. **Award price input errors.** An airport code not in the dataset, a lowercase code, from = to, an unknown airline code, or a malformed date. Each gives a message naming the bad input, never a thrown error or an empty page (`awardOptions` throws on an unknown airport; the model must catch it first). (Task 4)
2. **An airline that no program we track can book, and every unknown reason.** The airline gets "No program we track can book <airline>". Each `unknown` reason (`no-chart`, `no-zone`, `no-row`, `no-price`) and `dynamic` with or without floor and cap is worded, never shown as blank or 0. (Task 4)
3. **A month-only date near a window edge.** For example, a card opened in a month where one end falls inside Chase's 24-month window and the other outside: the verdict is "uncertain", naming that card. A future date, or closed before opened, is a form message. (Task 6)
4. **Junk in the URL.** Compare with 1 or 4 cards, a duplicate card, or an unknown card id. Points with an unknown `from`. Eligibility with nothing stored. Each shows a message and a usable form. (Tasks 3, 5, 6)
5. **Transfers that aren't open.** Points for a card whose bank transfers are gated to other cards, have per-card ratios, have an unrecorded card rule, or have ended. None shows as open at the default ratio, and a program whose partners aren't recorded says so. (Task 3)

---

### Task 1: Browser-safe library core

**Files:** Create `src/state.ts`, `src/browser-safe.test.ts`. Modify `src/dataset.ts` (re-export), and switch the imports in `src/awards.ts`, `src/routes.ts`, `src/rules.ts` and `src/geo.ts` from `./dataset.js` to `./state.js`. Create `site/src/lib/tool-data.ts` (+ test).

**Interfaces — produces:**
```ts
// src/state.ts (no node: imports)
export interface Entity { id: string; kind: Kind; file: string; text: string; json: unknown }
export interface Dataset { entities: Map<string, Entity> }
export function stateOf(entity: Entity, opts?: { asOf?: string; audience?: Audience }): Record<string, unknown> | null;
// src/dataset.ts keeps loadDataset and adds: export { stateOf, type Entity, type Dataset } from "./state.js";

// site/src/lib/tool-data.ts
export interface RawEntity { id: string; json: unknown }
export function toRaw(dataset: Dataset, keep: (e: Entity) => boolean): RawEntity[];   // build time, sorted by id
export function fromRaw(raw: RawEntity[]): Dataset;   // browser: kind from kindOfId; file = `data/${id}.json`; text = ""
export function toolToday(today: string, local: Date): string; // browser tools only: max(today, the visitor's local YYYY-MM-DD)
```

- [ ] Write the failing test `src/browser-safe.test.ts`. It walks the static import graph from `src/awards.ts`, `src/routes.ts`, `src/rules.ts` and `src/geo.ts`, reading each file's `import … from "…"` lines, and fails if any reachable module imports `node:*`. Run it and watch it fail on `dataset.ts`.
- [ ] Create `src/state.ts` and move the types and `stateOf` there. Re-export them from `dataset.ts`, and switch the four modules' imports. Run `npm test` and `npm run typecheck`. Confirm `vendor`-style imports of `src/dataset.js` still compile by grepping for `from "./dataset.js"` users.
- [ ] Write tests for `tool-data.ts`:
  - `fromRaw(toRaw(ds, all))` gives the same `awardOptions` result as `ds` for one real route (JFK→NRT, business, JL, today);
  - an id whose kind is unknown throws with the id;
  - `toolToday("2026-12-10", <Dec 9 local>)` is `"2026-12-10"` and `toolToday("2026-12-10", <Dec 12 local>)` is `"2026-12-12"`, built from local date parts, not `toISOString`.
- [ ] Implement, gate, commit.

### Task 2: Tool shell, data endpoints, budget check

**Files:** Create:
- `site/src/components/ToolPage.astro`, the shared layout: breadcrumb, `h1`, intro slot, form slot, results `<section aria-live="polite">`, `<noscript>` slot, and an "As of" line the script fills;
- `site/src/lib/url-state.ts` (+ test);
- `site/src/pages/tools/index.astro`;
- `site/src/pages/tools/data/award.json.ts` (award charts, programs, carriers, alliances, airports) and `rules.json.ts` (rules, cards, issuers), both `toRaw` output with the build date `today` alongside;
- `site/scripts/check-lib.ts`: `jsBudgetProblems(dist, limitBytes)` (+ test).

Modify: Header (Tools), the home page (the tools row from the Phase 1 mockup: four tiles linking the tools), `site/src/model/paths.ts`/sitemap (tool pages and `/tools/` listed), `site/scripts/check.ts` (run the budget check at 40 × 1024 gzipped bytes).

**Interfaces — produces:**
```ts
export type Params = Record<string, string>;
export function readParams(search: string, known: readonly string[]): { params: Params; unknown: string[] };
export function writeParams(params: Params): string;      // stable key order, empty values dropped, "" when none
export function listParam(value: string | undefined): string[]; // "a,b,,b" → ["a","b"] (trimmed, de-duplicated, order kept)
```

- [ ] Tests first:
  - `url-state.ts`: round trip; unknown keys reported; repeated keys use the first value; encoded commas.
  - `jsBudgetProblems`: one fixture dist page under the limit, one over, and a shared chunk counted once per page.
- [ ] Implement the shell and the `/tools/` index (one panel per tool: name, one-line description and example link). The data endpoints are prerendered JSON. Check their sizes after build and write them in the PR description.
- [ ] Home tools row and header entry; gate; commit.

### Task 3: Where can my points go

**Files:** Create `site/src/model/points-tool.ts` (+ test), `site/src/pages/tools/data/points.json.ts`, `site/src/pages/tools/points/index.astro`, `site/src/scripts/points-tool.ts`.

**Interfaces — produces:**
```ts
export interface PointsIndex {               // built at build time from programView/transferLines/cardView
  today: string;
  programs: Record<string, { name: string; path: string; type: string;
    out: { to: string; ratio: string | null; ratioByCard: Record<string, string>; onlyCards: string[] | null; cardRuleRecorded: boolean;
           time: string | null; minimum: number | "none" | null; fee: string | null }[];
    alliance: string | null; allianceAirlines: string[]; partners: string[] | null; excluded: string[] }>;
  carriers: Record<string, { name: string; path: string; alliance: string | null }>;
  alliances: Record<string, { name: string; path: string }>;
  cards: Record<string, { name: string; path: string; program: string }>;
}
export function pointsIndex(dataset: Dataset, today: string): PointsIndex;
export type PointsFrom = { kind: "program"; id: string } | { kind: "card"; id: string };
export function parseFrom(index: PointsIndex, from: string | undefined): PointsFrom | { error: string }; // "<program slug>" or "<issuer>/<card slug>"
export interface Reach { program: string; hops: 0 | 1; ratio: string | null; time: string | null; minimum: number | "none" | null; fee: string | null;
  airlines: { carrier: string; via: "own" | "alliance" | "partner" }[]; partnersRecorded: boolean }
export function reach(index: PointsIndex, from: PointsFrom, filter?: { alliance?: string; carrier?: string }): Reach[];
```
Behavior:
- `from` = a program: its active transfers, at the default ratio.
- `from` = a card:
  - its own program at hops 0, followed by that program's transfers the card can make (`opensTo` semantics: a gated list without this card, or an unrecorded rule, leaves the transfer out), at the card's ratio;
  - a closed card still works ("No longer open to new applicants" note).
- `airlines` per program: own airline, alliance members (not yet left as of `today`), recorded partners. `partnersRecorded: false` when the partner list is `null`.
- Filters narrow to programs that reach the alliance or airline.
- Ended transfers never appear.

- [ ] Tests first, over the program fixtures plus one real-dataset test (Chase Sapphire Reserve reaches Hyatt and United at 1:1; a Citi Strata card doesn't reach a Strata-Premier-only partner). Write tests for each Review Focus 5 case and for an unknown `from`.
- [ ] Implement the model and `points.json`.
- [ ] Build the page. The form has a source picker (bank programs, then cards, grouped by issuer, as `<select>` with `<optgroup>`) and alliance and airline filters. The results table lists program, ratio, time, minimum and fee; below each program, its airlines grouped own / alliance / partners, with "Partners outside the alliance: not recorded" where that applies. Every name links to its page.
- [ ] Gate, commit.

### Task 4: Award price

**Files:** Create `site/src/model/award-tool.ts` (+ test), `site/src/pages/tools/data/reach.json.ts` (per airline program: bank currencies that transfer to it, with ratio, `onlyCards`, `cardRuleRecorded`), `site/src/pages/tools/award-price/index.astro`, `site/src/scripts/award-tool.ts`.

**Interfaces — produces:**
```ts
export interface AwardForm { from: string; to: string; via: string[]; cabin: Cabin; carriers: string[]; date: string | null }
export function parseAwardForm(params: Params, airports: ReadonlySet<string>, carriers: ReadonlyMap<string, string>): { form: AwardForm } | { errors: string[] };
// carriers: IATA code → carrier id. Errors name the field and value: "We don't have an airport with code XYZ.",
// "From and to are the same airport.", "Pick the airline that operates the flight.", "Date must be YYYY-MM-DD."
export interface QuoteRow { program: { id: string; name: string; path: string }; price: string; detail: string[];
  kind: "priced" | "dynamic" | "unknown"; chartPath: string | null; sources: { label: string; url: string }[];
  verified: string | null; banks: { name: string; path: string; ratio: string | null; note: string | null }[] }
export type ReachIndex = Record<string /* airline program id */, { bank: string; name: string; path: string; ratio: string | null; onlyCards: string[] | null; cardRuleRecorded: boolean }[]>;
export function quoteRow(dataset: Dataset, quote: AwardQuote, today: string, reach: ReachIndex): QuoteRow; // names and paths via entityName/entityPath
export function awardResults(dataset: Dataset, form: AwardForm, today: string, reach: ReachIndex): { carrier: string; rows: QuoteRow[]; none: string | null }[];
```
Wording (tests pin each):
- **Priced:** "70,000 points" or "60,000–80,000 points" for a range. Tiers are listed by name. Season named when single. "One way (half the round-trip price)" when `halved`. Surcharges: "Carrier surcharges: low/high/none/not recorded".
- **Dynamic:** "Priced dynamically", plus "from N" or "up to N" when known.
- **Unknown reasons:**
  - `no-chart`: "No published chart we've recorded";
  - `no-zone`: "Zone not recorded for <airport>";
  - `no-row`: the library's detail, reworded without entity ids, keeping "connections change the price" and "priced only per round trip";
  - `no-price`: "Price not recorded".
- **Non-point units** say their unit.
- **No bookable program:** `none` = "No program we track can book <airline>".
- **Every result** is labeled "Chart price; check availability with the program. A price here doesn't mean a seat is available."
- **Banks:** for each priced program, the bank currencies that reach it, with ratio. A gated one reads "Only some cards (of the cards we track)" with a link to the program page; an unrecorded rule reads "Which cards: not recorded".

- [ ] Tests first, with the award fixtures (`src/award-fixtures.ts`) plus one real-dataset test (JFK→HND business on JL includes a priced program). Write tests for each Review Focus 1 and 2 case.
- [ ] Implement. The script lazy-loads `award.json` on page load, builds the dataset with `fromRaw`, reads the URL, and renders.
- [ ] Form controls:
  - airports as text inputs with a `<datalist>` of codes and cities;
  - cabin as a `<select>`;
  - airlines as a multi-select or checkbox list with a filter box;
  - optional travel date and connections.
  - Submitting updates the URL (`history.replaceState`) and re-renders without a reload.
- [ ] Gate, commit.

### Task 5: Compare cards

**Files:** Create `site/src/model/compare.ts` (+ test), `site/src/pages/tools/data/cards.json.ts`, `site/src/pages/tools/compare/index.astro`, `site/src/scripts/compare-tool.ts`.

**Interfaces — produces:**
```ts
export interface CompareCard { id: string; key: string; name: string; path: string; issuer: string; status: CardStatus;
  feeText: string; offerText: string | null; offerEnds: string | null; standingText: string | null;
  fxText: string; earn: { category: string; label: string; text: string }[]; credits: { label: string; text: string }[] | null;
  transfers: { program: string; name: string; path: string; ratio: string | null }[]; programName: string }
export function compareCards(dataset: Dataset, today: string, verified: Record<string, string> | null): CompareCard[]; // from cardView; key = "<issuer>/<slug>"
export function parseCards(all: CompareCard[], value: string | undefined): { cards: CompareCard[] } | { error: string }; // 2–3, distinct, known
export interface CompareRow { label: string; cells: string[]; same: boolean }
export function compareRows(cards: CompareCard[]): { rows: CompareRow[]; sharedPartners: string[]; onlyIn: Record<string, string[]> };
```
- Rows: annual fee, welcome offer (with standing and "Ends …"), foreign transaction fee, earn by category (union of categories; "Not recorded" where a card has none, "—" never), credits ("Not recorded" when `null`), currency.
- `same` marks rows that match across all cards. Transfer partners show shared partners first, then each card's own, with ratios.
- Texts reuse the card page's formatters (`site/src/lib/format.ts`, `labels.ts`), so the compare page never words a value differently from the card page.

- [ ] Tests first. Write tests for every Review Focus 4 compare case. Add a real-dataset test: Sapphire Reserve vs Venture X fee and offer texts equal the card pages' texts.
- [ ] Implement.
- [ ] The page has two or three card pickers (`<select>` grouped by issuer, with a third optional) and a "Swap" button. The comparison table has a sticky first column and scrolls inside its container at narrow widths.
- [ ] Gate, commit.

### Task 6: Can I get it?

**Files:** Create `site/src/model/eligibility-tool.ts` (+ test), `site/src/pages/tools/eligibility/index.astro`, `site/src/scripts/eligibility-tool.ts`.

**Interfaces — produces:**
```ts
export interface HeldCard { card: string | { issuer: string; segment: "personal" | "business" }; opened: string; closed: string | null;
  bonus: "yes" | "no" | "unknown"; bonusDate: string | null; authorizedUser: boolean } // dates "YYYY-MM" or "YYYY-MM-DD"
export function validateHeld(list: HeldCard[], today: string): string[]; // future dates, closed before opened, bad formats, unknown card
export function historyVariants(list: HeldCard[]): HistoryEntry[][];        // every month-only date at its first and last day (at most 2^n; cap n at 6 month-only dates, else ask for days)
export type ToolVerdict = { status: "likely" | "blocked" | "uncertain"; lines: { text: string; rule: string; ruleUrl: string; verified: boolean }[]; decidingCards: string[] };
export function cardVerdicts(dataset: Dataset, list: HeldCard[], today: string): { card: string; approval: ToolVerdict; bonus: ToolVerdict }[];
// runs eligibility() once per history variant; equal verdicts → that verdict; different → "uncertain", decidingCards = the month-only entries whose two ends gave different answers
```
- Wording:
  - "No published rule we track blocks this";
  - "Blocked until Mar 1, 2027: <rule summary>";
  - "Uncertain: <summary>";
  - "Depends on the exact day you opened <card>".
- Every result carries the label "Published rules only; issuers also decide case by case."
- `bonus: "unknown"` maps to `bonus_received: null`.
- "A card from another bank" maps to `{ issuer, segment, reports_to_personal_credit: null }`. The issuer is a name the visitor types or picks.
- Only cards open to new applicants are evaluated, grouped by issuer, blocked and uncertain first.

- [ ] Tests first. Write tests for each Review Focus 3 case. Add a real-dataset test: five personal cards opened in the last 24 months block a Chase card's approval, with the rule's summary.
- [ ] Implement. The page is a list editor: add, edit and remove cards, using the date input `type="month"` with an optional day. Storage is under one `localStorage` key (`op-eligibility-v1`), read and written in try/catch. There's a "Clear my cards" button. Nothing goes in the URL except `?card=<issuer>/<slug>`, which focuses one card's result.
- [ ] Gate, commit.

### Task 7: Palette tool shortcuts

**Files:** Modify `site/src/lib/palette.ts` (+ test), `site/src/scripts/palette-ui.ts`, and `site/src/pages/search/aliases.json.ts` (add tool targets and the airport code set: the IATA codes only, as one string).

**Interfaces — changes:**
```ts
export type Shortcut = (query: { raw: string; normalized: string }, index: AliasIndex) => Target[];
export const SHORTCUTS: readonly Shortcut[]; // awardShortcut, compareShortcut, toolNameShortcut
```
- `awardShortcut`:
  - the raw query matches two uppercase 3-letter codes, both in the airport set, joined by a space, "-", "–", "→" or ">", optionally followed by a cabin word ("economy", "premium", "business", "first");
  - it returns one Tool target, "Award price JFK → HND, business", at `/tools/award-price/?from=JFK&to=HND&cabin=business`.
  - Codes that aren't airports give no shortcut.
- `compareShortcut`:
  - "compare" followed by two or three cards, each matched by the longest card alias over the remaining words;
  - "vs", "and", "&" and "," are separators;
  - every word must be used, otherwise no shortcut. For example, "compare sapphire reserve venture x" yields `/tools/compare/?cards=chase/sapphire-reserve,capital-one/venture-x`.
- `toolNameShortcut`: tool names and short forms ("award price", "compare", "can i get it", "eligibility", "where can my points go", "points") jump to the tool page.
- The Phase 2 entity jumps are unchanged ("chase ur" still opens the program).

- [ ] Tests first: each example above, a near-miss for each ("JFK hnd", "ABC DEF" not airports, "compare sapphire reserve" alone, "compare foo bar"), and the alias JSON size before and after (in the PR description).
- [ ] Implement, gate, commit.

### Task 8: Browser smoke tests, docs, review pass

**Files:** `site/package.json` (`@playwright/test` pinned; script `smoke` = `playwright test`), `site/playwright.config.ts` (Chromium only, serving `dist/` with a static server it starts itself on a free port), `site/tests/smoke.spec.ts`, root `package.json` (`site:smoke`), `.github/workflows/site.yml` (install Chromium with `npx playwright install --with-deps chromium`, run `site:smoke` after `site:check`, before deploy), `docs/site.md`.

- [ ] Smoke tests, each against the built site:
  - award price with `?from=JFK&to=HND&cabin=business&carrier=JL` shows at least one priced row and the availability label;
  - points with a real card shows its own program first;
  - compare with two real cards shows the fee row;
  - eligibility: add a card, reload, still there; "Clear my cards" empties it;
  - ⌘K: type "JFK HND business", Enter lands on the award tool with the form filled in;
  - the theme switch toggles `data-theme`.
- [ ] Review pass:
  - run every tool model over the real dataset for today;
  - grep the built tool pages and data for "undefined", "NaN" and "[object Object]";
  - check the 380px scroll in both themes on each tool;
  - keyboard-only run of each tool.
- [ ] `docs/site.md`: the tools, their URL parameters, the as-of rule, the data endpoints, the smoke tests and how to run them. Update spec §5 only if a URL parameter changed (it does: award price gains `carrier`, `date` and `via`; record that).
- [ ] Gate (including `site:smoke`), commit.
