# op.iexj.com Phase 2 Implementation Plan: Everything Browsable

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every entity in open-points its own page on op.iexj.com — programs, airlines, alliances, issuers, award and hotel charts — plus the transfer matrix, the changes and coming-up pages, per-entity feeds, and search with a ⌘K palette.

**Architecture:** Same pattern as Phase 1 (`docs/superpowers/plans/2026-12-09-op-site-foundation.md`, merged in #385/#388): pure, tested view models in `site/src/model/` take `(dataset, today, …)` and return plain objects; Astro pages in `site/src/pages/` only render them. Links between entities go through one path helper, so a page that doesn't exist is never linked. Search is Pagefind, indexed from the built HTML. Feeds are generated from the same event model the home board uses, so a feed can't disagree with a page.

**Tech Stack:** Astro 7.4.13 (static), TypeScript, node:test; Pagefind (new site devDependency, pinned, ≥2 weeks old); everything else already in `site/package.json`.

**Spec:** `docs/superpowers/specs/2026-12-09-op-site-design.md` §2, §4 (pages, URLs), §5 (⌘K palette — search and entity jumps only in this phase; tool shortcuts come with the tools in Phase 3), §6, §7 (SEO/AEO, feeds). Read it first.

## Global Constraints

- A wrong answer is worse than "unknown". Unknown values show as "Not recorded"; a chart cell with no price shows "Not recorded", never blank or 0.
- Rules decided in Phase 1 hold everywhere they apply: first recordings and wide-window events stay off change lists; non-exact dates show as windows ("In effect by …", "(date uncertain)"); existing-cardholder events are labeled; "up to" offers get no standing badge; an ended offer is not current.
- View models are pure functions of `(dataset, today, …)`, unit-tested with `node:test`, test first; `today` passed in.
- Every link to an entity goes through `entityPath(id)` (Task 1). It returns a site path only for kinds that have pages; otherwise the raw JSON URL on GitHub.
- American English; source quotes verbatim; money is integer cents in data.
- Site dependencies pinned exactly in `site/package.json`, none published in the last two weeks; no new root dependencies.
- Design: the existing tokens and components (Panel, Readout, Badge, Sparkline, Timeline, Flap); colors only from tokens; light and dark; WCAG 2.2 AA; keyboard; reduced motion; no horizontal page scroll at 380px (wide tables scroll inside their own container).
- After every task: `npm test && npm run typecheck && npm run validate && npm run site:build && npm run site:check` pass.
- Each new page type: unique title and description from its data, canonical, BreadcrumbList JSON-LD, one `h1`, question-style `h2`s where natural, answer-first summary sentence, "Data as of" footer, raw-JSON link, in the sitemap with `lastmod`.

## Review Focus

1. A program whose `bookable.include` is `null` (not recorded): the page says partner airlines outside the alliance are "not recorded", never "none". (Task 3)
2. An alliance member that leaves on a future date (Asiana leaves Star Alliance 2026-12-16): before the date it's a member with "leaves Dec 16, 2026"; after it, it's not listed as a member. (Task 4)
3. An award chart cell that's `null`, a cabin the chart marks `"none"`, a `dynamic` chart, and a catch-all zone (`rest: true`): each reads correctly ("Not recorded", "Not offered", "Priced dynamically", "Everywhere else except …"). (Task 5)
4. A transfer that's `ended`, gated by `requires_any_card`, or has `ratio: null`: the matrix and program pages never show it as an open 1:1 transfer. (Tasks 3, 6)
5. A per-entity feed for an entity with no listable events: valid, empty feed, not an error; the site-wide feed matches `/changes/`. (Task 8)

---

### Task 1: Entity paths and a shared entity header

**Files:** Modify `site/src/model/paths.ts` (+ `paths.test.ts`), `site/src/model/board.ts` (links through `entityPath`), `site/src/components/Header.astro` (nav). Create `site/src/components/EntityHeader.astro`, `site/src/model/entity.ts` (+ test).

**Interfaces — produces:**
```ts
export const PAGE_KINDS: ReadonlySet<Kind>; // card, program, carrier, alliance, issuer, award-chart, hotel-chart
export function entityPath(id: string): string;       // site path for a page kind, else dataUrl(id)
export function hasPage(id: string): boolean;
// paths: us/cards/<issuer>/<slug> → /cards/<issuer>/<slug>/; */programs/<slug> → /programs/<slug>/;
// global/carriers/<code> → /airlines/<code>/; global/alliances/<slug> → /alliances/<slug>/;
// us/issuers/<slug> → /issuers/<slug>/; global/award-charts/<slug> → /charts/<slug>/;
// global/hotel-charts/<slug> → /charts/hotels/<slug>/
export interface EntityBasics { id: string; path: string; name: string; kind: Kind; lastChanged: string; timeline: TimelineEntry[]; rawUrl: string }
export function entityBasics(dataset: Dataset, id: string, today: string): EntityBasics | null; // null before first record
```
`TimelineEntry` is the card page's timeline entry type (move it from `view.ts` into a shared place if needed; card pages keep working). Program slugs are unique across `us/` and `global/`; add a test that fails if two program ids share a slug.

- [ ] Write failing tests: each kind maps to its path; a kind without pages (transfer, rule, categories, airports) maps to the GitHub URL; program slug uniqueness over the real dataset; `entityBasics` returns null before the first record and builds the same timeline entries the card page shows for a card.
- [ ] Implement; switch `board.ts` and the card page to `entityPath`; extract the card page's timeline building into `entityBasics` (card page unchanged in output — verify by diffing one built card page before/after).
- [ ] Header nav: Cards, Programs, Airlines, Charts, Changes, About (links only to pages that exist by the end of this phase; add each as its task lands, or add all now and let Task 10's link check gate the merge).
- [ ] Gate, commit.

### Task 2: Generic entity page parts

**Files:** Create `site/src/components/EntityPage.astro` (breadcrumb, h1, answer sentence slot, readouts slot, "What changed, and when?" timeline, raw-JSON link, freshness), `site/src/lib/seo.ts` additions (`entityTitle`, `entityDescription`, `webPageJsonLd(name, url, description, dateModified, mainEntity?)`) + tests.

- [ ] Tests for title/description builders (≤160 chars, never empty, from data) and `webPageJsonLd` (WebPage + optional mainEntity, dateModified = lastChanged).
- [ ] Refactor the card page to use `EntityPage` where it fits without changing its output (diff one built card page).
- [ ] Gate, commit.

### Task 3: Programs

**Files:** Create `site/src/model/program.ts` (+ test, fixtures), `site/src/pages/programs/index.astro`, `site/src/pages/programs/[slug].astro`.

**Interfaces — produces:**
```ts
export interface ProgramView {
  id: string; slug: string; name: string; type: "bank" | "airline" | "hotel" | string;
  operator: Named | null; alliance: Named | null;
  earnedBy: Named[];                // active cards whose program is this one
  transfersOut: TransferLine[]; transfersIn: TransferLine[];
  bookable: { alliance: Named | null; partners: (Named & { note: string | null })[] | null; excluded: Named[] } | null; // null for bank/hotel programs; partners null = not recorded, [] = none
  chart: { id: string; path: string; dynamic: boolean } | null;
  summary: string; basics: EntityBasics;
}
export interface Named { id: string; name: string; path: string }
export interface TransferLine { id: string; from: Named; to: Named; ratio: string | null; ratioByCard: { card: Named; ratio: string }[]; requiresAnyCard: Named[] | null; status: "active" | "ended"; transferTime: string | null; minimum: number | null }
export function programView(dataset: Dataset, id: string, today: string): ProgramView | null;
```
- Bank programs: earned by (cards), transfers out (to programs, ratio, per-card ratios, which cards can transfer — Chase's gating from #386), pooling.
- Airline programs: operator airline, alliance, which airlines it can book (operator, alliance members via `canBook`, `include`; `include: null` → "partners outside the alliance: not recorded"), transfers in (which bank currencies reach it), its award chart link or "no published chart / priced dynamically".
- Hotel programs: transfers in, hotel chart link.
- Summary sentence, answer first, e.g. "Aeroplan is Air Canada's program in Star Alliance. Points arrive from 5 bank programs, and its chart prices partner awards by distance."
- Index: programs grouped bank / airline / hotel, with counts.
- JSON-LD: `ProgramMembership` (programName, hostingOrganization) inside a WebPage.

- [ ] Fixture tests first: bank program with gated and per-card-ratio transfers; airline program with `include: null`, `include: {}` and listed partners; ended transfer not shown as open (Review Focus 1, 4); summary sentences.
- [ ] Implement model and pages; run `programView` over every real program and spot-check Chase UR, Amex MR, Aeroplan, AAdvantage, World of Hyatt.
- [ ] Gate, commit.

### Task 4: Airlines, alliances, issuers

**Files:** Create `site/src/model/carrier.ts`, `alliance.ts`, `issuer.ts` (+ tests), pages `site/src/pages/airlines/{index,[code]}.astro`, `alliances/{index,[slug]}.astro`, `issuers/{index,[slug]}.astro`.

- Airline: alliance (with join/leave dates from events), its own program, programs that can book it (every airline program with `canBook` true as of today), award charts that price it.
- Alliance: members as of today, with future leaves/joins marked (Review Focus 2); `members_complete: false` → "member list may be incomplete".
- Issuer: its cards (active first, closed below), its points programs.
- JSON-LD: `Airline` (iataCode, name) for airlines; WebPage for the rest.
- [ ] Tests first (Asiana before/after 2026-12-16; an airline no program can book; an issuer with only closed cards), then models and pages; gate; commit.

### Task 5: Award and hotel charts

**Files:** Create `site/src/model/chart.ts` (+ test), pages `site/src/pages/charts/index.astro`, `charts/[slug].astro`, `charts/hotels/[slug].astro`.

- Award chart page: program, unit, one-way/round-trip, distance basis, dynamic flags (`dynamic`, `dynamic_carriers`), surcharges, notes; each table as a readable table — carriers it applies to, trip, season, tier — rows `from → to` (or distance band) × cabins; zones listed with their country names (ISO names from the airports/geo data or `Intl.DisplayNames`), catch-all as "Everywhere else, except …"; sources and dates; "Not recorded" for null cells, "Not offered" for `"none"` (Review Focus 3).
- Large charts: tables scroll inside their container; zone lists collapse behind `<details>` with the count visible.
- Hotel chart page: categories × seasons/levels per the hotel-chart shape.
- Index: all charts with program, type (award/hotel), dynamic or published, last changed.
- [ ] Tests first for cell labels, zone naming (including `airports_include/exclude` and catch-all), table headings with season/tier; then model and pages over all 48 award and 9 hotel charts; check the biggest chart at 380px; gate; commit.

### Task 6: Transfer matrix

**Files:** Create `site/src/model/matrix.ts` (+ test), `site/src/pages/transfers/index.astro`.

- Rows: bank currencies (bank programs); columns: airline and hotel programs that receive transfers; cell: ratio, with a mark when it differs by card or needs a specific card (footnote listing them), "Not recorded" for a null ratio; ended transfers absent (Review Focus 4). Sticky first column; scrolls horizontally inside its container; a "list view" toggle (or a stacked list under 720px) so phones get a readable list per bank.
- No transfer-bonus column or placeholder yet; the spec reserves the slot for when that data exists.
- [ ] Tests first, then page; gate; commit.

### Task 7: Changes and coming up

**Files:** Create `site/src/model/changes.ts` (+ test), pages `site/src/pages/changes/index.astro`, `changes/[month].astro`, `coming-up/index.astro`.

- Reuse the board's event rules (move shared helpers out of `board.ts` rather than copying them): listable events only (no first recordings, no wide windows, existing-cardholder labeled, generic text dropped).
- `/changes/`: the latest 50, grouped by date, with a kind filter (offers, fees, partners & charts, other): every item is in the HTML, and filter buttons hide/show items client-side, so without JavaScript the page shows everything.
- `/changes/<yyyy-mm>/`: every listable event in that month; month navigation.
- `/coming-up/`: every upcoming event and current offer end date, with countdowns.
- Home board panels link "All changes" / "Everything coming up".
- [ ] Tests first (month grouping, counts equal the board's for the current month, no first recordings, window labels), then pages; gate; commit.

### Task 8: Feeds

**Files:** Create `site/src/model/feed.ts` (+ test), endpoints `site/src/pages/feed.xml.ts`, `feed.json.ts`, and per-entity `…/feed.xml.ts` + `feed.json.ts` under cards, programs, airlines, alliances, charts.

- Atom 1.0 and JSON Feed 1.1 from the same listable events as `/changes/`; item id = `<entity id>#<event key>`; link to the entity page; dates from the event window end (with the window in the text when not exact).
- Per-entity feeds include that entity's listable events; an entity with none yields a valid empty feed (Review Focus 5).
- `<link rel="alternate" type="application/atom+xml">` on each entity page and the home page; feed links visible on entity pages ("Follow this card") and on `/changes/`.
- The repo's `feeds/changes.*` stay as they are; the site's feed is the one linked from the site.
- [ ] Tests first (Atom validity by parsing with a small XML well-formedness check, escaping, JSON Feed shape, empty feed), then endpoints; gate; commit.

### Task 9: Search and ⌘K

**Files:** `site/package.json` (pagefind devDependency; `postbuild` runs `pagefind --site dist`), `site/src/components/CommandPalette.astro` (+ a small script), `site/src/lib/palette.ts` (+ test), Header (search button), 404 (search box).

- Pagefind indexes every entity page; `data-pagefind-meta` for kind and name; exclude nav/footer from the index (`data-pagefind-ignore`).
- ⌘K / Ctrl-K / "/" opens a dialog (`<dialog>`, focus trapped, Escape closes); typing searches Pagefind; results grouped by kind; arrow keys and Enter navigate; works on touch via the header search button.
- `palette.ts` parses entity jumps from the query (exact program/airline/card names and IATA codes jump straight to the page); tool shortcuts ("JFK HND business", "compare …") are left for Phase 3.
- Lazy-load Pagefind's JS only when the palette opens (keeps the ≤40 KB initial JS budget).
- [ ] Tests first for `palette.ts` query parsing; then the component; check keyboard-only use and screen-reader labels; gate; commit.

### Task 10: Sitemap, checks, nav, home links

**Files:** `site/src/pages/sitemap.xml.ts`, `site/scripts/check.ts` + `check-lib.ts` (+ tests), Header, home page.

- Sitemap lists every new page with `lastmod` = the entity's last change (indexes and `/changes/` use `dataDate`).
- Checks: every entity of a page kind has a page (generalize `missingCardPages` to `missingEntityPages(kind)`); every `entityPath` link resolves; feeds parse; the reviewer's Phase 1 deferred check gaps closed: JSON-LD regex tolerant of attributes and required on entity pages, sitemap checked both directions with `lastmod` format validated, empty `<title>` reported.
- Home board: entity links now go to site pages; "latest" corner label becomes the RSS link.
- [ ] Tests first for the new check functions; then wire them; gate (site:check must pass over all pages); commit.

### Task 11: Review pass and polish

- [ ] Run all view models over the real dataset for today and grep the built site for "undefined", "NaN", "null", "[object Object]".
- [ ] 380px scroll scan over every page in both themes (reuse the Phase 1 scan script approach); Lighthouse-style spot checks on one page of each kind (title, description, canonical, h1, JSON-LD).
- [ ] Update `docs/site.md` (new pages, feeds, search) and the spec's §4 if any URL changed.
- [ ] Gate, commit.
