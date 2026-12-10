# op.iexj.com Phase 4 Implementation Plan: Polish

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish op.iexj.com:
- preview images for shared links;
- `llms.txt` and `llms-full.txt`;
- a Data section with a schema reference generated from `schema/v0/`;
- FAQ structured data;
- automated accessibility and Lighthouse checks;
- the site-wide follow-ups left over from Phases 2 and 3.

**Architecture:** Same pattern as Phases 1–3 (`docs/superpowers/plans/2026-12-10-op-site-tools.md`): pure, tested models in `site/src/model/` and `site/src/lib/`, pages that only render, and checks in `site/scripts/check-lib.ts`. Preview images are drawn at build time from the same view models the pages use, by satori (text becomes SVG paths, so no system fonts are needed) and sharp, which the site already uses. A content-hash cache means an image is redrawn only when its inputs change. Accessibility (axe) and Lighthouse run against the built site in Playwright's Chromium, which Phase 3 already installs.

**Tech Stack:** Astro 7.4.13 (static), TypeScript, node:test, Playwright 1.65.1 (in place), sharp 0.35.5 (in place). New site devDependencies, each pinned exactly at a version at least two weeks old: `satori`, `@axe-core/playwright`, `lighthouse`.

**Spec:** `docs/superpowers/specs/2026-12-09-op-site-design.md` §4 (the Data page), §6 (accessibility, speed), §7 (SEO/AEO: preview images, `llms.txt`/`llms-full.txt`, Dataset and FAQPage JSON-LD), §8 (Lighthouse budgets, visual check), §9 phase 4. Read it first.

## Global Constraints

- A wrong answer is worse than "unknown". Every new surface uses the existing models' wording: preview images, `llms*.txt`, FAQ answers and the Data page. Unknowns read "Not recorded". No new text states a fact the page doesn't.
- Rules from earlier phases still hold:
  - "up to" offers get no standing badge;
  - unrecorded card rules aren't open;
  - card lists say "of the cards we track";
  - ended offers and transfers aren't current;
  - every tool and page computes as of the build date (`today`).
- Models are pure functions, unit-tested with `node:test`, tests first.
- Root-typechecked code (`site/src/lib/**`, `site/src/model/**`) never imports `astro` or `site/src/pages/**`; `src/site-import-boundary.test.ts` enforces this. Browser code never reaches `node:`.
- At most 40 KB gzipped JavaScript per page, enforced by site:check (inline scripts, script src, modulepreload and static imports, counted once each).
- **Design:** existing tokens and components; light and dark; WCAG 2.2 AA; keyboard use; no horizontal page scroll at 380px.
- American English. Dependencies pinned exactly, none published in the last two weeks. No new root dependencies.
- After every task, this passes: `npm test && npm run typecheck && npm run validate && npm run site:build && npm run site:check && npm run site:smoke`.
- Every new page has:
  - a unique title and description, and a canonical;
  - WebPage and BreadcrumbList JSON-LD;
  - one `h1` and an answer-first sentence;
  - a sitemap entry with `lastmod`.

## Calls this plan makes (for the owner's review)

1. **Preview images:** satori + sharp, 1200×630.
   - Card, program and chart pages each get their own image.
   - Every other page uses one site image.
   - Images are cached by a hash of their inputs in `site/.cache/og/`, restored in CI with `actions/cache`. A data change redraws only the images whose inputs changed.
2. **Lighthouse in CI.** Accessibility, SEO and best practices must score at least 95 on the home page, one card page and the award price tool, and a lower score blocks the deploy. Performance scores vary between CI runs, so CI blocks only below 90 (median of 3 runs). The spec's 95 for performance is checked in the review task on a local throttled run and recorded in the PR. A failed CI check leaves the previous deploy live, so a flaky performance score would only delay an update.
3. **Accessibility in the smoke tests:** axe (WCAG 2.2 A/AA rules) on one page of each kind and on each tool, in both themes. Any violation fails.
4. **FAQ JSON-LD on card and program pages only.** These are the pages whose `h2`s are questions. Each answer is the visible first sentence under the question, so the structured data can't say more than the page.
5. **The Data page shows only what exists today:**
   - the repository and its `data/` and `schema/` folders;
   - each schema's reference;
   - `llms.txt` and `llms-full.txt`;
   - the licenses (MIT for code, ODbL for data, from `LICENSE` and `LICENSE-DATA`);
   - how to contribute.
   - Releases, npm and the CDN are listed in one registry (`site/src/lib/distribution.ts`) with `live: false`. They appear once Stage 4 A and B ship them.
6. **Raw zone keys stay** ("type-1", "us48-canada" on chart pages and in the award tool). The data has no zone names, so naming them is a data change for later, not a site change.

## Review Focus

1. **A card with no current offer, an "up to" offer, or an ended offer** gets a preview image, `llms-full.txt` line and FAQ answer that say exactly what its page says. That means no badge for "up to", and "No current public offer" when there's none, never a stale number. (Tasks 1, 2, 4)
2. **An entity whose name is very long or has ® and ™** ("Delta SkyMiles® Reserve Business American Express Card"). Its preview image wraps or shrinks the title so it's never cut mid-word or drawn outside the 1200×630 frame. Its description is cut at a word boundary, never right after a number. (Tasks 1, 7)
3. **A schema field whose type is a `oneOf`/`anyOf` with `null`, a `$ref` into `common.schema.json`, or an `enum`.** The schema reference shows it readably ("date or null", "one of: monthly, quarterly, …"), never as raw JSON or `[object Object]`. Every `$ref` resolves. (Task 3)
4. **A stale cache entry.** When an image's inputs change (a new offer), the cached PNG is never served; when they don't, the image isn't redrawn. A corrupt or missing cache file is redrawn, not an error. (Task 1)
5. **`llms-full.txt` size and coverage.** Every entity that has a page appears once, in a stable order. The file stays under 2 MB, and the check enforces that limit. (Task 2)

---

### Task 1: Preview images

**Files:**
- Create:
  - `site/src/lib/og-card.ts` (+ test): what each image shows, pure;
  - `site/scripts/og.ts` (+ test): render, cache and write PNGs, run from `prebuild` after `favicons.ts`;
  - `site/public/og/` output, git-ignored, with the site image at `site/public/og/site.png`.
- Modify:
  - `site/src/layouts/Base.astro`: `og:image`, `og:image:width`/`height`/`alt`, `twitter:card=summary_large_image`, `twitter:image`;
  - `site/scripts/check-lib.ts`: every page has an `og:image` that exists in `dist` and is 1200×630;
  - `.github/workflows/site.yml`: `actions/cache` for `site/.cache/og`, keyed on the hash of `site/scripts/og.ts` + `site/src/lib/og-card.ts`, with restore-keys;
  - `.gitignore`.

**Interfaces — produces:**
```ts
export interface OgCard { kind: "card" | "program" | "chart" | "site"; title: string; eyebrow: string; lines: string[]; badge: string | null; path: string }
export function cardOg(v: CardView): OgCard;            // title = card name; eyebrow = issuer; lines: fee, offer (or "No current public offer"), ends; badge = standing badge text or null ("up to" → null)
export function programOg(v: ProgramView): OgCard;      // title = program name; eyebrow = program type; lines: transfer-in count, airlines it books (count), chart pricing kind
export function chartOg(v: AwardChartView | HotelChartView): OgCard;
export const SITE_OG: OgCard;
export function ogPath(path: string): string;           // "/cards/chase/sapphire-reserve/" → "/og/cards/chase/sapphire-reserve.png"; site → "/og/site.png"
export function ogHash(card: OgCard, rendererVersion: string): string; // sha256 of JSON(card) + version
```
- Every text comes from the page's own helpers (`labels.ts`, `format.ts`, `seo.ts`), so an image never words a value differently from its page.
- **Layout:** the instrument-panel design, light ground, wordmark with the amber slash, JetBrains Mono for numbers. Fonts are loaded as files from `@fontsource` (WOFF; satori doesn't read WOFF2).
- **Titles:** wrap to at most 2 lines; if still too long, step the size down (64 → 52 → 44 px), never cut.

- [ ] Write the tests first:
  - `cardOg` for a normal card, an "up to" offer (no badge), no offer, and an ended offer;
  - `programOg` and `chartOg` on fixtures;
  - `ogPath` for each page kind;
  - `ogHash` changes when any field changes and is stable otherwise;
  - `og.ts` renders a 1200×630 PNG (check with sharp metadata);
  - a second run with unchanged inputs writes nothing (mtime unchanged);
  - a corrupt cache file is redrawn;
  - the long-name fixture keeps every glyph inside the frame. Check the SVG's text path bounding boxes, or that the chosen font size is reported.
- [ ] Implement. Report the build-time cost for all images, cold and warm, in the task report.
- [ ] Add the site check: every built page's `og:image` exists and is 1200×630, and every card, program and chart page uses its own image.
- [ ] Gate, commit.

### Task 2: llms.txt and llms-full.txt

**Files:**
- Create:
  - `site/src/model/llms.ts` (+ test);
  - `site/src/pages/llms.txt.ts`;
  - `site/src/pages/llms-full.txt.ts`.
- Modify:
  - `site/src/pages/robots.txt.ts`, to mention both files in a comment line if robots conventions allow; otherwise leave it;
  - `site/scripts/check-lib.ts`, for a size and coverage check;
  - `docs/site.md`.

**Interfaces — produces:**
```ts
export function llmsIndex(dataset: Dataset, today: string, pages: EntityBasics[]): string;  // llms.txt: "# open-points", one-paragraph summary, "## Sections" with links (cards, programs, airlines, alliances, issuers, charts, transfers, changes, tools, data), "## Optional" with llms-full.txt
export function llmsFull(dataset: Dataset, today: string): string;  // one block per entity with a page, sorted by path: "## <name>" + "<url>" + 2–6 lines of current facts from the page's own answer-first summary and readouts, dated "As of <date>"
```
- Follow the llms.txt convention: an H1, a blockquote summary, H2 sections of `- [name](url): note` links.
- `llms-full.txt` reuses each page's `summary` and `description` text, so it can't disagree with the pages. It holds no history, only current state and links.

- [ ] Write the tests first:
  - every page-kind entity appears exactly once;
  - stable order;
  - no "undefined", "NaN", "[object Object]" or "null";
  - an "up to" card says "Up to …" with no "highest" claim;
  - a card with no offer says so;
  - the real-dataset output stays under 2 MB.
- [ ] Implement both endpoints (`text/plain; charset=utf-8`). Add the site check for coverage and size.
- [ ] Gate, commit.

### Task 3: The Data section and schema reference

**Files:**
- Create:
  - `site/src/model/schema-ref.ts` (+ test);
  - `site/src/lib/distribution.ts` (+ test);
  - `site/src/pages/data/index.astro`;
  - `site/src/pages/data/schema/[kind].astro`.
- Modify:
  - `site/src/lib/seo.ts`: `datasetJsonLd` gains `distribution` and is used on `/data/` too;
  - Header: a "Data" nav entry;
  - Footer: a link to the Data page;
  - `site/src/model/paths.ts`: `INDEX_PAGES` and the sitemap;
  - `docs/site.md`.

**Interfaces — produces:**
```ts
export interface SchemaField { name: string; path: string; required: boolean; type: string; description: string | null; values: string[] | null; children: SchemaField[] }
export interface SchemaDoc { kind: string; file: string; title: string; description: string | null; fields: SchemaField[]; githubUrl: string }
export function schemaDocs(schemaDir: string): SchemaDoc[];   // build time; reads schema/v0/*.json, resolves $ref into common.schema.json and local $defs
export function typeText(node: unknown, defs: Record<string, unknown>): string; // "string", "integer ≥ 0", "date (YYYY-MM-DD)", "money", "one of: a, b", "list of <type>", "<type> or null"
export interface Channel { id: "repo" | "data" | "schema" | "llms" | "llms-full" | "releases" | "npm" | "cdn"; name: string; url: string; description: string; live: boolean }
export const CHANNELS: readonly Channel[];   // releases, npm, cdn live:false until Stage 4 A/B
```
- **`/data/`:**
  - an answer-first sentence ("open-points is an open dataset of …, licensed ODbL; code is MIT");
  - the live channels;
  - the schema list linking each `/data/schema/<kind>/`;
  - "How it's sourced" (link to /about/);
  - contributing, from the README's contributing section if there is one; otherwise "Open an issue or a pull request on GitHub" with the link;
  - the credit line ("Made by iexj", linking iexj.com).
- **`/data/schema/<kind>/`:** one table per object level (field, type, required, description), anchors per field, and a link to the raw schema file.
- **Dataset JSON-LD** on `/` and `/data/`:
  - `license` = the ODbL URL;
  - `creator`;
  - `distribution` = `DataDownload` entries for live channels only (`llms-full.txt` as `text/plain`, the GitHub repository as the `url`).

- [ ] Write the tests first:
  - `typeText` for each Review Focus 3 case (anyOf with null, `$ref` into common, `enum`, nested arrays and objects, `minimum`);
  - `schemaDocs` over the real `schema/v0`: every file yields a doc, every `$ref` resolves, and no text contains "[object Object]" or a raw `{`;
  - `CHANNELS`: no live channel points at a URL that doesn't exist (GitHub links are checked by pattern, site links by the site link check).
- [ ] Implement the pages, nav and footer. Make the sitemap and link checks cover the new pages.
- [ ] Gate, commit.

### Task 4: FAQ JSON-LD

**Files:**
- Create: `site/src/model/faq.ts` (+ test).
- Modify:
  - `site/src/pages/cards/[issuer]/[slug].astro` and `site/src/pages/programs/[slug].astro`, to emit `FAQPage` alongside the existing JSON-LD;
  - `site/scripts/check-lib.ts`: every FAQ answer appears verbatim in the page's visible text.

**Interfaces — produces:**
```ts
export interface Faq { question: string; answer: string }
export function cardFaq(v: CardView): Faq[];       // questions = the card page's h2 questions that have a one-sentence answer on the page (fee, offer, earn, transfers, rules); answer = that sentence
export function programFaq(v: ProgramView): Faq[];
export function faqJsonLd(faqs: Faq[]): object | null;  // null when empty
```
- The pages render each answer sentence from the same `Faq` objects, so the check can match the JSON-LD text against the visible text.
- Questions with no answer sentence on the page are left out. An unknown is answered as the page answers it ("Not recorded").

- [ ] Write the tests first:
  - a normal card, an "up to" card, a card with no offer, and a closed card;
  - a program with transfers and with none;
  - `faqJsonLd([])` is null;
  - the check passes on a page whose answers match and fails on one whose answers don't.
- [ ] Implement, gate, commit.

### Task 5: Accessibility checks

**Files:**
- Modify:
  - `site/package.json` (`@axe-core/playwright` pinned);
  - `site/tests/a11y.spec.ts` (new), plus any component CSS or markup fixes it finds;
  - `docs/site.md`.

- Pages, each in light and dark:
  - home, `/cards/`, a card page, `/programs/`, a program page, an airline page, an award chart page, a hotel chart page;
  - `/transfers/`, `/changes/`, `/coming-up/`, `/search/`, `/about/`, `/data/`, a schema page, `/tools/`;
  - each tool with a real query, and the eligibility tool with one card added;
  - the ⌘K palette open.
- Run axe with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa`. Any violation fails, and the failure message names the rule, the selector and the page.

- [ ] Write the spec. Run it and record every violation in the report.
- [ ] Fix each violation at its source: the component or token, not a per-page patch. Recheck contrast in both themes with the token values.
- [ ] Gate (this spec runs inside `site:smoke`), commit.

### Task 6: Lighthouse budgets

**Files:**
- Modify:
  - `site/package.json` (`lighthouse` pinned; script `lighthouse` = `tsx scripts/lighthouse.ts`);
  - `site/scripts/lighthouse.ts` (new) and `site/scripts/lighthouse-lib.ts` (+ test);
  - root `package.json` (`site:lighthouse`);
  - `.github/workflows/site.yml`, which runs `site:lighthouse` after `site:smoke` and before deploy;
  - `docs/site.md`.

**Interfaces — produces:**
```ts
export interface Budget { page: string; minimum: { performance: number; accessibility: number; "best-practices": number; seo: number } }
export const CI_BUDGETS: readonly Budget[];     // "/", one card page, "/tools/award-price/?from=JFK&to=HND&cabin=business&carrier=JL": a11y/bp/seo 95, performance 90
export function median(scores: number[]): number;
export function budgetProblems(results: Record<string, Record<string, number[]>>, budgets: readonly Budget[]): string[];
```
- The script serves `site/dist` with `site/scripts/serve-dist.ts`. It runs Lighthouse three times per page, using the mobile preset and Playwright's Chromium (`chromium.executablePath()`), takes the median per category, and prints a table. It exits 1 on any problem.
- `--strict` raises performance to 95. The review task uses it.

- [ ] Tests first for `median` and `budgetProblems`.
- [ ] Implement. Run it locally and fix what it finds: render-blocking fonts, image sizes, unused CSS, missing `width`/`height`, contrast.
- [ ] Record the medians in the report. Wire CI.
- [ ] Gate (`site:lighthouse` too), commit.

### Task 7: Site-wide follow-ups

**Files:**
- `site/src/lib/seo.ts` (`clipped`) + test;
- `site/src/model/issuer.ts` and the issuer page, plus the sitemap's issuer `lastmod`;
- `site/src/model/points-view.ts` (the zero-partners wording);
- `site/scripts/check-lib.ts` + test, for a built-site text check.

1. **Descriptions** never end right after a number or on a dangling clause. `clipped` cuts at the last sentence end that fits. Failing that, it cuts at the last word boundary not directly after a number, then drops a trailing "and", "or", "after", "with", "for", "of" or "to", then adds "…".
   - Tests: the 18 Phase 1 descriptions this affects; regenerate them over the real dataset and list them in the report before and after.
2. **Issuer pages' `lastmod` and `dateModified`** include their cards' changes. The issuer page already shows "Recent changes to its cards", so the newest of those counts. Tests use the issuer fixtures; the sitemap and JSON-LD stay in agreement, and the existing check enforces that.
3. **Points tool:** "MileagePlus has 0 active transfer partners we track. No transfers out of MileagePlus are recorded." becomes one sentence: "We haven't recorded any transfers out of MileagePlus." Test it.
4. **Built-site text check** in site:check: no "undefined", "NaN", "[object Object]" or "null " in visible text of any built page, or in `/tools/data/*.json` string values. Tests use fixture pages.

- [ ] Tests first for each, implement, gate, commit.

### Task 8: Review pass and docs

- [ ] Visual check (spec §8) at 1280px and 380px, in both themes, with Playwright screenshots saved to the task report directory (not committed). Cover the home page, a card, a program, a chart, `/data/`, a schema page, and each tool. Also view a sample of preview images: a normal card, an "up to" card, the long-name card, a program, a chart and the site image. Fix anything visibly broken.
- [ ] Run `npm run site:lighthouse -- --strict` locally and record the medians, including performance ≥ 95 on the three budget pages. Fix or report.
- [ ] Update `docs/site.md`: preview images and their cache, the `llms*.txt` files, the Data pages, FAQ, the a11y and Lighthouse checks and how to run them.
- [ ] Update spec §9: mark phase 4 done and note the calls above (Lighthouse CI floor, zone keys).
- [ ] Gate (including `site:lighthouse`), commit.
