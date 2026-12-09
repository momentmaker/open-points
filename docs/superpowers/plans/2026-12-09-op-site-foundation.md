# op.iexj.com Foundation Implementation Plan (Phases 0 and 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add offer end dates to the card format and pipelines (Phase 0), then ship the first version of the open-points site at op.iexj.com: design system, favicons, home board, card pages, cards index, about, SEO/AEO basics and a GitHub Pages deploy on every merge to main (Phase 1).

**Architecture:** Phase 0 is one optional field (`ends`) on an offer, carried through the schema, the extractor, quote verification and the facts conversion, plus data for the offers known to end. Phase 1 is an Astro static site in `site/` that imports the library in `src/` at build time. Every page's data comes from pure, tested view-model functions in `site/src/model/`; Astro pages only render them. A GitHub Actions workflow builds and deploys to GitHub Pages on every push to `main`.

**Tech Stack:** TypeScript ESM, tsx, node:test (as before); Astro 5 (static output), `@fontsource-variable/space-grotesk`, `@fontsource/jetbrains-mono`, `sharp` (favicons); GitHub Actions `actions/upload-pages-artifact` + `actions/deploy-pages`.

**Spec:** `docs/superpowers/specs/2026-12-09-op-site-design.md` (approved and merged by the owner on 2026-12-09). Read it before starting; section numbers below (§n) refer to it. Phases 2–4 (other entity pages, search and ⌘K, tools, feeds, preview images, `llms.txt`, Data section) get their own plans.

## Global Constraints

- A wrong answer is worse than "unknown". The site shows unknown values as "Not recorded" (never a guess, never a blank that reads as zero).
- American English in all copy, code comments, docs and PR text. Source quotes stay verbatim.
- Money in the data is integer cents; the site formats it (`$795`, `$6,000`).
- The site imports the library from `src/`; it never re-parses data files on its own.
- View models are pure functions of `(dataset, today, …)` and are unit-tested with `node:test`, test first. `today` is always passed in, never read from the clock inside a model.
- No new dependencies in the root `package.json`. Site dependencies live in `site/package.json`, pinned to exact versions (`npm install --save-exact`), no version newer than two weeks.
- `npm test && npm run typecheck && npm run validate` pass after every task; from Task 4 on, `npm run site:build` and `npm run site:check` pass too.
- Design: direction "Instrument panels, light ledger ground" (§6): Space Grotesk for text, JetBrains Mono for numbers and readout labels; amber `#b7791f` (light) / `#e8b45a` (dark) is the only signal color; green/amber/red reserved for status.
- Accessibility: WCAG 2.2 AA in both themes; full keyboard use; `prefers-reduced-motion` turns motion off.
- Data files are written with `formatJson` (`src/canonical.ts`) from a scratch script outside the repo.

## Review Focus

1. A card with no public offer (`offers: null`, or `offers` without `public`): no standing badge, the summary says "no public welcome offer recorded", the card is left out of the bonus index and "offers at their high". (Tasks 7, 9)
2. An offer whose tiers mix points with a certificate or statement credit (Hilton "130,000 points + a Free Night Reward"): the bonus index counts only points rewards; the summary and terms name the extra reward. (Tasks 7, 9)
3. A card that is `closed-to-new` or `discontinued`: its page says so in the summary and it is left out of the bonus index, "offers at their high" and the cards index default filter. (Tasks 7, 8, 9)
4. An event whose `effective` is a window that contains today (pending): it is neither in "what changed" nor in "coming up" until the window ends; it shows on the card timeline marked "date uncertain". (Tasks 7, 9)
5. The watcher's `status` files are missing or unreadable at build time: the build succeeds, freshness marks and "verified this week" are left off (not shown as zero). (Tasks 9, 12)

---

## Phase 0: Offer end dates (§3)

### Task 1: `ends` on an offer in the format

**Files:**
- Modify: `schema/v0/card.state.schema.json` (`$defs.offer`)
- Modify: `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§4 card offers: add the field)
- Test: `src/schema.test.ts`

**Interfaces:**
- Produces: an offer object may carry `ends: "YYYY-MM-DD"`. Absent means no end date known.

- [ ] **Step 1: Write the failing tests**

Add to `src/schema.test.ts` (reuse the file's existing helper that validates a card state; read the top of the file for its name and the minimal valid card fixture it uses):

```ts
test("an offer may carry an end date", () => {
  const card = validCardState();
  card.offers = { public: { tiers: [tier(60000)], eligibility_text: null, via: null, ends: "2027-01-13" } };
  assert.deepEqual(cardStateErrors(card), []);
});

test("an offer end date must be a full date", () => {
  const card = validCardState();
  card.offers = { public: { tiers: [tier(60000)], eligibility_text: null, via: null, ends: "2027-01" } };
  assert.notDeepEqual(cardStateErrors(card), []);
});
```

If the file has no `validCardState`/`tier`/`cardStateErrors` helpers, add them at the top of the new tests using the existing validator factory (`createSchemaValidator` in `src/schema.ts`) and a copy of a real card state, e.g. `data/us/cards/chase/sapphire-reserve.json`'s `initial.state`, with `tier(points)` returning `{ spend: { amount: 400000, currency: "USD" }, months: 3, rewards: [{ type: "points", points, program: "us/programs/chase-ur" }] }`.

- [ ] **Step 2: Run them and watch them fail**

Run: `node --import tsx --test src/schema.test.ts`
Expected: the first test FAILS (additional property `ends`); the second passes for the wrong reason or fails — either way, not both green.

- [ ] **Step 3: Add the field**

In `schema/v0/card.state.schema.json`, `$defs.offer.properties`, add:

```json
"ends": { "$ref": "common.schema.json#/$defs/fullDate" }
```

Leave `required` unchanged (`["tiers", "eligibility_text", "via"]`).

In the v1 design §4, where the offer fields are described, add: "`ends` (optional): the last day the offer can be opened, `YYYY-MM-DD`, when the issuer states one. Absent means no end date is known."

- [ ] **Step 4: Run the tests and the gate**

Run: `node --import tsx --test src/schema.test.ts && npm test && npm run typecheck && npm run validate`
Expected: all pass; existing data still validates (no offer carries `ends` yet).

- [ ] **Step 5: Commit**

```bash
git add schema/v0/card.state.schema.json src/schema.test.ts docs/superpowers/specs/2026-11-29-open-points-v1-design.md
git commit -m "feat(schema): an offer may record its end date

Limited-time offers state when they end ('Offer ends 1/13/2027'); the
format had nowhere to put it, so the site couldn't tell a limited offer
from the standing one. Optional, so every existing offer still reads as
'no end date known'.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 2: Extract and verify the end date

**Files:**
- Modify: `pipelines/extract/schema.ts` (`public_offer.value`)
- Modify: `pipelines/extract/claude.ts` (`public_offer` prompt line)
- Modify: `pipelines/extract/verify.ts` (offer check)
- Modify: `pipelines/extract/facts.ts` (`toCardFacts` offer, `CardFacts` type)
- Test: `pipelines/extract/verify.test.ts`, `pipelines/extract/facts.test.ts`

**Interfaces:**
- Consumes: Task 1's `ends` field.
- Produces: `ExtractedCard.public_offer.value.ends?: string | null`; `statesDate(quote: string, isoDate: string): boolean` exported from `verify.ts`; `CardFacts.offers.public.ends?: string`.

- [ ] **Step 1: Write the failing tests**

`pipelines/extract/verify.test.ts`:

```ts
test("an offer end date is kept when the quote states it", () => {
  const extracted = sample();
  extracted.public_offer = {
    value: { points: 130000, spend_minor: 300000, currency: "USD", months: 6, ends: "2027-01-13" },
    quote: "Earn 130,000 Hilton Honors Bonus Points after you spend $3,000 in the first 6 months. Offer ends 1/13/2027.",
  };
  const { extracted: out } = verifyQuotes(extracted, extracted.public_offer.quote);
  assert.equal(out.public_offer.value?.ends, "2027-01-13");
});

test("an offer end date the quote doesn't state is dropped, and the offer kept", () => {
  const extracted = sample();
  extracted.public_offer = {
    value: { points: 130000, spend_minor: 300000, currency: "USD", months: 6, ends: "2027-01-13" },
    quote: "Earn 130,000 Hilton Honors Bonus Points after you spend $3,000 in the first 6 months.",
  };
  const { extracted: out, dropped } = verifyQuotes(extracted, extracted.public_offer.quote);
  assert.equal(out.public_offer.value?.points, 130000);
  assert.equal(out.public_offer.value?.ends, null);
  assert.ok(dropped.includes("public_offer.ends"));
});

test("dates are recognized in the forms issuers print", () => {
  for (const quote of ["Offer ends 1/13/2027.", "ends 01/13/27", "Apply by January 13, 2027", "through Jan. 13, 2027"]) {
    assert.ok(statesDate(quote, "2027-01-13"), quote);
  }
  assert.ok(!statesDate("Offer ends 1/14/2027.", "2027-01-13"));
});
```

`sample()` is the fixture helper already used in `verify.test.ts` (see `pipelines/extract/fixtures.ts`); if its name differs, use the existing one.

`pipelines/extract/facts.test.ts`:

```ts
test("an offer's end date carries into the facts", () => {
  const extracted = sample();
  extracted.public_offer.value = { points: 60000, spend_minor: 400000, currency: "USD", months: 3, ends: "2027-01-13" };
  assert.equal(toCardFacts(extracted, "us/programs/chase-ur").offers?.public.ends, "2027-01-13");
});

test("an offer without an end date has no ends field", () => {
  const extracted = sample();
  extracted.public_offer.value = { points: 60000, spend_minor: 400000, currency: "USD", months: 3, ends: null };
  assert.equal("ends" in (toCardFacts(extracted, "us/programs/chase-ur").offers?.public ?? {}), false);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `node --import tsx --test pipelines/extract/verify.test.ts pipelines/extract/facts.test.ts`
Expected: FAIL (`statesDate` not exported; `ends` not carried).

- [ ] **Step 3: Implement**

`pipelines/extract/schema.ts`, inside `public_offer.value`'s object, after `up_to`:

```ts
ends: z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .optional()
  .describe("The last day to apply for this offer, YYYY-MM-DD, only when the page states it ('Offer ends 1/13/2027'); otherwise null"),
```

`pipelines/extract/claude.ts`, replace the `public_offer` line with:

```
public_offer is the welcome bonus shown to the general public on this page. If the page states the bonus as a ceiling ('as high as', 'up to'), set up_to true. If the page states when the offer ends ('Offer ends 1/13/2027', 'apply by January 13, 2027'), give that date as ends (YYYY-MM-DD) and include it in the quote; otherwise ends is null.
```

`pipelines/extract/verify.ts`, add and export:

```ts
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function statesDate(quote: string, isoDate: string): boolean {
  const [year, month, day] = isoDate.split("-").map(Number);
  const text = quote.toLowerCase().replace(/\s+/g, " ");
  const yy = String(year).slice(2);
  const numeric = new RegExp(`(^|\\D)0?${month}/0?${day}/(${year}|${yy})(\\D|$)`);
  if (numeric.test(text)) return true;
  const name = MONTHS[month - 1];
  const named = new RegExp(`(^|\\W)(${name}|${name.slice(0, 3)}\\.?) ${day}(st|nd|rd|th)?,? ${year}(\\D|$)`);
  return named.test(text);
}
```

In `verifyQuotes`, after the existing `check("public_offer", …)` line:

```ts
if (offer.value !== null && offer.value.ends) {
  const ends = offer.value.ends;
  if (!(offer.quote && statesDate(offer.quote, ends))) {
    offer.value.ends = null;
    dropped.push("public_offer.ends");
    rejected.push({ field: "public_offer.ends", quote: offer.quote });
  }
}
```

`pipelines/extract/facts.ts`: add `ends?: string` to the offer type inside `CardFacts` (next to `tiers`), and in `toCardFacts` build the public offer as:

```ts
public: {
  tiers: [ /* unchanged */ ],
  eligibility_text: null,
  via: null,
  ...(offer.ends ? { ends: offer.ends } : {}),
},
```

- [ ] **Step 4: Run the tests and the gate**

Run: `node --import tsx --test pipelines/extract/verify.test.ts pipelines/extract/facts.test.ts && npm test && npm run typecheck && npm run validate`
Expected: all pass. (Stored extractions are keyed on the prompt, so the next backfill re-extracts; that's expected.)

- [ ] **Step 5: Commit**

```bash
git add pipelines/extract/schema.ts pipelines/extract/claude.ts pipelines/extract/verify.ts pipelines/extract/facts.ts pipelines/extract/verify.test.ts pipelines/extract/facts.test.ts
git commit -m "feat(extract): read an offer's end date, kept only when the quote states it

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 3: End dates for offers known to end

**Files:**
- Modify: `data/us/cards/amex/hilton-honors.json`, `hilton-surpass.json`, `hilton-honors-business.json` (the 2026-09-10 offer events from #379)

**Interfaces:**
- Consumes: Task 1's `ends`.

- [ ] **Step 1: Confirm the date on the issuer's pages**

Read each card's Amex page (the `links.official` URL in its file) with our normal client; respect robots.txt; no user-agent spoofing. Find the sentence that states the offer's end date (lead triage found "ending 1/13/2027"). If a page doesn't state it, leave that card unchanged and say so in the PR.

- [ ] **Step 2: Add `ends` to the offer event's `to` value**

From a scratch script outside the repo (formatJson), for each confirmed card: in the event with key `2026-09-offers-public`, set `changes[0].to.ends = "2027-01-13"` (it is a `set` on `/offers/public`), and add a source `{ accessed: "<today>", archive_url: null, kind: "official-page", quote: "<verbatim sentence stating the end date>", type: "primary", url: "<card page>" }` unless an existing source's quote already states the date.

- [ ] **Step 3: Validate and check the replayed state**

Run: `npm run validate && npx tsx scripts/as-of.ts us/cards/amex/hilton-surpass 2026-12-09` (check the script's usage line first; any equivalent replay works)
Expected: valid; the current public offer shows `"ends": "2027-01-13"`.

- [ ] **Step 4: Commit**

```bash
git add data/us/cards/amex/hilton-honors.json data/us/cards/amex/hilton-surpass.json data/us/cards/amex/hilton-honors-business.json
git commit -m "data(cards): Hilton Amex offers end 2027-01-13

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Phase 1: Foundation

### File structure

```
site/
  package.json            Astro and font dependencies (exact versions)
  astro.config.mjs        static output, site URL, trailing slashes
  tsconfig.json           extends astro/tsconfigs/strict
  public/CNAME            op.iexj.com
  scripts/favicons.ts     renders the mark to favicon.ico / PNGs
  scripts/check.ts        build checks (pages, links, meta, JSON-LD, sitemap)
  src/
    lib/data.ts           loads the dataset once for the build; build info (commit, data date)
    lib/status.ts         reads the watcher's status files (optional)
    lib/format.ts         money, points, dates, counts
    lib/seo.ts            titles, descriptions, JSON-LD builders
    model/events.ts       flatten every timeline's events with dates and kinds
    model/card.ts         card page view model
    model/standing.ts     offer standing ("highest recorded" / above / below usual)
    model/board.ts        home board view model
    model/cards-index.ts  cards index rows
    model/*.test.ts       node:test, run by the root `npm test`
    styles/tokens.css     design tokens, light and dark
    styles/base.css       element styles, layout, panels, tables
    components/*.astro    Header, Footer, Panel, Readout, Badge, Sparkline, Timeline, Flap, ThemeToggle, JsonLd
    layouts/Base.astro    <head>, header, footer
    pages/index.astro     home board
    pages/cards/index.astro
    pages/cards/[issuer]/[slug].astro
    pages/about.astro
    pages/404.astro
    pages/sitemap.xml.ts
    pages/robots.txt.ts
.github/workflows/site.yml
```

### Task 4: Site scaffold that builds from the library

**Files:**
- Create: `site/package.json`, `site/astro.config.mjs`, `site/tsconfig.json`, `site/src/lib/data.ts`, `site/src/lib/data.test.ts`, `site/src/pages/index.astro` (placeholder), `site/public/CNAME`
- Modify: root `package.json` (scripts `site:build`, `site:dev`, `site:check`; `test` glob adds `"site/src/**/*.test.ts"`), root `tsconfig.json` (`include` adds `"site/src/model/**/*.ts"`, `"site/src/lib/**/*.ts"`), `.gitignore` (`site/dist/`, `site/node_modules/`, `site/.astro/`)

**Interfaces:**
- Produces: `site/src/lib/data.ts`:
  - `export function siteData(): SiteData` — loads once per process.
  - `export interface SiteData { dataset: Dataset; today: string; commit: string; dataDate: string }` — `today` from `OP_TODAY` env (for reproducible builds) else the UTC date; `commit` from `OP_COMMIT` env else `git rev-parse --short HEAD`; `dataDate` = date of the newest commit touching `data/` (`git log -1 --format=%cs -- data`), from `OP_DATA_DATE` env when set.
  - `export function buildInfo(env: Record<string, string | undefined>, git: (args: string[]) => string, now: Date): { today: string; commit: string; dataDate: string }` — pure, tested.

- [ ] **Step 1: Write the failing test**

`site/src/lib/data.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildInfo } from "./data.js";

test("build info comes from the environment when set", () => {
  const info = buildInfo({ OP_TODAY: "2026-12-09", OP_COMMIT: "afa3cf7", OP_DATA_DATE: "2026-12-08" }, () => assert.fail("git not needed"), new Date("2030-01-01"));
  assert.deepEqual(info, { today: "2026-12-09", commit: "afa3cf7", dataDate: "2026-12-08" });
});

test("build info falls back to git and the clock", () => {
  const git = (args: string[]) => (args[0] === "rev-parse" ? "abc1234\n" : "2026-12-07\n");
  assert.deepEqual(buildInfo({}, git, new Date("2026-12-09T23:30:00Z")), { today: "2026-12-09", commit: "abc1234", dataDate: "2026-12-07" });
});

test("an OP_TODAY that isn't a real date is refused", () => {
  assert.throws(() => buildInfo({ OP_TODAY: "2026-13-01" }, () => "x", new Date()), /OP_TODAY/);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --import tsx --test site/src/lib/data.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement the loader and scaffold**

`site/src/lib/data.ts`:

```ts
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset, type Dataset } from "../../../src/dataset.js";
import { isValidFullDate } from "../../../src/dates.js";

export interface SiteData {
  dataset: Dataset;
  today: string;
  commit: string;
  dataDate: string;
}

export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

export function buildInfo(
  env: Record<string, string | undefined>,
  git: (args: string[]) => string,
  now: Date,
): { today: string; commit: string; dataDate: string } {
  const today = env.OP_TODAY ?? now.toISOString().slice(0, 10);
  if (!isValidFullDate(today)) throw new Error(`OP_TODAY must be a real YYYY-MM-DD date, got "${today}"`);
  const commit = env.OP_COMMIT ?? git(["rev-parse", "--short", "HEAD"]).trim();
  const dataDate = env.OP_DATA_DATE ?? git(["log", "-1", "--format=%cs", "--", "data"]).trim();
  return { today, commit, dataDate };
}

let cached: SiteData | undefined;

export function siteData(): SiteData {
  if (cached) return cached;
  const git = (args: string[]) => execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" });
  const { dataset, issues } = loadDataset(join(REPO_ROOT, "data"));
  if (issues.length > 0) throw new Error(`The dataset has issues; run npm run validate:\n${issues.map((i) => `${i.file}: ${i.message}`).join("\n")}`);
  cached = { dataset, ...buildInfo(process.env, git, new Date()) };
  return cached;
}
```

`site/package.json` (install with `npm install --save-exact astro @fontsource-variable/space-grotesk @fontsource/jetbrains-mono sharp` inside `site/`, then confirm each resolved version is at least two weeks old with `npm view <pkg> time --json`; pin an older one if not):

```json
{
  "name": "open-points-site",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "astro dev",
    "build": "astro build",
    "check": "tsx scripts/check.ts"
  }
}
```

`site/astro.config.mjs`:

```js
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://op.iexj.com",
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  vite: { server: { fs: { allow: [".."] } } },
});
```

`site/tsconfig.json`:

```json
{ "extends": "astro/tsconfigs/strict", "include": ["src", "scripts", ".astro/types.d.ts"] }
```

`site/public/CNAME`: one line, `op.iexj.com`.

`site/src/pages/index.astro` (placeholder, replaced in Task 10):

```astro
---
import { siteData } from "../lib/data";
const { dataset } = siteData();
const cards = [...dataset.entities.values()].filter((e) => e.kind === "card").length;
---
<p>{cards} cards</p>
```

Root `package.json` scripts:

```json
"site:dev": "npm --prefix site run dev",
"site:build": "npm --prefix site run build",
"site:check": "npm --prefix site run check"
```

and the `test` script becomes:

```json
"test": "node --import tsx --test \"src/**/*.test.ts\" \"pipelines/**/*.test.ts\" \"site/src/**/*.test.ts\""
```

Root `tsconfig.json` `include` adds `"site/src/model/**/*.ts"` and `"site/src/lib/**/*.ts"`. `.gitignore` adds `site/dist/`, `site/node_modules/`, `site/.astro/`.

- [ ] **Step 4: Run the tests, typecheck and a build**

Run: `node --import tsx --test site/src/lib/data.test.ts && npm test && npm run typecheck && npm --prefix site install && npm run site:build && cat site/dist/index.html`
Expected: tests pass; the build writes `site/dist/index.html` containing "97 cards" (or the current count).

- [ ] **Step 5: Commit**

```bash
git add site/package.json site/package-lock.json site/astro.config.mjs site/tsconfig.json site/public/CNAME site/src/lib/data.ts site/src/lib/data.test.ts site/src/pages/index.astro package.json tsconfig.json .gitignore
git commit -m "feat(site): Astro scaffold that builds from the library

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 5: Design system and layout

**Files:**
- Create: `site/src/styles/tokens.css`, `site/src/styles/base.css`, `site/src/lib/format.ts`, `site/src/lib/format.test.ts`, `site/src/lib/sparkline.ts`, `site/src/lib/sparkline.test.ts`, `site/src/components/{Header,Footer,Panel,Readout,Badge,Sparkline,Flap,ThemeToggle}.astro`, `site/src/layouts/Base.astro`

**Interfaces:**
- Produces:
  - `format.ts`: `money(cents: number | null | undefined): string` ("$795", "$6,000", "Not recorded" for null/undefined); `points(n: number): string` ("125,000"); `pointsShort(n: number): string` ("125K", "1.5K"); `date(iso: string): string` ("Dec 9, 2026"); `monthDay(iso: string): string` ("Dec 9"); `daysUntil(fromIso: string, toIso: string): number`.
  - `sparkline.ts`: `sparklinePath(values: number[], width: number, height: number, pad?: number): { points: string; last: { x: number; y: number } } | null` — null for fewer than 2 values; a flat series draws a horizontal line at mid-height.
  - `Base.astro` props: `{ title: string; description: string; path: string; jsonLd?: object[] }`.

- [ ] **Step 1: Write the failing tests**

`site/src/lib/format.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { daysUntil, money, monthDay, points, pointsShort, date } from "./format.js";

test("money formats cents as whole dollars and says when it's unknown", () => {
  assert.equal(money(79500), "$795");
  assert.equal(money(600000), "$6,000");
  assert.equal(money(9950), "$99.50");
  assert.equal(money(null), "Not recorded");
});

test("points and short points", () => {
  assert.equal(points(125000), "125,000");
  assert.equal(pointsShort(125000), "125K");
  assert.equal(pointsShort(1500), "1.5K");
  assert.equal(pointsShort(900), "900");
});

test("dates read the US way, in UTC", () => {
  assert.equal(date("2026-12-09"), "Dec 9, 2026");
  assert.equal(monthDay("2027-01-13"), "Jan 13");
  assert.equal(daysUntil("2026-12-09", "2026-12-16"), 7);
});
```

`site/src/lib/sparkline.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { sparklinePath } from "./sparkline.js";

test("a sparkline is drawn to scale inside the padding", () => {
  const s = sparklinePath([0, 50, 100], 100, 20, 2);
  assert.equal(s?.points, "2,18 50,10 98,2");
  assert.deepEqual(s?.last, { x: 98, y: 2 });
});

test("a flat series is a line at mid-height, and one value draws nothing", () => {
  assert.equal(sparklinePath([5, 5], 100, 20, 0)?.points, "0,10 100,10");
  assert.equal(sparklinePath([5], 100, 20), null);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `node --import tsx --test site/src/lib/format.test.ts site/src/lib/sparkline.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement the helpers**

`site/src/lib/format.ts`:

```ts
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function money(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "Not recorded";
  const dollars = cents / 100;
  const whole = Number.isInteger(dollars);
  return `$${dollars.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function points(n: number): string {
  return n.toLocaleString("en-US");
}

export function pointsShort(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  return `${Number.isInteger(k) ? k : Number(k.toFixed(1))}K`;
}

function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.split("-").map(Number);
  return [y, m, d];
}

export function date(iso: string): string {
  const [y, m, d] = parts(iso);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

export function monthDay(iso: string): string {
  const [, m, d] = parts(iso);
  return `${MONTHS[m - 1]} ${d}`;
}

export function daysUntil(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}
```

`site/src/lib/sparkline.ts`:

```ts
export function sparklinePath(values: number[], width: number, height: number, pad = 2): { points: string; last: { x: number; y: number } } | null {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const xStep = (width - 2 * pad) / (values.length - 1);
  const y = (v: number) => (max === min ? height / 2 : pad + (height - 2 * pad) * (1 - (v - min) / (max - min)));
  const coords = values.map((v, i) => ({ x: Math.round((pad + i * xStep) * 100) / 100, y: Math.round(y(v) * 100) / 100 }));
  return { points: coords.map((c) => `${c.x},${c.y}`).join(" "), last: coords[coords.length - 1] };
}
```

- [ ] **Step 4: Run the helper tests**

Run: `node --import tsx --test site/src/lib/format.test.ts site/src/lib/sparkline.test.ts`
Expected: PASS.

- [ ] **Step 5: Build the tokens, base styles and components**

`site/src/styles/tokens.css` — the full light palette on `:root`, redefined for dark under both `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { … } }` and `:root[data-theme="dark"] { … }`, with `color-scheme` set in each:

```css
/* Instrument panels on a light ledger ground; dark is the cockpit. */
@import "@fontsource-variable/space-grotesk";
@import "@fontsource/jetbrains-mono/400.css";
@import "@fontsource/jetbrains-mono/500.css";

:root {
  color-scheme: light;
  --ground: #f4f5f3;
  --panel: #ffffff;
  --line: #e0e3df;
  --line-strong: #c9cec8;
  --ink: #141a18;
  --ink-2: #5e6864;
  --signal: #b7791f;
  --signal-ink: #8a5a12;
  --signal-bg: #fbf1de;
  --good: #1d6b4f;
  --good-bg: #e7efe9;
  --warn: #9a6514;
  --bad: #a33a2a;
  --focus: #2b54d6;
  --f-text: "Space Grotesk Variable", system-ui, -apple-system, "Segoe UI", sans-serif;
  --f-num: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace;
  --s1: 4px; --s2: 8px; --s3: 12px; --s4: 16px; --s5: 24px; --s6: 32px; --s7: 48px; --s8: 64px;
  --r-panel: 8px; --r-chip: 4px;
  --measure: 68ch;
  --page: 1200px;
  --gutter: max(16px, env(safe-area-inset-left, 0px));
  --ease: cubic-bezier(0.16, 1, 0.3, 1);
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --ground: #0f1416; --panel: #141b1d; --line: #232c2f; --line-strong: #2c3639;
    --ink: #e7ecea; --ink-2: #8d9a97;
    --signal: #e8b45a; --signal-ink: #e8b45a; --signal-bg: rgba(232, 180, 90, 0.14);
    --good: #5cc39a; --good-bg: rgba(92, 195, 154, 0.14); --warn: #e0a44a; --bad: #ef7d6b; --focus: #8fb0ff;
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --ground: #0f1416; --panel: #141b1d; --line: #232c2f; --line-strong: #2c3639;
  --ink: #e7ecea; --ink-2: #8d9a97;
  --signal: #e8b45a; --signal-ink: #e8b45a; --signal-bg: rgba(232, 180, 90, 0.14);
  --good: #5cc39a; --good-bg: rgba(92, 195, 154, 0.14); --warn: #e0a44a; --bad: #ef7d6b; --focus: #8fb0ff;
}
```

`site/src/styles/base.css`: `body` background `var(--ground)`, color `var(--ink)`, font `var(--f-text)`; a `.wrap` with `max-width: var(--page)` and `padding-inline: var(--gutter)`; `.panel` (background `--panel`, 1px `--line` border, `--r-panel` radius, `var(--s3)` padding); `.label` (mono, 10px, uppercase, `letter-spacing: .07em`, `--ink-2`); `.num` (mono, `font-variant-numeric: tabular-nums`); `.badge` and `.badge--signal` (`--signal-bg` / `--signal-ink`); tables (`border-collapse`, hairline rows, numeric columns right-aligned, wrapped in `.table-wrap { overflow-x: auto }`); `:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px }`; grid helpers using `gap` (`.grid-4`, `.grid-3`, `.grid-2`) that stack to one column under 720px; `h1`/`h2` with `text-wrap: balance`; `@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important } }`.

Components (each one file, props typed, styles scoped, colors only from tokens):
- `Header.astro`: wordmark `open<b>/</b>points` (the slash in `--signal`), nav links (Phase 1: Cards, About), `ThemeToggle`. A `<a class="skip" href="#main">Skip to content</a>` first in the body.
- `Footer.astro`: "Data as of {date(dataDate)} · commit {commit}" linking `https://github.com/momentmaker/open-points/commit/{commit}`; license line "Data: open-points (ODbL) · Code: MIT"; "Made by iexj" linking `https://iexj.com`.
- `Panel.astro` (`label?: string`, slot), `Readout.astro` (`label`, `value`, `sub?`), `Badge.astro` (`tone: "signal" | "good" | "neutral"`, slot).
- `Sparkline.astro` (`values: number[]`, `width`, `height`, `label: string`): renders `sparklinePath`; `<svg role="img" aria-label={label}>` with a `<title>`, polyline stroke `var(--signal)`, end dot; renders nothing when the path is null.
- `Flap.astro` (`text: string`): each character in a mono cell; a CSS flip animation on load (disabled under reduced motion); the full text in an `aria-label` and the cells `aria-hidden`.
- `ThemeToggle.astro`: a button cycling system → light → dark, storing the choice in `localStorage` under `op-theme` (wrapped in try/catch) and setting `document.documentElement.dataset.theme`; an inline script in `Base.astro`'s `<head>` applies the stored theme before first paint.

`site/src/layouts/Base.astro`: `<html lang="en">`, charset, viewport (`width=device-width, initial-scale=1, viewport-fit=cover`), `<title>{title} · open-points</title>` (the home page passes the full title), `<meta name="description">`, `<link rel="canonical" href={new URL(path, Astro.site)}>`, Open Graph `og:title`/`og:description`/`og:url`/`og:type`/`og:site_name`, `twitter:card` `summary`, the favicon links from Task 6, the theme script, `jsonLd` entries as `<script type="application/ld+json">` (via `JsonLd.astro`, which `JSON.stringify`s and escapes `</`), then Header, `<main id="main">`, slot, Footer.

- [ ] **Step 6: Build and look**

Run: `npm run site:build`, then `npx --prefix site astro preview` and open the home page at desktop and phone widths in light and dark (the OS setting and the toggle).
Expected: tokens apply, no horizontal scroll at 380px, focus is visible, the toggle works and survives a reload.

- [ ] **Step 7: Commit**

```bash
git add site/src/styles site/src/lib/format.ts site/src/lib/format.test.ts site/src/lib/sparkline.ts site/src/lib/sparkline.test.ts site/src/components site/src/layouts
git commit -m "feat(site): design tokens, layout and base components

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 6: The mark and favicons

**Files:**
- Create: `site/src/assets/mark.svg`, `site/scripts/favicons.ts`, `site/scripts/ico.ts`, `site/scripts/ico.test.ts`, `site/public/site.webmanifest`
- Modify: `site/package.json` (`"prebuild": "tsx scripts/favicons.ts"`), `site/src/layouts/Base.astro` (icon links), root `package.json` `test` glob adds `"site/scripts/**/*.test.ts"`

**Interfaces:**
- Produces: `packIco(pngs: { size: number; data: Buffer }[]): Buffer` — an ICO container holding PNG images. Generated into `site/public/`: `favicon.ico` (16, 32, 48), `favicon.svg`, `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`.

- [ ] **Step 1: Write the failing test**

`site/scripts/ico.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { packIco } from "./ico.js";

test("an ICO file holds each PNG with a correct directory", () => {
  const a = Buffer.from([1, 2, 3]);
  const b = Buffer.from([4, 5]);
  const ico = packIco([{ size: 16, data: a }, { size: 256, data: b }]);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 2);
  assert.equal(ico.readUInt8(6), 16);
  assert.equal(ico.readUInt8(6 + 16), 0, "256 is written as 0");
  assert.equal(ico.readUInt32LE(6 + 8), 3, "first image length");
  assert.equal(ico.readUInt32LE(6 + 12), 6 + 2 * 16, "first image offset");
  assert.deepEqual([...ico.subarray(38, 41)], [1, 2, 3]);
  assert.deepEqual([...ico.subarray(41)], [4, 5]);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --import tsx --test site/scripts/ico.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement**

`site/scripts/ico.ts`:

```ts
export function packIco(pngs: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach((png, i) => {
    const at = i * 16;
    dir.writeUInt8(png.size >= 256 ? 0 : png.size, at);
    dir.writeUInt8(png.size >= 256 ? 0 : png.size, at + 1);
    dir.writeUInt8(0, at + 2);
    dir.writeUInt8(0, at + 3);
    dir.writeUInt16LE(1, at + 4);
    dir.writeUInt16LE(32, at + 6);
    dir.writeUInt32LE(png.data.length, at + 8);
    dir.writeUInt32LE(offset, at + 12);
    offset += png.data.length;
  });
  return Buffer.concat([header, dir, ...pngs.map((p) => p.data)]);
}
```

`site/src/assets/mark.svg`: a 48×48 viewBox, rounded square (rx 10) in `#0f1416`, an amber (`#e8b45a`) slash from (30, 9) to (18, 39), stroke-width 6, round caps. The `favicon.svg` copy adds `<style>@media (prefers-color-scheme: light){ .ground{ fill:#141a18 } }</style>` so it stays legible on light browser chrome.

`site/scripts/favicons.ts`: read `mark.svg` with `sharp`, render PNGs at 16, 32, 48, 180, 192 and 512 (`sharp(svg, { density: 384 }).resize(n, n).png()`), write `public/favicon.ico` via `packIco` (16, 32, 48), `public/apple-touch-icon.png` (180), `public/icon-192.png`, `public/icon-512.png`, and copy the SVG to `public/favicon.svg`. Add these generated files to `site/.gitignore` (they're rebuilt every build).

`site/public/site.webmanifest`:

```json
{
  "name": "open-points",
  "short_name": "open-points",
  "icons": [
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ],
  "theme_color": "#0f1416",
  "background_color": "#f4f5f3",
  "display": "browser"
}
```

`Base.astro` `<head>`:

```html
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
```

- [ ] **Step 4: Run the test and a build**

Run: `node --import tsx --test site/scripts/ico.test.ts && npm run site:build && file site/dist/favicon.ico site/dist/apple-touch-icon.png`
Expected: PASS; `favicon.ico` is "MS Windows icon resource - 3 icons"; the PNG is 180 x 180.

- [ ] **Step 5: Commit**

```bash
git add site/src/assets/mark.svg site/scripts/favicons.ts site/scripts/ico.ts site/scripts/ico.test.ts site/public/site.webmanifest site/.gitignore site/package.json site/src/layouts/Base.astro package.json
git commit -m "feat(site): the open/points mark and a full favicon set

Google reads the home page's rel=icon and falls back to /favicon.ico; it
wants a square icon of at least 48 px at a stable, crawlable URL.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 7: Card view model

**Files:**
- Create: `site/src/model/events.ts`, `site/src/model/events.test.ts`, `site/src/model/standing.ts`, `site/src/model/standing.test.ts`, `site/src/model/card.ts`, `site/src/model/card.test.ts`, `site/src/model/fixtures.ts`

**Interfaces:**
- Consumes: `Dataset`, `stateOf`, `asOf`, `replaySteps`, `toWindow`, `rulesGoverning`, `Timeline`, `TimelineEvent`, `Source` from `src/`.
- Produces:
  - `events.ts`:
    ```ts
    export type EventKind = "offer" | "fee" | "earn" | "partner" | "chart" | "other";
    export interface DatedEvent {
      entityId: string; entityKind: Kind; key: string;
      start: string; end: string;           // toWindow(effective): equal for an exact date
      exact: boolean;                        // start === end
      audience: "new" | "existing" | "all";
      kind: EventKind;                       // from the first change's path: /offers→offer, /annual_fee→fee, /earn→earn, /bookable or transfers→partner, award-chart entity→chart
      paths: string[]; sources: Source[]; note: string | null;
    }
    export function datedEvents(dataset: Dataset): DatedEvent[];          // every timeline event, sorted by end, then entityId, then key
    export function happened(e: DatedEvent, today: string): boolean;      // e.end <= today
    export function upcoming(e: DatedEvent, today: string): boolean;      // e.start > today
    ```
  - `standing.ts`:
    ```ts
    export type Standing = { kind: "highest"; count: number; since: string } | { kind: "above-usual" | "below-usual"; usual: number; count: number; since: string } | { kind: "usual"; count: number; since: string } | null;
    export function offerPoints(offer: unknown): number | null;   // total points across tiers, points rewards only; null when none
    export function offerHistory(timeline: Timeline, today: string): { date: string; points: number }[]; // distinct public-offer points for new applicants whose event window ended by today, in order, each with the date it took effect (window start)
    export function standing(history: { date: string; points: number }[]): Standing; // last entry is current; null when fewer than 2 entries
    ```
  - `card.ts`:
    ```ts
    export interface CardView {
      id: string; issuer: string; slug: string; name: string; issuerName: string; network: string | null; programId: string; programName: string;
      status: "active" | "closed-to-new" | "product-change-only" | "discontinued";
      fee: { cents: number | null; firstYearWaived: boolean };
      fxBps: number | null;
      offer: { points: number | null; extras: string[]; spendCents: number | null; months: number | null; upTo: boolean; ends: string | null } | null;
      standing: Standing;
      offerSeries: { date: string; points: number }[];
      feeSeries: { date: string; cents: number }[];
      earn: { category: string; label: string; points: number; channel: string }[];
      transfers: { programId: string; programName: string; ratio: string | null }[];
      rules: { id: string; summary: string }[];
      timeline: { start: string; end: string; exact: boolean; audience: string; kind: EventKind; text: string; sources: Source[] }[]; // newest first, includes pending events (exact false)
      verified: string | null;   // last-verified date from the watcher, or null
      summary: string;           // answer-first sentence (§7)
      lastChanged: string;       // newest happened event's end, else initial effective
    }
    export function cardView(dataset: Dataset, id: string, today: string, verified: Record<string, string> | null): CardView;
    ```

- [ ] **Step 1: Write the fixtures and failing tests**

`site/src/model/fixtures.ts` builds a small in-memory `Dataset` (`{ entities: Map }`) from plain objects: one issuer (`us/issuers/test-bank`, name "Test Bank"), one program (`us/programs/test-points`, name "Test Points"), one airline program (`global/programs/test-air`, name "Test Air"), a transfer `us/transfers/test-points/test-air` (ratio `{ from: 1, to: 1 }`, status active), and helper `card(id, initialState, events)` producing a card `Entity` with `kind: "card"`, `json: Timeline`. Base card state copies the shape of `data/us/cards/chase/sapphire-reserve.json`'s initial state with the program set to `us/programs/test-points`.

`site/src/model/standing.test.ts`:

```ts
test("offer points add every points tier and ignore other rewards", () => {
  const offer = { tiers: [
    { spend: { amount: 300000, currency: "USD" }, months: 6, rewards: [{ type: "points", points: 130000, program: "p" }, { type: "certificate", label: "Free Night Reward" }] },
    { spend: { amount: 1000000, currency: "USD" }, months: 12, rewards: [{ type: "points", points: 20000, program: "p" }] },
  ], eligibility_text: null, via: null };
  assert.equal(offerPoints(offer), 150000);
  assert.equal(offerPoints({ tiers: [{ spend: { amount: 1, currency: "USD" }, months: 3, rewards: [{ type: "certificate", label: "x" }] }], eligibility_text: null, via: null }), null);
});

test("the highest recorded offer is named with its basis", () => {
  const s = standing([{ date: "2019-01-01", points: 50000 }, { date: "2021-01-01", points: 60000 }, { date: "2026-10-01", points: 125000 }]);
  assert.deepEqual(s, { kind: "highest", count: 3, since: "2019-01-01" });
});

test("below the usual offer uses the most common value, ties to the more recent", () => {
  const s = standing([{ date: "2019-01-01", points: 75000 }, { date: "2020-01-01", points: 60000 }, { date: "2021-01-01", points: 75000 }, { date: "2022-01-01", points: 60000 }, { date: "2026-01-01", points: 50000 }]);
  assert.deepEqual(s, { kind: "below-usual", usual: 60000, count: 5, since: "2019-01-01" });
});

test("no badge with fewer than two offers", () => {
  assert.equal(standing([{ date: "2026-01-01", points: 60000 }]), null);
});
```

`site/src/model/card.test.ts` (Review Focus 1–4 live here):

```ts
test("the summary states fee and offer with the date, answer first", () => {
  const view = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(view.summary, "As of Dec 9, 2026, the Test Bank Premier has a $795 annual fee and a 125,000-point welcome offer after $6,000 in 3 months, the highest of 3 offers we've recorded since Jan 1, 2019. Its points are Test Points, which transfer to 1 program.");
});

test("a card with no public offer says so and has no standing", () => {
  const view = cardView(fixtureDataset({ offers: null }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(view.offer, null);
  assert.equal(view.standing, null);
  assert.match(view.summary, /no public welcome offer recorded/);
});

test("extra rewards and an end date appear on the offer", () => {
  const view = cardView(fixtureDataset({ withFreeNight: true, ends: "2027-01-13" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.deepEqual(view.offer?.extras, ["Free Night Reward"]);
  assert.equal(view.offer?.ends, "2027-01-13");
  assert.match(view.summary, /plus a Free Night Reward/);
  assert.match(view.summary, /ends Jan 13, 2027/);
});

test("a closed card says so first", () => {
  const view = cardView(fixtureDataset({ status: "closed-to-new" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.match(view.summary, /^The Test Bank Premier is closed to new applicants\./);
});

test("an event pending today is on the timeline as uncertain, not in the current terms", () => {
  const view = cardView(fixtureDataset({ pendingFee: { not_before: "2026-12-01", not_after: "2026-12-31", cents: 89500 } }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(view.fee.cents, 79500);
  const pending = view.timeline.find((t) => t.kind === "fee" && !t.exact);
  assert.ok(pending);
  assert.equal(pending.end, "2026-12-31");
});

test("existing-cardholder events are on the timeline with their audience", () => {
  const view = cardView(fixtureDataset({ existingFee: "2025-10-26" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.ok(view.timeline.some((t) => t.audience === "existing" && t.kind === "fee"));
});

test("the watcher's last check is shown when known", () => {
  const view = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", { "us/cards/test-bank/premier": "2026-12-07" });
  assert.equal(view.verified, "2026-12-07");
});
```

`fixtureDataset(opts)` (in `fixtures.ts`) builds the card `us/cards/test-bank/premier` named "Premier" with: initial 2019-01-01 fee 55000, offer 50,000 after $4,000/3 months; event 2021-01-01 offer 60,000; event 2025-06-23 fee 79500; event 2026-10-01 offer 125,000 after $6,000/3 months; options toggle `offers: null` on the latest state, add a certificate reward, set `ends`, set `status`, add a pending fee event with a window, or add an `audience: "existing"` fee event.

`site/src/model/events.test.ts`:

```ts
test("events carry their window, kind and audience, sorted by date", () => {
  const events = datedEvents(fixtureDataset({ pendingFee: { not_before: "2026-12-01", not_after: "2026-12-31", cents: 89500 } }));
  const fee = events.find((e) => e.kind === "fee" && !e.exact);
  assert.deepEqual([fee?.start, fee?.end, fee?.exact], ["2026-12-01", "2026-12-31", false]);
  assert.deepEqual(events.map((e) => e.end), [...events.map((e) => e.end)].sort());
});

test("a pending event has neither happened nor is upcoming", () => {
  const [fee] = datedEvents(fixtureDataset({ pendingFee: { not_before: "2026-12-01", not_after: "2026-12-31", cents: 89500 } })).filter((e) => !e.exact);
  assert.equal(happened(fee, "2026-12-09"), false);
  assert.equal(upcoming(fee, "2026-12-09"), false);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `node --import tsx --test site/src/model/*.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement**

`events.ts`: iterate `dataset.entities` where `TIMELINE_KINDS.has(kind)`; for each `event` in `(json as Timeline).events`, `toWindow(event.effective)` gives `{ start, end }` (read `src/dates.ts` for the exact field names); kind from the entity kind (`award-chart` / `hotel-chart` → `chart`; `transfer` → `partner`) else from `event.changes[0].path` (`/offers` prefix → `offer`, `/annual_fee` → `fee`, `/earn` → `earn`, `/bookable` → `partner`, else `other`).

`standing.ts`:

```ts
type Reward = { type: string; points?: number; label?: string };
type Offer = { tiers?: { rewards?: Reward[] }[] } | null | undefined;

export function offerPoints(offer: unknown): number | null {
  const total = ((offer as Offer)?.tiers ?? []).flatMap((t) => t.rewards ?? []).filter((r) => r.type === "points" && typeof r.points === "number").reduce((sum, r) => sum + (r.points as number), 0);
  return total > 0 ? total : null;
}

export function offerHistory(timeline: Timeline, today: string): { date: string; points: number }[] {
  const { steps } = replaySteps(timeline, "new");
  const windows = new Map([["initial", toWindow(timeline.initial.effective)]]);
  for (const e of timeline.events) windows.set(e.key, toWindow(e.effective));
  const out: { date: string; points: number }[] = [];
  for (const step of steps) {
    const window = windows.get(step.key);
    if (!window || window.end > today) break;
    const offers = step.state.offers as { public?: unknown } | null;
    const pts = offerPoints(offers?.public);
    if (pts === null || out.at(-1)?.points === pts) continue;
    out.push({ date: window.start, points: pts });
  }
  return out;
}

export function standing(history: { date: string; points: number }[]): Standing {
  if (history.length < 2) return null;
  const current = history[history.length - 1].points;
  const count = history.length;
  const since = history[0].date;
  if (history.every((h) => h.points <= current)) return { kind: "highest", count, since };
  const tally = new Map<number, number>();
  history.forEach((h) => tally.set(h.points, (tally.get(h.points) ?? 0) + 1));
  const lastIndex = (p: number) => history.map((h) => h.points).lastIndexOf(p);
  const usual = [...tally.entries()].sort((a, b) => b[1] - a[1] || lastIndex(b[0]) - lastIndex(a[0]))[0][0];
  if (current === usual) return { kind: "usual", count, since };
  return { kind: current > usual ? "above-usual" : "below-usual", usual, count, since };
}
```

`replaySteps` applies events in date order, so the loop stops at the first step whose window hasn't ended by `today`: pending and future offers aren't history yet. Read `src/dates.ts` to confirm `toWindow` returns `{ start, end }` and adjust the field names if they differ.

`card.ts`: current state is `asOf(timeline, today, "new").state` (pending events not applied). Names come from `stateOf` of the issuer and program entities (`name.en`). `offer` from `state.offers?.public` (null when `offers` is null or has no `public`): `points` via `offerPoints`, `extras` are certificate labels and statement credits (`"$X statement credit"`), `spendCents`/`months` from the first tier, `upTo` from any tier, `ends` from the offer. `feeSeries`: like `offerHistory` but for `annual_fee.amount`. `earn`: from `state.earn` entries (`label` from the rate's own label, `category` key). `transfers`: active transfer entities whose `from` is the card's program, with `ratio` formatted `"1:1"` or null when the ratio is null. `rules`: `rulesGoverning(dataset, id, { asOf: today })` mapped to `{ id, summary: state.summary.en }`. `timeline`: this card's `datedEvents` with `end <= today` or pending (start <= today < end), newest first, `text` built from the change: `"Welcome offer: 60,000 → 125,000 points"`, `"Annual fee: $550 → $795"`, `"Earn on dining: 3x → 4x"` (other paths: `"<path> changed"`), with `audience`. `summary` (built from parts; each part only when its data exists):
- closed/discontinued first: `"The {issuer} {name} is closed to new applicants."` / `"… is discontinued."`;
- `"As of {date(today)}, the {issuer} {name} has a {money(fee)} annual fee"` (or `"an annual fee we haven't recorded"`), `" and a {points}-point welcome offer after {money(spend)} in {months} months"` (`"up to "` before the points when `upTo`), `" plus a {extras joined}"`, `", which ends {date(ends)}"`; or `" and no public welcome offer recorded"`;
- standing clause: `", the highest of {count} offers we've recorded since {date(since)}"` / `", above the usual {pointsShort(usual)}"` / `", below the usual {pointsShort(usual)}"`;
- `". Its points are {programName}, which transfer to {n} program(s)."` (omit the transfer clause when n = 0).

Match the exact sentence in the first test.

- [ ] **Step 4: Run the tests and the gate**

Run: `node --import tsx --test site/src/model/*.test.ts && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add site/src/model
git commit -m "feat(site): card view model with offer standing and answer-first summary

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 8: Card pages and the cards index

**Files:**
- Create: `site/src/model/cards-index.ts`, `site/src/model/cards-index.test.ts`, `site/src/lib/seo.ts`, `site/src/lib/seo.test.ts`, `site/src/lib/status.ts`, `site/src/lib/status.test.ts`, `site/src/components/{Timeline,JsonLd}.astro`, `site/src/pages/cards/index.astro`, `site/src/pages/cards/[issuer]/[slug].astro`

**Interfaces:**
- Consumes: `cardView`, `CardView` (Task 7); `Base.astro` and components (Task 5).
- Produces:
  - `cardsIndex(dataset, today): { id; path; name; issuerName; network; feeCents; offerPoints; standing: Standing; status }[]` sorted by issuer then name.
  - `seo.ts`: `cardTitle(v: CardView): string` ("Chase Sapphire Reserve: $795 fee, 125,000-point offer"); `cardDescription(v: CardView): string` (the summary, cut at 160 characters on a word boundary with "…"); `creditCardJsonLd(v: CardView, url: string): object`; `breadcrumbJsonLd(items: { name: string; url: string }[]): object`.
  - `status.ts`: `readVerified(dir: string | undefined): Record<string, string> | null` — reads `last-verified.json` from `OP_STATUS_DIR`; null when the env var is unset, the file is missing, or it isn't an object of id → date (Review Focus 5).

- [ ] **Step 1: Write the failing tests**

`site/src/lib/seo.test.ts`:

```ts
test("a card's title and description come from its data", () => {
  const v = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(cardTitle(v), "Test Bank Premier: $795 fee, 125,000-point offer");
  assert.ok(cardDescription(v).length <= 160);
  assert.ok(cardDescription(v).startsWith("As of Dec 9, 2026, the Test Bank Premier"));
});

test("CreditCard JSON-LD names the issuer, fee and offer", () => {
  const v = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", null);
  const ld = creditCardJsonLd(v, "https://op.iexj.com/cards/test-bank/premier/") as Record<string, any>;
  assert.equal(ld["@type"], "CreditCard");
  assert.equal(ld.provider.name, "Test Bank");
  assert.equal(ld.annualPercentageRate, undefined, "we don't record APRs, so we don't claim one");
  assert.deepEqual(ld.feesAndCommissionsSpecification, "Annual fee $795");
  assert.equal(ld.dateModified, v.lastChanged);
});
```

`site/src/lib/status.test.ts`:

```ts
test("verified dates are read from the status directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "status-"));
  writeFileSync(join(dir, "last-verified.json"), JSON.stringify({ "us/cards/a/b": "2026-12-07" }));
  assert.deepEqual(readVerified(dir), { "us/cards/a/b": "2026-12-07" });
});

test("no status directory, a missing file or bad JSON means no marks", () => {
  assert.equal(readVerified(undefined), null);
  assert.equal(readVerified(mkdtempSync(join(tmpdir(), "status-"))), null);
  const dir = mkdtempSync(join(tmpdir(), "status-"));
  writeFileSync(join(dir, "last-verified.json"), "{ nope");
  assert.equal(readVerified(dir), null);
});
```

`site/src/model/cards-index.test.ts`:

```ts
test("the cards index lists every card with its path and terms", () => {
  const rows = cardsIndex(fixtureDataset(), "2026-12-09");
  assert.deepEqual(rows.map((r) => [r.path, r.feeCents, r.offerPoints]), [["/cards/test-bank/premier/", 79500, 125000]]);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `node --import tsx --test site/src/lib/seo.test.ts site/src/lib/status.test.ts site/src/model/cards-index.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the helpers**

`seo.ts` `creditCardJsonLd`: `{ "@context": "https://schema.org", "@type": "CreditCard", name: "{issuer} {name}", url, provider: { "@type": "BankOrCreditUnion", name: issuerName }, feesAndCommissionsSpecification: "Annual fee {money}" (omitted when unknown), offers: offer ? { "@type": "Offer", description: "{points} points after {money(spend)} in {months} months" } : undefined, dateModified: lastChanged, isAccessibleForFree: true }` with undefined keys removed. `breadcrumbJsonLd`: `BreadcrumbList` with `itemListElement` positions from 1.

`status.ts`: `readFileSync(join(dir, "last-verified.json"))` in try/catch; accept only a plain object whose values all match `^\d{4}-\d{2}-\d{2}$`.

`cardsIndex`: every `card` entity → `cardView` fields.

- [ ] **Step 4: Run the helper tests**

Run: `node --import tsx --test site/src/lib/seo.test.ts site/src/lib/status.test.ts site/src/model/cards-index.test.ts`
Expected: PASS.

- [ ] **Step 5: Build the pages**

`site/src/pages/cards/[issuer]/[slug].astro`: `getStaticPaths` returns one entry per `card` entity id `us/cards/<issuer>/<slug>`. Renders, in order:
1. Breadcrumb (Cards › Issuer) and `<h1>{issuerName} {name}</h1>`; status badge when not active.
2. The summary paragraph (`<p class="answer">`).
3. A readout row: Annual fee, Welcome offer (with `Badge tone="signal"` for highest/above-usual: "Highest of {count} offers since {year}" / "Above the usual {pointsShort}"; neutral for below-usual: "Below the usual {pointsShort}"), Spend · months, Foreign transaction fee (`"None"` for 0, `"{bps/100}%"`, or "Not recorded"); "Ends {monthDay}" chip when `ends`.
4. `<h2>How has the welcome offer changed?</h2>` with the offer sparkline (label: "Welcome offer, {first} to {last}: …") and a text list of the series; same for the annual fee under `<h2>How has the annual fee changed?</h2>` when it has ≥ 2 points.
5. `<h2>What does it earn?</h2>` — table: category label, points per dollar, channel note.
6. `<h2>Where can the points go?</h2>` — the program, then its transfer partners with ratios ("Not recorded" for a null ratio).
7. `<h2>Which application rules apply?</h2>` — each rule's summary.
8. `<h2>What changed, and when?</h2>` — `Timeline.astro`: newest first; each entry shows the date (window as "Dec 1–31, 2026 (date uncertain)" when not exact), an "Existing cardholders" tag for that audience, the text, and source links (official sources show their quote in a `<blockquote>`).
9. Freshness line when `verified`: "Checked against the issuer's page on {date}" with a status dot; nothing when null.
10. "Data: [raw JSON](https://github.com/momentmaker/open-points/blob/main/data/{id}.json)".
`Base` props: `title={cardTitle(v)}`, `description={cardDescription(v)}`, `path`, `jsonLd=[creditCardJsonLd(v, url), breadcrumbJsonLd([...])]`. `verified` comes from `readVerified(process.env.OP_STATUS_DIR)`.

`site/src/pages/cards/index.astro`: `<h1>Cards</h1>`, a sortable table (issuer, card, fee, offer with standing badge, network); closed and discontinued cards in a separate "No longer open to new applicants" table below. Sorting is progressive enhancement (works as a plain table without JavaScript; a small inline script sorts by clicked header and sets `aria-sort`). Title "Travel credit cards" and a description built from the count.

- [ ] **Step 6: Build and look**

Run: `npm run site:build && npx --prefix site astro preview`
Expected: `site/dist/cards/chase/sapphire-reserve/index.html` exists; the page reads correctly for Sapphire Reserve (current 125K/$795 per the data), Hilton Surpass (free night extra, ends Jan 13), a closed card (US Bank Altitude Reserve or Amex Green) and a card with no public offer if any. Check both themes and phone width.

- [ ] **Step 7: Commit**

```bash
git add site/src/model/cards-index.ts site/src/model/cards-index.test.ts site/src/lib/seo.ts site/src/lib/seo.test.ts site/src/lib/status.ts site/src/lib/status.test.ts site/src/components/Timeline.astro site/src/components/JsonLd.astro site/src/pages/cards
git commit -m "feat(site): card pages and the cards index

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 9: Home board view model

**Files:**
- Create: `site/src/model/board.ts`, `site/src/model/board.test.ts`

**Interfaces:**
- Consumes: `datedEvents`, `happened`, `upcoming` (Task 7), `cardView`, `offerPoints`, `standing` (Task 7).
- Produces:
  ```ts
  export interface Board {
    bonusIndex: { average: number; cards: number; series: { month: string; average: number }[]; changePct: number | null } | null;
    changesThisMonth: { total: number; offers: number; fees: number; partnersAndCharts: number };
    verifiedThisWeek: { verified: number; watched: number } | null;      // null when status is unavailable
    dataDate: string;
    offersAtHigh: { id: string; path: string; name: string; points: number; standing: Standing; series: number[] }[]; // highest or above-usual first, then below-usual; at most 6
    comingUp: { date: string; days: number; text: string; path: string }[];   // next 6: upcoming events (start > today) and offer end dates >= today
    whatChanged: { date: string; text: string; path: string }[];               // latest 6 happened events
  }
  export function board(dataset: Dataset, today: string, dataDate: string, verified: Record<string, string> | null): Board;
  ```

- [ ] **Step 1: Write the failing tests**

`site/src/model/board.test.ts`:

```ts
test("the bonus index averages current public offers of open cards, points only", () => {
  const b = board(boardDataset(), "2026-12-09", "2026-12-09", null);
  assert.equal(b.bonusIndex?.cards, 2, "the closed card and the card without an offer are left out");
  assert.equal(b.bonusIndex?.average, Math.round((125000 + 130000) / 2));
});

test("the index series has one point per month-end since the earliest offer", () => {
  const b = board(boardDataset(), "2026-12-09", "2026-12-09", null);
  assert.equal(b.bonusIndex?.series[0].month, "2019-01");
  assert.equal(b.bonusIndex?.series.at(-1)?.month, "2026-11");
});

test("changes this month count happened events by kind", () => {
  const b = board(boardDataset(), "2026-12-09", "2026-12-09", null);
  assert.deepEqual(b.changesThisMonth, { total: 2, offers: 1, fees: 1, partnersAndCharts: 0 });
});

test("verified this week is left off when status is unavailable", () => {
  assert.equal(board(boardDataset(), "2026-12-09", "2026-12-09", null).verifiedThisWeek, null);
  const b = board(boardDataset(), "2026-12-09", "2026-12-09", { "us/cards/test-bank/premier": "2026-12-07", "us/cards/test-bank/hotel": "2026-11-20" });
  assert.deepEqual(b.verifiedThisWeek, { verified: 1, watched: 2 });
});

test("coming up lists future events and offer end dates; pending events are in neither list", () => {
  const b = board(boardDataset(), "2026-12-09", "2026-12-09", null);
  assert.deepEqual(b.comingUp.map((c) => [c.date, c.days]), [["2026-12-16", 7], ["2027-01-13", 35]]);
  assert.ok(!b.whatChanged.some((w) => w.date === "2026-12-31"));
  assert.ok(!b.comingUp.some((c) => c.date === "2026-12-01"));
});
```

`boardDataset()` (in `fixtures.ts`) holds: the Task 7 premier card (125K, highest); a hotel card with 130,000 points + Free Night Reward and `ends: "2027-01-13"`, offer event effective 2026-12-02; a closed card with a 200K offer; an open card with `offers: null`; a fee event on the premier card effective 2026-12-05; a pending fee window 2026-12-01..2026-12-31 on the hotel card; an alliance event effective 2026-12-16 (Asiana-style member removal) on an `alliance` entity.

- [ ] **Step 2: Run them and watch them fail**

Run: `node --import tsx --test site/src/model/board.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- Open cards = `card` entities whose current state `status === "active"`.
- `bonusIndex.average`: mean of `offerPoints(current offers.public)` over open cards with a non-null value, rounded; null when none. `series`: for each month-end from the earliest such offer's month to the month before `today`'s month, the same mean using `asOf(timeline, monthEnd, "new")` of every card open at that date. `changePct`: percent change from the series point 12 months before the last one, one decimal, null if not available.
- `changesThisMonth`: `datedEvents` that `happened` with `end` in today's month (`end.slice(0,7) === today.slice(0,7)`); `offers` = kind offer, `fees` = kind fee, `partnersAndCharts` = partner + chart.
- `verifiedThisWeek`: null when `verified` is null; otherwise watched = open card ids present in `verified`, verified = those with `daysUntil(date, today) <= 7`.
- `offersAtHigh`: open cards with `standing` highest or above-usual (sorted by points desc), then below-usual; cap 6; `series` = the card's offer history points.
- `comingUp`: `upcoming` events (text from the change, path to the entity page; entities without pages in Phase 1 link to the raw JSON on GitHub) plus open cards' `offer.ends >= today` ("{name} offer ends"); sorted by date; first 6.
- `whatChanged`: the latest 6 happened events, newest first.

- [ ] **Step 4: Run the tests and the gate**

Run: `node --import tsx --test site/src/model/board.test.ts && npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add site/src/model/board.ts site/src/model/board.test.ts site/src/model/fixtures.ts
git commit -m "feat(site): home board model (bonus index, changes, coming up, offers at their high)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 10: Home page and About

**Files:**
- Modify: `site/src/pages/index.astro`
- Create: `site/src/pages/about.astro`, `site/src/pages/404.astro`
- Modify: `site/src/lib/seo.ts` (add `datasetJsonLd(today: string, cards: number): object`), `site/src/lib/seo.test.ts`

**Interfaces:**
- Consumes: `board` (Task 9), components (Task 5), `readVerified` (Task 8).

- [ ] **Step 1: Write the failing test**

```ts
test("the Dataset JSON-LD declares license, creator and where to get it", () => {
  const ld = datasetJsonLd("2026-12-09", 97) as Record<string, any>;
  assert.equal(ld["@type"], "Dataset");
  assert.equal(ld.license, "https://opendatacommons.org/licenses/odbl/1-0/");
  assert.equal(ld.creator.name, "iexj");
  assert.ok(ld.distribution.some((d: any) => d.contentUrl.startsWith("https://github.com/momentmaker/open-points")));
  assert.equal(ld.dateModified, "2026-12-09");
  assert.match(ld.description, /97 travel credit cards/);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --import tsx --test site/src/lib/seo.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`datasetJsonLd`: `{ "@context": "https://schema.org", "@type": "Dataset", name: "open-points", description: "An open dataset of {cards} travel credit cards, points programs, transfer partners, airline alliances and award charts, with the dated history of every change.", url: "https://op.iexj.com/", license: "https://opendatacommons.org/licenses/odbl/1-0/", creator: { "@type": "Organization", name: "iexj", url: "https://iexj.com" }, isAccessibleForFree: true, dateModified: today, distribution: [{ "@type": "DataDownload", encodingFormat: "application/json", contentUrl: "https://github.com/momentmaker/open-points/tree/main/data" }] }`.

`index.astro` (layout B from the brainstorm): title "open-points: travel credit cards, points and award charts, with every change dated", description from the counts. Body:
- `<h1>` visually compact: "Every travel card, points program and transfer, with the history of every change."
- Readout row (`.grid-4`): Bonus index (`pointsShort(average)`, sub "avg public welcome offer, {cards} cards", change % in `--good`/`--bad` with an arrow and the words "vs. a year ago", sparkline); Changes this month (total, sub with the split); Verified this week (`{verified}/{watched}`, omitted entirely when null); Last update (`Flap` with `monthDay(dataDate)` upper-cased, sub "commit {commit}").
- `.grid-3`: Offers at their high (each row: name link, mini sparkline, badge "{pointsShort} ▲ high" / "above usual" / "below usual {pointsShort(usual)}"); Coming up (date, text, "{days}d"); What changed (date, text, link).
- A short "What is open-points?" paragraph linking About.
- `jsonLd=[datasetJsonLd(today, cards)]`.
Panels with no rows show a designed empty line ("Nothing scheduled") rather than disappearing.

`about.astro`: `<h1>About open-points</h1>`; sections "What it is", "How it's sourced" (primary vs secondary sources, quotes, dated events, "unknown beats a guess"), "How it's checked" (validation, the watcher, review of every change), "Use the data" (license ODbL, credit line "Data: open-points (ODbL)" with a link, code MIT, GitHub link), "Who makes it" (made by iexj, with a link). Plain copy, American English.

`404.astro`: "We couldn't find that page." with links to the home page and Cards.

- [ ] **Step 4: Run the test, build and look**

Run: `node --import tsx --test site/src/lib/seo.test.ts && OP_STATUS_DIR= npm run site:build && npx --prefix site astro preview`
Expected: PASS; the home board renders without the verified readout when no status dir is set; with a status dir (see Task 12) it shows. Check both themes, phone width, reduced motion (flap static).

- [ ] **Step 5: Commit**

```bash
git add site/src/pages/index.astro site/src/pages/about.astro site/src/pages/404.astro site/src/lib/seo.ts site/src/lib/seo.test.ts
git commit -m "feat(site): the live home board, About and 404

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 11: Sitemap, robots.txt and build checks

**Files:**
- Create: `site/src/pages/sitemap.xml.ts`, `site/src/pages/robots.txt.ts`, `site/src/lib/sitemap.ts`, `site/src/lib/sitemap.test.ts`, `site/scripts/check.ts`, `site/scripts/check-lib.ts`, `site/scripts/check-lib.test.ts`

**Interfaces:**
- Produces:
  - `sitemapXml(entries: { url: string; lastmod: string }[]): string`; `robotsTxt(siteUrl: string): string`.
  - `check-lib.ts`: `pageProblems(html: string, path: string): string[]` (missing/duplicate `<title>`, missing description, canonical not equal to `https://op.iexj.com{path}`, more than one `<h1>`, JSON-LD that doesn't parse); `brokenLinks(pages: Map<string, string>, files: Set<string>): string[]` (internal `href`s starting with `/` that match no built page in `pages` or static file in `files`, as `"<page> → <href>"`); `missingCardPages(cardIds: string[], pages: Set<string>): string[]`; `sitemapGaps(sitemap: string, pages: Set<string>): string[]`.

- [ ] **Step 1: Write the failing tests**

`site/src/lib/sitemap.test.ts`:

```ts
test("the sitemap lists each URL with its lastmod, escaped", () => {
  const xml = sitemapXml([{ url: "https://op.iexj.com/cards/a&b/", lastmod: "2026-12-09" }]);
  assert.match(xml, /<loc>https:\/\/op\.iexj\.com\/cards\/a&amp;b\/<\/loc><lastmod>2026-12-09<\/lastmod>/);
});

test("robots.txt allows search and AI crawlers and names the sitemap", () => {
  const txt = robotsTxt("https://op.iexj.com");
  for (const bot of ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]) assert.match(txt, new RegExp(`User-agent: ${bot}\\nAllow: /`));
  assert.match(txt, /User-agent: \*\nAllow: \//);
  assert.match(txt, /Sitemap: https:\/\/op\.iexj\.com\/sitemap\.xml/);
});
```

`site/scripts/check-lib.test.ts`:

```ts
const good = `<html><head><title>X · open-points</title><meta name="description" content="d"><link rel="canonical" href="https://op.iexj.com/cards/"><script type="application/ld+json">{"a":1}</script></head><body><h1>X</h1><a href="/about/">a</a></body></html>`;

test("a complete page has no problems", () => {
  assert.deepEqual(pageProblems(good, "/cards/"), []);
});

test("missing description, wrong canonical, two h1s and bad JSON-LD are reported", () => {
  const bad = good.replace(/<meta name="description"[^>]*>/, "").replace("/cards/\"", "/other/\"").replace("<h1>X</h1>", "<h1>X</h1><h1>Y</h1>").replace('{"a":1}', "{nope");
  assert.equal(pageProblems(bad, "/cards/").length, 4);
});

test("internal links to missing pages are broken; assets and existing pages are fine", () => {
  const pages = new Map([["/", `<a href="/about/">x</a><a href="/nope/">y</a><a href="/favicon.svg">z</a>`], ["/about/", ""]]);
  assert.deepEqual(brokenLinks(pages, new Set(["/favicon.svg"])), ["/ → /nope/"]);
});

test("every card id needs a page, and the sitemap must list every page", () => {
  assert.deepEqual(missingCardPages(["us/cards/a/b", "us/cards/c/d"], new Set(["/cards/a/b/"])), ["us/cards/c/d"]);
  assert.deepEqual(sitemapGaps("<loc>https://op.iexj.com/</loc>", new Set(["/", "/about/"])), ["/about/"]);
});
```


- [ ] **Step 2: Run them and watch them fail**

Run: `node --import tsx --test site/src/lib/sitemap.test.ts site/scripts/check-lib.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`sitemap.ts`: XML-escape `& < > " '`; `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">…</urlset>`. `robotsTxt`: blocks for `*`, `GPTBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `CCBot`, `Applebot-Extended`, each `Allow: /`, then `Sitemap: {site}/sitemap.xml`.

`sitemap.xml.ts` (Astro endpoint, `GET`): entries for `/`, `/about/`, `/cards/` (lastmod = `dataDate`) and every card page (lastmod = `cardView(...).lastChanged`). `robots.txt.ts`: returns `robotsTxt("https://op.iexj.com")` as `text/plain`.

`check-lib.ts`: implement with regexes over the built HTML (no new dependencies): `<title>` count, `<meta name="description" content="…">`, `<link rel="canonical" href="…">`, `<h1` count, each `<script type="application/ld+json">…</script>` through `JSON.parse`.

`check.ts`: walk `site/dist` (`index.html` files → path), load the dataset via `siteData()`, run all four checks plus `pageProblems` on every page (skip `404.html` for the canonical rule), print each problem and exit 1 if any; print "Site checks passed: N pages" otherwise.

- [ ] **Step 4: Run the tests and the checks**

Run: `node --import tsx --test site/src/lib/sitemap.test.ts site/scripts/check-lib.test.ts && npm run site:build && npm run site:check`
Expected: PASS; "Site checks passed: <97 + 4> pages" (cards + home, about, cards index, 404 excluded or counted per the script's output).

- [ ] **Step 5: Commit**

```bash
git add site/src/pages/sitemap.xml.ts site/src/pages/robots.txt.ts site/src/lib/sitemap.ts site/src/lib/sitemap.test.ts site/scripts/check.ts site/scripts/check-lib.ts site/scripts/check-lib.test.ts
git commit -m "feat(site): sitemap with lastmod, robots.txt that welcomes AI crawlers, build checks

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 12: Deploy to GitHub Pages at op.iexj.com

**Files:**
- Create: `.github/workflows/site.yml`, `docs/site.md` (owner setup and how the site builds)

**Interfaces:**
- Consumes: `npm run site:build`, `npm run site:check`, `OP_STATUS_DIR` (Task 8), `OP_COMMIT`/`OP_DATA_DATE` (Task 4).

- [ ] **Step 1: Write the workflow**

`.github/workflows/site.yml`:

```yaml
name: site

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm ci --prefix site
      - run: npm test && npm run typecheck && npm run validate
      - name: Fetch the watcher's status files (optional)
        run: |
          mkdir -p "$RUNNER_TEMP/status"
          if git fetch --depth=1 origin status; then
            git show FETCH_HEAD:last-verified.json > "$RUNNER_TEMP/status/last-verified.json" || true
          fi
      - name: Build
        env:
          OP_STATUS_DIR: ${{ runner.temp }}/status
        run: |
          export OP_COMMIT="$(git rev-parse --short HEAD)"
          export OP_DATA_DATE="$(git log -1 --format=%cs -- data)"
          npm run site:build
          npm run site:check
      - uses: actions/upload-pages-artifact@v3
        with:
          path: site/dist
  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

Check the current major versions of `actions/checkout`, `actions/setup-node`, `actions/upload-pages-artifact` and `actions/deploy-pages` against the repo's other workflows and use the same ones where they overlap.

- [ ] **Step 2: Write the owner setup doc**

`docs/site.md`: what the site is and where its code lives; `npm run site:dev` / `site:build` / `site:check`; the env vars (`OP_TODAY`, `OP_COMMIT`, `OP_DATA_DATE`, `OP_STATUS_DIR`); and the one-time owner setup:
1. Repo Settings → Pages → Source: "GitHub Actions".
2. DNS for iexj.com: add `CNAME op → momentmaker.github.io` (proxy off if the zone is on Cloudflare, so GitHub can issue the certificate).
3. Repo Settings → Pages → Custom domain: `op.iexj.com`; wait for the DNS check, then tick "Enforce HTTPS".
4. Optional: verify the domain for the `momentmaker` account (Settings → Pages → Verified domains) so no other repo can claim it.

- [ ] **Step 3: Validate the workflow locally**

Run: `npx --yes @action-validator/cli .github/workflows/site.yml` if available offline; otherwise review it against `.github/workflows/validate.yml` for syntax. Then run the build exactly as the workflow does: `OP_STATUS_DIR=$(mktemp -d) OP_COMMIT=$(git rev-parse --short HEAD) OP_DATA_DATE=$(git log -1 --format=%cs -- data) npm run site:build && npm run site:check`
Expected: build and checks pass with an empty status directory (Review Focus 5).

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/site.yml docs/site.md
git commit -m "ci(site): build and deploy op.iexj.com to GitHub Pages on every merge to main

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 5: After merge (owner)**

The owner does the setup in `docs/site.md`. Then confirm: the `site` workflow run succeeded; `https://op.iexj.com/` serves the home board over HTTPS; `https://op.iexj.com/favicon.ico`, `/robots.txt` and `/sitemap.xml` respond; a card page's view-source shows the canonical, description and JSON-LD; Google's Rich Results Test parses the card page's JSON-LD without errors.
