# The op.iexj.com site

The site is a static Astro project in `site/`. It reads the award data in `data/` at build time and writes plain HTML to `site/dist/`. Nothing runs on a server.

A GitHub Actions workflow, `.github/workflows/site.yml`, builds and deploys it to GitHub Pages at `https://op.iexj.com/` on every push to `main`, so a data change redeploys the site. You can also run it by hand from the Actions tab (`workflow_dispatch`).

## Commands

Run these from the repo root.

- `npm ci --prefix site` installs the site's dependencies.
- `npm run site:dev` starts the site locally.
- `npm run site:build` builds it into `site/dist/` (it makes the favicons first).
- `npm run site:check` runs the Astro type check and the checks on the built pages. Build first.
- `npm run site:test` runs the unit tests that need the site's dependencies (`site/scripts/*.site-test.ts`: preview images and fonts). The root `npm test` skips them so it runs with root dependencies only.
- `npm run site:smoke` runs the browser smoke tests against the built site. Build first. See "Tools" below.
- `npm run site:lighthouse` runs Lighthouse against the built site and fails below the budgets. Build first. Add `-- --strict` for the performance 95 check. See "Lighthouse" below.

## Pages

Each page is built from a view model in `site/src/model/`: a pure function of the dataset and the build's today. Links to an entity go through `entityPath(id)` in `site/src/model/paths.ts`, which gives the page's path, or the raw JSON on GitHub for a kind with no page.

| Page | URL | View model |
|---|---|---|
| Home board | `/` | `board.ts` |
| Cards | `/cards/`, `/cards/<issuer>/<slug>/` | `cards-index.ts`, `card.ts` |
| Programs | `/programs/`, `/programs/<slug>/` | `program.ts` |
| Airlines | `/airlines/`, `/airlines/<iata>/` | `carrier.ts` |
| Alliances | `/alliances/`, `/alliances/<slug>/` | `alliance.ts` |
| Issuers | `/issuers/`, `/issuers/<slug>/` | `issuer.ts` |
| Charts | `/charts/`, `/charts/<slug>/` (award), `/charts/hotels/<slug>/` (hotel) | `chart.ts` |
| Transfer matrix | `/transfers/` | `matrix.ts` |
| Changes | `/changes/`, `/changes/<yyyy-mm>/` | `changes.ts` |
| Coming up | `/coming-up/` | `changes.ts` |
| Data | `/data/` | `lib/distribution.ts` |
| Schema reference | `/data/schema/<kind>/` | `schema-ref.ts` |
| Search | `/search/` | Pagefind, below |
| About, not found | `/about/`, `/404.html` | none |

Every entity and index page has its own title and description written from its data, a canonical link, one `h1`, `WebPage` and `BreadcrumbList` JSON-LD (cards add `CreditCard`, programs `ProgramMembership`, airlines `Airline`; the home page has `Dataset`), an answer-first summary, and a raw-JSON link. `sitemap.xml` lists every indexable page with its `lastmod`, the date of its newest change. `/search/` and `/404.html` are `noindex`.

Card and program pages also carry `FAQPage` JSON-LD. Each question is an `h2` on the page and each answer is the sentence printed under it, rendered from the same object (`site/src/model/faq.ts`), so the structured data can't say more than the page. Answers name the items the page lists below them, and use the page's own wording for unknowns ("We haven't recorded ..."). A question is left out when the page has no honest one-sentence answer: "Which application rules apply?" (a list of rule summaries), booking partners and ended transfers (lists), the fee and offer changes with fewer than two recorded values, and the earn question when every rate shares a category with another row.

A value the dataset doesn't record shows as "Not recorded", never a guess or a zero. That includes a transfer's card rule: an unrecorded one reads "Not recorded" and the transfer stays off every card's page. A recorded card list names only the cards we track, so the pages word it "of the cards we track". A change whose date is only known as a window reads as a window ("In effect by …", "(date uncertain)"); past windows wider than a month stay off the change lists, and upcoming ones read "By {end}".

## Data section

`/data/` lists where the dataset can be had, the schema reference, the licenses (ODbL for the data, MIT for the code), how to contribute and the credit line. Its channels live in one registry, `site/src/lib/distribution.ts`: the repository and its `data/` and `schema/v0/` folders, `llms.txt` and `llms-full.txt`. Releases, npm and the CDN are in the registry with `live: false`. Releases and the CDN go live when the build has a release: `site.yml` sets `OP_RELEASE` to the newest `vX.Y.Z` tag, and `channels(release)` then switches both on with that tag's links, so they appear on the page and in the Dataset JSON-LD `distribution`. Nothing in the registry needs editing for a release. npm stays off until it ships; set its `live: true` then.

How releases are cut, and what they contain, is in `docs/releases.md`. The release job starts this site's workflow after each release, and `site.yml` reads the newest `vX.Y.Z` tag into `OP_RELEASE`.

`/data/schema/<kind>/` is built from `schema/v0/` at build time by `site/src/model/schema-ref.ts`: one page for each entity kind's `*.state.schema.json`, one for each standalone file (`transfer-bonus`, `airports`, `categories`), `timeline` (the envelope, events and changes) and `common` (the shared definitions). The per-kind wrapper files (`card.schema.json` and the like) only point at the timeline, so they have no page of their own. A page has one table per object level (field, type, required) with an anchor per field, and links to the raw file. The schemas carry no prose descriptions, so the tables have no description column; the shared definitions show their patterns. `oneOf`/`anyOf` object variants and `if`/`then`/`else` rules (an `if` that tests one field for one value) are read as variants: a field's type under each condition is listed below its type ("When pricing is chart: non-empty list of table"), the fields of a shape that only a `then` names are documented (a rule's `params`), and a field required only in some variants says when. A new schema file gets a page without a code change; a `$ref` the reference can't resolve, or an `if` it can't describe, fails the build.

## Preview images

Every card, program and chart page has its own 1200×630 preview image at `/og/<page path>.png`; every other page uses `/og/site.png`. `site/scripts/og.ts` draws them (satori to SVG, sharp to PNG) before each build, from the card model in `site/src/lib/og-card.ts`, which reads the same view models as the pages, so an "up to" offer, an ended offer and "no current public offer" say what the page says; an offer reading that isn't current is labeled ("Welcome offer: None"). A title that doesn't fit in two lines at 64 px is redrawn at 52, then 44 px; a draw that still overflows the frame is a warning in the build log.

Every character of every image's text must have a glyph in the font that draws it (Space Grotesk for titles, JetBrains Mono for the rest, both Latin subsets), read from the fonts' `cmap` tables by `site/scripts/woff.ts`. A few marks the subsets lack have a stand-in: ℠ draws as a raised "SM", like the fonts' own ™ and ®. Any other missing character stops the og step, and so the build, with the page and the character; add a stand-in to `RAISED` in `og.ts` or a font that has it.

Image URLs carry a version: `og.ts` writes `site/public/og/manifest.json` (git-ignored, like the images), mapping each image to the first 8 hex characters of its hash, and `Base.astro` appends it as `?v=<version>` to `og:image` and `twitter:image`. A changed image gets a new URL, so social platforms, which cache previews by URL, fetch it again.

The cache is `site/.cache/og/` (git-ignored), one PNG per card, named by a SHA-256 of the card's content and `RENDERER_VERSION` (satori's and sharp's versions plus a hash of `og.ts`, `og-card.ts`, `woff.ts` and the fonts, so changing how images are drawn redraws them all). A data change that alters a card's content gives it a new name and redraws only that image; every other image is reused, and cache files no page uses any more are deleted. A cached file that is missing, cut off, or not a 1200×630 PNG is redrawn, never an error. CI restores the folder with `actions/cache`, keyed on `og.ts`, `woff.ts` and `og-card.ts`, so changing the drawing code starts a fresh cache.

To force a redraw of everything, delete the folder (`rm -rf site/.cache/og`) and build; in CI, change the cache key or clear the cache in the repository's Actions settings. To redraw one image, delete its file in the cache (named by hash, so clearing the folder is usually simpler). `site:check` fails when a page's `og:image` or `twitter:image` isn't an image of the build at 1200×630 or doesn't carry that image's current version from the manifest, the two differ, `twitter:card` isn't `summary_large_image`, a card, program or chart page uses the site image, or two pages share one.

## FAQ

Card and program pages are the only pages with FAQ JSON-LD, because their `h2`s are questions. The questions and answers come from `site/src/model/faq.ts`, which the page and the JSON-LD both read. `llms-full.txt` doesn't read it; it uses the pages' summaries and `offerReading`. The rules:

- Each answer is the first answer shown under its question (plain text, no HTML), so the structured data never says more than the page.
- A question is only asked when the page can answer it from recorded data: no fee history question for a card whose fee never changed, no "where can the points go" claim of transfers that aren't recorded.
- A card-gated transfer source is qualified in the answer, not listed as open to everyone, and a source whose card rule isn't recorded says so.
- An answer that returns to the first offer or fee says so in words.
- The offer change answer adds the offers in between only when they went beyond the first and last: one amount is named ("Between them, it was …"), several are given as a range of those in-between offers only. A series with an "up to" offer gets neither.

`site:check` fails when a FAQ question isn't an `h2`, an answer isn't in the page's text under its own question, or a page with answers in the model has no `FAQPage`.

## Feeds

- `/feed.xml` (Atom) and `/feed.json` (JSON Feed 1.1): the latest 50 changes across the site, newest first.
- `<page>/feed.xml` and `<page>/feed.json` beside every card, program, airline, alliance, issuer and chart page: that entity's changes, plus related ones (a program's transfers, an airline's alliance moves, an issuer's cards).

Each item's id is a `tag:` URI built from the entity id, the change's dates, its kind and its audience (the same key that groups events into one item), so it stays put across builds and when a backfill adds another event to the same item. Its date is the change's date, or the end of its window. Pages link their Atom feed in the head, and both feeds in the "What changed" section. The feed models are in `site/src/model/feed.ts`.

## llms.txt and llms-full.txt

- `/llms.txt` follows the llms.txt convention: an `# open-points` title, a one-paragraph summary, a `## Sections` list of links (cards, programs, airlines, alliances, issuers, charts, transfers, changes, tools, data) and an `## Optional` list that includes `/llms-full.txt`.
- `/llms-full.txt` has one block per entity page, sorted by path: the name, the absolute URL, the page's own answer-first summary, a "Welcome offer" line on card pages (the page's offer reading: "Up to …", "None recorded", "Ended …"), and an "As of" line with the page's last change and its raw data link. It reuses the view models' summaries, so it can't disagree with the pages, and holds no history.
- Both are built from `site/src/model/llms.ts`, as of the build's `today`. `robots.txt` points to `/llms.txt` in a comment line.
- `site:check` fails when `/llms.txt` isn't the index, `/llms-full.txt` lacks a block for an entity page or lists one twice, either file contains `undefined`, `NaN`, `[object Object]` or `null`, or `/llms-full.txt` is over 2 MB.

## Search

`npm run site:build` runs Pagefind over `site/dist/` after Astro, writing the index to `site/dist/pagefind/`. It indexes each page's `main`, skipping breadcrumbs, source lists and footers (`data-pagefind-ignore`).

The ⌘K (or Ctrl+K, or `/`) palette and `/search/` share one search UI. Before Pagefind's full-text results, the palette checks `/search/aliases.json` (`site/src/model/search.ts`, `site/src/lib/palette.ts`), which maps the names, IATA codes and ids recorded for each page to that page, so "UA" or "amex platinum" jumps straight there. A card also answers to its recorded name without a trailing "Rewards Credit Card", "Credit Card" or "Card" ("venture x"), but only when that short name has two or more words, isn't only generic words and belongs to no other page. Nicknames like "csr" aren't recorded, so they search instead.

## Checks

`npm run site:check` runs `astro check`, then `site/scripts/check.ts` over the built site. It fails the build when:

- a FAQPage answer isn't in the text under its question's `h2`, or a question isn't an `h2`, or a card or program page that has FAQ answers has no `FAQPage`;
- a page has no title, description, canonical (unless `noindex`), exactly one `h1`, or JSON-LD that parses; an entity page lacks `WebPage` JSON-LD, or any indexable page but the home page lacks `BreadcrumbList`;
- an entity that should have a page has none (the expected list comes from the view models, not the page generator);
- an internal link is broken;
- `sitemap.xml` misses a page, lists one twice or one that doesn't exist, or has a `lastmod` that is missing, not a date, or after the build date; `robots.txt` is missing;
- a feed isn't valid Atom or JSON Feed 1.1, a page's feed pair is incomplete, or a feed has no page;
- `llms.txt` or `llms-full.txt` is missing, incomplete or over its size limit (see above);
- a page's meta description has an unclosed "(", ends on a dangling word ("and", "the", "up"…, the `DANGLING` list in `site/src/lib/seo.ts`), is cut after a number, or is cut inside a ", above/below the usual…" comparison clause (every built page, not just cards);
- a preview image problem (see Preview images);
- a page's visible text or a tool data file shows `undefined`, `NaN` or `[object Object]`;
- the Pagefind index or the alias index is missing, or an alias points to a page that doesn't exist.

## Tools

Four tools live under `/tools/`, listed on the `/tools/` index and in the header. Each page works from its URL: every input is in the query string, the page reads it on load, and an unknown or malformed parameter gives a plain message beside the form. Each page's canonical URL is the path without a query. The scripts build results with DOM APIs and `textContent`, and each page's `<noscript>` links the static pages that answer part of the question.

| Tool | URL | Parameters | Data |
|---|---|---|---|
| Award price | `/tools/award-price/` | `from`, `to` (airport codes), `cabin` (`economy`, `premium`, `business`, `first`), `carrier` (airline IATA codes, comma-separated), `date` (`YYYY-MM-DD`), `via` (connection airport codes, comma-separated) | `award.json`, `reach.json` |
| Where can my points go | `/tools/points/` | `from` (a program slug like `chase-ur`, or a card key like `chase/sapphire-reserve`), `alliance`, `carrier` | `points.json` |
| Compare cards | `/tools/compare/` | `cards=<issuer>/<slug>,…` (two or three) | `cards.json` |
| Can I get it? | `/tools/eligibility/` | `card` (a card key, to focus the answer on one card) | `rules.json` |

The award price asks which airline operates the flight, because the dataset has no schedules and can't know. Without a `carrier` it asks rather than guesses. "Can I get it?" accepts a month without a day; it then checks the first and the last day of that month and says "uncertain" when the answers differ.

### The as-of rule

Every tool computes as of the build date; tools that run in the browser (award price, Can I get it?) use the visitor's local date when it's later. The build date is the day the site was built, not the date of the last data commit, so the daily rebuild puts scheduled changes into effect even when no data changed. Every result shows the date it used ("As of Dec 10, 2026"), and the site check fails if a tool page or data file shows another date.

### Data endpoints

Static JSON the tools fetch, built from the dataset: `/tools/data/award.json`, `rules.json`, `points.json`, `reach.json` and `cards.json`. The files are public, but they are the tools' own format, not a stable API; for the raw data use the links on each page.

### Privacy

"Can I get it?" keeps the visitor's cards in `localStorage` under `op-eligibility-v1`, wrapped in try/catch, so it works with storage blocked. Clearing asks for confirmation inside the page. Nothing a visitor types is sent anywhere, and the site has no analytics.

### JavaScript budget

`site:check` fails when any page's HTML references more than 40 KB gzipped of JavaScript (inline scripts, script `src` and `modulepreload` links, and every chunk they statically import, counted once, transitively). The tool data above is fetched, so it doesn't count.

### Smoke tests

`site/tests/smoke.spec.ts` drives the built site in Chromium with Playwright (`@playwright/test`, pinned). `site/playwright.config.ts` starts `site/scripts/serve-dist.ts`, a small static server over `site/dist/` with clean URLs, on port 4377 (set `OP_SMOKE_PORT` to change it). They check the shape of each answer, not the data's values, so a data change doesn't block a deploy; where a test needs a name, it reads it from the built `/tools/data/*.json`. The tests cover:

- an award price for JFK to HND in business on Japan Airlines: a priced row, the availability label and the one-line summary for screen readers;
- a card on the points tool: its own program first, and the summary;
- two cards on compare: an annual fee row with a fee or "Not recorded" for each card, and the summary;
- Can I get it?: add a card, reload and it's still there, then "Clear my cards" asks, and clearing empties it;
- the palette: "JFK HND business" and Enter open the award tool with the form filled in;
- the theme switch toggles `data-theme`;
- no sideways page scroll at 380 px wide, in light and dark, on the home page, the tools index and each tool loaded with a real query;
- one keyboard-only run per tool: fill the form and submit without the mouse.
- accessibility: `site/tests/a11y.spec.ts` runs axe (`@axe-core/playwright`, pinned, with its `axe-core`) with the WCAG 2.0, 2.1 and 2.2 A and AA tags on one page of each kind, each tool with a real query, the eligibility tool with a card added and the open palette, in light and dark. Any violation fails, and the message names the rule, the selector and the page. The run uses reduced motion so axe reads the final colors, not a mid-fade frame. No rule is disabled.

To run them:

1. `npm ci --prefix site`, then once `npx playwright install chromium` in `site/`.
2. `npm run site:build` (the tests read `site/dist/`).
3. `npm run site:smoke`.

CI runs them after `site:check` and before deploy.

### Lighthouse

`site/scripts/lighthouse.ts` serves `site/dist/` with `serve-dist.ts` on a free port, then runs Lighthouse (`lighthouse`, pinned) three times on each of three pages with the mobile preset, its default throttling and Playwright's Chromium: the home page, `/cards/chase/sapphire-reserve/` and `/tools/award-price/?from=JFK&to=HND&cabin=business&carrier=JL`. It takes the median per category, prints a table and exits 1 when a median is under its budget (`site/scripts/lighthouse-lib.ts`).

- Accessibility, best practices and SEO must each be at least 95.
- Performance must be at least 90 in CI, where scores vary between runs. `npm run site:lighthouse -- --strict` requires 95; the review task runs it locally and records the result.

CI runs it after the smoke tests and before deploy, so a failing score leaves the previous deploy live. A run takes about a minute.

## Build settings

The build reads these environment variables. All are optional.

- `OP_TODAY`: the date the site treats as today, as `YYYY-MM-DD`. Without it, the build uses the current date. CI sets it once per job so the build, the check and the smoke tests share one date; the check, without it, takes the date the built tool data carries.
- `OP_COMMIT`: the short commit hash shown on the site.
- `OP_DATA_DATE`: the date of the last commit that touched `data/`.
- `OP_RELEASE`: the latest release tag, as `vX.Y.Z`. With it, the Data page shows the Releases and CDN channels, the latest release and the jsDelivr links, and the Dataset JSON-LD gains a `version` and a SQLite download. Empty or unset means no release yet; any other value fails the build. The workflow takes it from the newest `vX.Y.Z` tag (`git describe` can't reach release tags, which sit on commits outside `main`); the release job starts the `site` workflow after each release.
- `OP_STATUS_DIR`: a folder holding `last-verified.json`, the watcher's freshness record. If the file is missing, the build prints a warning and leaves the freshness marks off.

The workflow sets `OP_COMMIT` and `OP_DATA_DATE` from git. It fetches `last-verified.json` from the `status` branch into a temporary folder and points `OP_STATUS_DIR` at it. If that fetch fails, the build still runs without freshness marks.

## One-time setup (owner)

1. In the repo, go to Settings, Pages, and set Source to "GitHub Actions".
2. In the DNS for iexj.com, add a record: `CNAME op` pointing to `momentmaker.github.io`. If the iexj.com zone is on Cloudflare, set the record to DNS only (grey cloud, proxy off). GitHub needs to reach the name directly to issue the HTTPS certificate.
3. In Settings, Pages, set Custom domain to `op.iexj.com`. Wait for the DNS check to pass, then tick "Enforce HTTPS".
4. Optional but recommended: verify iexj.com for the `momentmaker` account (account Settings, Pages, Verified domains). This stops any other repo or account from claiming the domain.

Then push to `main` (or run the `site` workflow by hand) and check that:

- the `site` workflow run succeeded;
- `https://op.iexj.com/` shows the home board over HTTPS;
- `/favicon.ico`, `/robots.txt` and `/sitemap.xml` respond;
- a card page's source has the canonical link, the description and the JSON-LD;
- Google's Rich Results Test reads the card page's JSON-LD without errors.
