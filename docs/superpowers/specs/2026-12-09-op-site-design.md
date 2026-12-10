# op.iexj.com: the open-points site

Date: 2026-12-09. Stage 4, part C (see `IMPLEMENTATION_PLAN.md`). Replaces the "Docs site on GitHub Pages" bullet in the v1 design (§6).

## 1. Purpose

A public site where people browse everything in open-points and use it to make decisions, at **op.iexj.com**.

- **Audience:** travelers and points enthusiasts first ("what does this card earn, where can the points go, is this offer good?"); developers and data users one click away in a Data section.
- **Identity:** open-points has its own name, look and voice, as a neutral public dataset. iexj appears as a quiet "made by iexj" credit and a link, never as marketing on data pages.
- **Quality bar:** as polished as iexj.com, in its own visual language (§6).
- **Success:** every entity in the dataset has a fast, accurate, sourced page; the four tools work on the same code as the library; the site ranks in search and gets quoted correctly by AI answer engines; it rebuilds itself on every data change.

The dataset's rule carries over: **a wrong answer is worse than "unknown".** The site shows unknowns as unknown ("Not recorded", "No published chart") and never fills a gap with a guess.

## 2. Architecture

- **Code:** an Astro project in `site/` in the open-points repo, with its own `package.json`, so the library's dependencies stay as they are.
- **Data access:** the build imports the library in `src/` (`loadDataset`, `replay`, `asOf`, `routes`, `awardPrice`, the rules checks) instead of parsing JSON itself, so the site can't disagree with the dataset.
- **View models:** every page's data comes from small pure functions in `site/src/model/` (current terms, history timeline, offer standing, bonus index, coming up, transfer matrix, eligibility). They take the dataset and a date and return plain objects. They're unit-tested with `node:test`, written first.
- **Pages:** static HTML for every entity, generated at build time. No server, no runtime API.
- **Tools:** small client-side islands that import the same `src/` code, bundled for the browser. Each tool loads only the data it needs, when it's opened (award charts and airports are the largest, about 3 MB raw).
- **Search:** Pagefind builds a static index at build time.
- **Freshness:** the build reads the watcher's `status` branch (`last-verified.json`, `pages.json`) for the "verified" marks. If the branch can't be read, the marks are left off; the build doesn't fail.
- **Footer on every page:** "Data as of <date> · commit <sha>", linking to the commit.

### Deploy

- `.github/workflows/site.yml`: on every push to `main` (and by hand), run the library tests, `npm run site:build`, the site checks (§8), then deploy to GitHub Pages.
- Custom domain: `site/public/CNAME` contains `op.iexj.com`. The owner adds one DNS record (`op` CNAME `momentmaker.github.io`) wherever iexj.com's DNS lives and turns on "Enforce HTTPS" in the repo's Pages settings. Nothing changes in the iexj repo.
- A failed build or check leaves the previous deploy live.

## 3. Data change: offer end dates

Before the site's first phase, the card format gains an optional end date for an offer:

- `offer.ends`: a full date (`YYYY-MM-DD`) or absent. It goes on the offer (`offers.public`, `offers.targeted`, …), since a limited-time offer ends as a whole. Absent means "no end date known", which is how every existing offer reads.
- This is a minor format change (a new optional field), allowed in 0.x without a major version.
- Sources: the issuer page's own words ("Offer ends 1/13/2027"), quoted like any other field.
- Pipelines: the extraction prompt and schema read the end date when the page states one; the watcher and backfill carry it through like any offer field; open lead issues (e.g. the Hilton offers ending 2027-01-13) get it filled.
- The site shows "Ends Jan 13" on cards and lists offers ending in "Coming up".

Transfer bonuses are a separate data project with their own spec (§11); the site reserves room for them.

## 4. Pages

URLs are short, permanent and mirror dataset ids.

| Page | URL | Content |
|---|---|---|
| Home (live board) | `/` | readouts (bonus index, changes this month, verified this week, last update); offers at their high; coming up; what changed; tools |
| Card | `/cards/<issuer>/<slug>/` | answer-first summary; current terms (fee, offer with standing badge and end date, earn, FX, credits); offer and fee history chart; full change timeline with sources (new and existing cardholders); where its points go; rules that apply; freshness mark; follow feed |
| Cards index | `/cards/` | filter by issuer, network, fee band, currency; sortable table |
| Programs index | `/programs/` | programs by type: bank, airline, hotel, other |
| Program | `/programs/<slug>/` | earns into it, transfers out (ratios), airlines it can book, its award chart, history |
| Airlines index | `/airlines/` | every airline with its alliance, program and the programs that can book it |
| Airline | `/airlines/<iata>/` | alliance, its own program, programs that can book it |
| Charts index | `/charts/` | award and hotel charts, how each prices, last change |
| Award chart | `/charts/<slug>/` | the chart as readable tables, zones, seasons and tiers, sources; gaps marked "unknown" |
| Hotel chart | `/charts/hotels/<slug>/` | categories by price level, or dynamic pricing with the lowest and highest recorded |
| Alliance, issuer | `/alliances/`, `/alliances/<slug>/`, `/issuers/`, `/issuers/<slug>/` | members; cards |
| Changes | `/changes/`, `/changes/<yyyy-mm>/` | every change, newest first, filterable by kind; Atom and JSON Feed (§7) |
| Coming up | `/coming-up/` | future-dated changes and offer end dates, with countdowns |
| Transfer matrix | `/transfers/` | bank currencies × programs, ratios |
| Tools | `/tools/award-price/`, `/tools/points/`, `/tools/compare/`, `/tools/eligibility/` | §5 |
| Data | `/data/` | schema reference generated from `schema/v0/`, downloads and releases, npm, CDN, `llms.txt`, contributing, license and credit line |
| Search | `/search/` | full-text search (Pagefind) and the palette's jumps, on a page; `noindex` |
| About | `/about/` | what open-points is, how it's sourced and checked, made by iexj |
| Not found | `/404.html` | search box and links to the indexes |

Every fact links to its source; official sources show their quote.

### Home board components

- **Bonus index:** the average public welcome offer across all tracked cards that have one, counting each offer's total points across its tiers and only points rewards, as of today, with a sparkline of the same average at each month-end since the earliest backfilled data. An "up to" offer (any tier with `up_to: true`) is left out of the average, of each month-end in the sparkline and of the matched set behind the yearly change, today or a year ago (owner decision, 2026-12-09): its number is a ceiling, not what an applicant gets. A multi-tier offer without an `up_to` tier still counts at its total. The label states what's averaged and how many cards.
- **Changes this month:** count of events effective this calendar month, split by kind (offers, fees, partners and charts).
- **Verified this week:** cards whose issuer page the watcher checked in the last 7 days, out of those it watches.
- **Last update:** date of the newest commit to `data/`, shown with a departure-board flip on load.
- **Offers at their high:** cards whose current public offer is at or above the highest recorded for that card, plus cards notably below their usual offer. An "up to" offer has no standing, so it's never listed here.
- **Coming up:** the next future-dated events and offer end dates.
- **What changed:** the latest events.

### Offer standing (the "is it high?" badge)

For each card with a current public offer, compare its points with the history of the card's public offers for new applicants:
- **Highest recorded:** at or above every earlier recorded offer.
- **Above usual / below usual:** compared with the most common offer value over the card's history (ties go to the more recent).
- **No badge** when the card has fewer than two recorded offers.
- **Usual, not highest** when every compared offer is the same amount: there's no record to be at (review ruling, 2026-12-09).

The badge always names its basis ("highest of 9 offers recorded since 2019").

**"Up to" offers (owner decision, 2026-12-09).** Some issuers, Amex most of all, show each applicant a personalized offer "as high as" N; the data marks that tier `up_to: true`. A ceiling can't be ranked against flat offers, so:
- An offer with any `up_to` tier gets no badge (no highest, above, below or usual). The card page shows it as "Up to 300,000 points (varies by applicant)", and so does the summary; the cards index shows "Up to 300,000" with no badge.
- A flat offer's standing is computed over the card's earlier flat offers only: earlier "up to" offers are left out of the comparison, and the count ("highest of N") is the number of flat offers compared. Fewer than two flat offers means no badge.
- The offer history chart and list still show every offer, with "up to" ones labeled as such.
- A multi-tier offer whose total is reached by spending more (several tiers, none `up_to`) isn't a ceiling in this sense and keeps its standing.

## 5. Tools

All tools show results as of a date, link their sources, keep their state in the URL (shareable), and say "unknown" with the reason instead of guessing.

- **Award price** (`?from=JFK&to=HND&cabin=business&carrier=JL,NH&date=2027-03-15&via=NRT`; `carrier`, `date` and `via` are optional additions to the first three, and `carrier` is what the tool asks for when it is missing, because the dataset has no schedules to say who flies a route): every program that can book the route, per operating carrier (using `canBook` and the partner rules), with its chart price or "unknown" and why ("no published chart", "zone not recorded", "connection changes the price"). Tiers and seasons show as a range. Labeled "chart price; check availability with the program"; it never claims a seat exists. Shows which bank currencies reach each program, with ratios.
- **Where can my points go** (`?from=chase-ur` or a card id): programs it transfers to (ratio, time, minimum), then the airlines each program can book; filter by alliance or airline.
- **Compare** (`?cards=a,b[,c]`): two or three cards side by side (fee, offer with standing and end date, earn by category, FX, credits, transfer partners) with overlaps and differences marked.
- **Can I get it?** (`/tools/eligibility/`): the visitor enters cards opened or held, with approximate dates; every card shows whether a recorded issuer rule would block it, with the rule's source. Answers stay in the browser (`localStorage`), never sent anywhere. Labeled "published rules only; issuers also decide case by case." A date may be a month only; the tool then checks the first and last day of that month and, if the answers differ, says "uncertain" and names the card whose exact date decides it, never picking a day.
- **⌘K palette:** one box that searches everything (Pagefind) and recognizes tool shortcuts: "JFK HND business" opens the award lookup filled in, "compare sapphire reserve venture x" opens the compare, "chase ur" opens the program. Keyboard and touch.

## 6. Design

Direction "Instrument panels, light ledger ground" (chosen 2026-12-09):

- **Type:** Space Grotesk for text and headings; JetBrains Mono for every number and label readout. Both self-hosted (subset WOFF2) with system fallbacks.
- **Light theme:** pale ground (`#f4f5f3`), white panels with hairline borders, near-black ink.
- **Dark theme:** a designed cockpit (`#0f1416` ground, `#141b1d` panels), not an inversion.
- **Color roles:** amber is the signal for "notable" (highest offer, coming up, changes); green, amber and red are reserved for status; no decorative color.
- **Components:** readout panels with uppercase mono labels; badges; inline SVG sparklines and history charts drawn to scale with a text alternative; tables with tabular numbers.
- **Theme:** follows the visitor's system setting, with a manual switch remembered per browser.
- **Motion:** the "last update" flip and gentle panel reveals only; all off under `prefers-reduced-motion`.
- **Mark and favicons:** the wordmark "open/points" with the amber slash; the favicon is the slash on the instrument ground. Ship `/favicon.ico` (with 48×48), `favicon.svg` (adapts to dark), `apple-touch-icon.png` (180×180), and `site.webmanifest` (192, 512), all declared in every page's `<head>`.
- **Responsive:** every page and tool works at phone width (about 380px) with no horizontal page scroll; wide tables scroll inside their own container.
- **Accessibility:** WCAG 2.2 AA in both themes; full keyboard use with visible focus; semantic tables; text alternatives for charts.
- **Speed:** at most about 40 KB of JavaScript before interaction on any page; tool data loads on demand; Largest Contentful Paint under 2 s on a mid-range phone on a slow 4G profile.

## 7. SEO and AEO

**Search engines:**
- A unique `<title>` and meta description per page, written from its data.
- Canonical URL on every page; `sitemap.xml` with each page's `lastmod` (its newest event's date); `robots.txt` allowing indexing and naming the sitemap.
- JSON-LD on every page: `CreditCard` for cards (issuer, annual fee, offer), `ProgramMembership` for programs, `Airline` for airlines, `Dataset` on the home and Data pages (license ODbL, creator, distribution links), `BreadcrumbList` and `dateModified` everywhere.
- Open Graph and Twitter tags with a generated preview image per page.
- Semantic HTML (one `h1`, ordered headings), fast pages, clean permanent URLs.

**AI answer engines:**
- **Answer first:** each entity page opens with a plain-language summary that can be quoted as is, dated: "As of Dec 9, 2026, the Chase Sapphire Reserve has a $795 annual fee and a 125,000-point welcome offer after $6,000 in 3 months, the highest we've recorded."
- **Question headings:** sections are phrased as people ask ("How much is the annual fee?", "What's the welcome offer?", "Where can the points go?", "How has it changed?"), answered in the first sentence; `FAQPage` JSON-LD where it fits.
- **Dated, sourced facts:** every value carries its date and source link.
- **Machine-readable copies:** `/llms.txt` (overview and index) and `/llms-full.txt` (every entity's current state as compact text); each entity page links its raw JSON in the dataset.
- **AI crawlers allowed** in `robots.txt` (GPTBot, ClaudeBot, PerplexityBot, Google-Extended and others).
- **Stable answers:** a value never changes silently; a change is a new dated event, so a quoted number can be traced to its date.

### Feeds

- Site-wide changes feed: `/feed.xml` (Atom) and `/feed.json` (JSON Feed 1.1), the latest 50 changes.
- Per-entity feeds: `<page>/feed.xml` and `feed.json` beside every card, program, airline, alliance, issuer and chart page (for example `/cards/<issuer>/<slug>/feed.xml`), containing that entity's events and related ones. No accounts.

### Preview images

A 1200×630 image per card, program and chart page (name, offer, standing badge, mark), generated at build time from the same view models. Images are regenerated only when the page's data changes, to keep builds fast.

## 8. Testing and checks

- **Unit tests** (`node:test`, written first) for every view model: offer standing, bonus index, coming up (including offer end dates), changes grouping, transfer matrix, eligibility, award-price result shaping, palette query parsing.
- **Build checks** on every deploy:
  - every entity in the dataset has a page, and every page's entity exists;
  - no broken internal links;
  - HTML and JSON-LD validate; every page has a title, description and canonical;
  - `sitemap.xml` lists every page.
- **Browser smoke tests** (Playwright, against the built site): each tool runs once with a real query; ⌘K opens and navigates; theme switch works.
- **Lighthouse budgets** on the home page, one card page and one tool: performance, accessibility, SEO and best practices at 95 or above.
- **Visual check** of key pages in both themes on desktop and phone before each phase ships.

## 9. Phases

Each phase ends deployed at op.iexj.com.

0. **Offer end dates** (§3): format, prompt, data for open cases.
1. **Foundation:** design system and layout, favicons, home board readouts, card pages, cards index, about, SEO/AEO basics (titles, canonicals, sitemap, robots, JSON-LD for cards), Pages deploy with the custom domain.
2. **Everything browsable:** programs, airlines, alliances, issuers, award charts, transfer matrix, changes, coming up, per-entity feeds, search and ⌘K.
3. **Tools:** award price, points, compare, eligibility.
4. **Polish (done):** preview images, `llms.txt` and `llms-full.txt`, the Data section and schema reference, Lighthouse and accessibility passes, FAQ JSON-LD. Calls made:
   - Lighthouse in CI blocks below 90 for performance (median of 3 runs, since CI scores vary) and below 95 for accessibility, best practices and SEO; `npm run site:lighthouse -- --strict` requires 95 everywhere and is run locally and recorded at review. This is a floor of 90 in CI, not the spec's 95.
   - Zone keys on chart pages and in the award tool stay raw ("type-1", "us48-canada") until the data has zone names; naming them is a data change.

## 10. Relation to the rest of Stage 4

- **A. Release machinery** (check-breaking, release workflow and tags, release assets, SQLite, `redirects.json`): separate spec. The site builds from `main`; the Data section links releases once they exist.
- **B. npm package and CLI:** after A.
- **D. README rewrite:** last; points to op.iexj.com.

## 11. Later, not in this spec

- **Transfer bonuses as data:** its own spec, built alongside site phases 1–2 (a temporary dated event on a transfer: percentage, start, end, targeted or not, sources; going forward from the feed watcher and bank pages, history from two agreeing blogs). The site reserves a `/transfers/bonuses/` page, matrix highlights and "Coming up" entries that light up when the data lands.
- Saved comparisons or accounts: the site stays static.
- Non-US cards: the site's structure allows them; none are in the dataset yet.
