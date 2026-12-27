# open-points: Watcher (Plan 3) — Design

**Date:** 2026-12-01
**Status:** Draft for review
**Parent spec:** `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§5.1 fetch layer, §5.3 watcher, §8 definition of done)

## 1. Purpose

The backfill records each card's history up to today. The watcher keeps it current: it notices when an issuer page or a points blog shows a change, and turns that into a draft PR or an issue for a human to review.

### Success means

- Every watched page is checked once a week, and every card has a `last_verified` date no older than 14 days.
- A change to a card's annual fee, welcome offer, earn rates or foreign transaction fee on its official page becomes a draft PR within a week. The PR has events, sources and an evidence table, and passes `npm run validate`.
- An in-scope blog post about a tracked card triggers a check of that card's pages the same day, and its leads can narrow the date of the change.
- Fetch failures, stale cards and a reached budget cap each show up as an issue. Nothing fails silently.
- Model spend stays under a monthly cap: `monthly_cap_usd` in `watch/config.json`, currently $50. It started at $30 and went to $50 on 2026-12-06 (#167), when the dataset passed 60 cards (bulk-backfill design §5).
- `feeds/changes.atom` and `feeds/changes.json` are current after every merge to `main`.
- The watcher runs for 3 weeks with no open staleness issues (the 1.0 condition in the parent spec §8).

### Not in this part

- CFPB agreements. Dropped on 2026-12-09: blog leads and live pages cover what they were for.
- A program extractor. A substantive change on a program page opens an issue, not a PR.
- Transfer bonuses as data. The data model has no place for them yet; posts about them become issues.
- Auto-merging. A human merges every PR.

## 2. Decisions

| Decision | Choice |
|---|---|
| Scope | One spec and one plan for page watcher, freshness, feed watcher and change feeds |
| Runtime | GitHub Actions on a schedule, plus manual dispatch |
| Models | Anthropic API with `ANTHROPIC_API_KEY` as a repo secret. Triage and feed classification: `claude-haiku-5-5`. Extraction: the existing `EXTRACTION_MODEL` (`claude-opus-5-5`). |
| Budget | A per-run budget and a monthly cap (now $50; $30 at first, see §1). At the cap, runs still record verification but make no model calls, and one issue says so. |
| Change detection | Previous normalized page text kept in a private Cloudflare R2 bucket; a small model triages each diff as cosmetic or substantive; only substantive changes are extracted |
| Feed posts | A post about a tracked card re-checks that card's pages, then its leads go through `checkLead` and `applyLeads`. Applied leads go into the card's draft PR; otherwise an issue lists the leads and reasons. |
| Review | A human merges every PR. An open watcher PR or issue for the same card or page is updated instead of duplicated. |

## 3. Design

### 3.1 Workflows

| Workflow | Schedule | Does |
|---|---|---|
| `watch-pages.yml` | Weekly, Saturday 06:00 UTC (Monday until 2026-12-12) | Page check for every watched URL, then the freshness check |
| `watch-feeds.yml` | Daily, 06:30 UTC | Feed watcher |
| `changes-feed.yml` | On push to `main` | Runs `npm run build:feeds`; commits `feeds/` only if the content changed |

All three also run on `workflow_dispatch`; `watch-pages` accepts an optional card id to check one card.

Secrets: `ANTHROPIC_API_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`. The workflows that open PRs and issues get `contents: write`, `pull-requests: write` and `issues: write`.

Each run writes its actions and costs to `$GITHUB_STEP_SUMMARY`.

### 3.2 State

**`status` branch** (one commit per run, never merged into `main`):

| File | Holds |
|---|---|
| `last-verified.json` | card id → date of last successful verification |
| `pages.json` | URL → normalized hash, date of last successful check, date of last change, date of last Wayback save, consecutive failures |
| `feeds-seen.json` | post GUID → date first seen; entries older than 90 days are dropped |
| `feeds-skipped.json` | post GUID → date, title, link, published date, skip kind and what decided it (`title` or `classifier`) for every post skipped as noise (§3.6). A skipped post isn't marked seen: it is read again if its title or date changes. Entries older than 90 days are dropped with `feeds-seen.json` |
| `spend.json` | `YYYY-MM` → model spend in USD |

**R2 bucket** (private): the latest normalized text of each watched URL, keyed by the SHA-256 of the URL. Raw fetched content is never committed (parent spec §5.1).

### 3.3 What is watched

- Each card's `links.official` and `links.terms` (when not null).
- Each program's `links.official`.

**Award and hotel charts.** Each chart's official pages in `pipelines/charts/targets.json` are watched; a substantive change opens or updates an "Award chart page changed: <chart id> (<url>)" issue, as for program pages (§3.4 step 5). Every watched page, HTML (fetched or rendered) or PDF, is checked against the host's `robots.txt` first (a disallowed page is a watch failure, "robots.txt disallows <url>", never fetched or rendered); PDFs are then fetched as bytes through `PoliteFetcher` (same user agent, retries and per-host spacing as HTML) and read with `pdfText` (`pipelines/charts/pdf.ts`); the text is then normalized, hashed, diffed and triaged like HTML. A chart with no official page the watcher can read (no official HTML or PDF) is watched through its first two blog pages in the file instead. Their issues say the page is a blog source (secondary), so the owner checks the program's own site before changing the chart.

Pages that needed rendering in the backfill (Amex, Capital One), and Citi, whose card pages fill in their offers by script (added 2026-12-24), are rendered with `PlaywrightRenderer`; the rest are plain fetches with `PoliteFetcher`. Which hosts render is listed in `watch/hosts.json`. Each page's status records whether it was last read rendered (`rendered`). When that changes, the next check is dated like a first check, from the last date our data records, because values the old reading missed may be much older than the previous check.

**Pages that aren't watched.** A site that blocks non-browser clients, or whose `robots.txt` can't be read, isn't watched: the robots rules (`pipelines/leads/robots.ts`) don't allow fetching a host whose `robots.txt` can't be read, and the watcher doesn't work around a block. Such a host or page goes in the `skip` list in `watch/hosts.json`, each entry with a `host` or a `url`, the `reason` and the `since` date:

| Host | Since | Reason |
|---|---|---|
| `www.united.com` | 2026-12-09 | Resets every non-browser connection, `robots.txt` included (#218) |
| `www.thankyou.com` | 2026-12-09 | Serves a blank self-submitting form to plain fetches; `robots.txt` returns HTTP 500 (#219) |
| `www.americanexpress.com` | 2026-12-21 | From GitHub's runners, `robots.txt` can't be read and rendered pages get HTTP 403 (#521) |
| `www.bankofamerica.com` | 2026-12-21 | Offers load by script; rendered pages get HTTP 403 from GitHub's runners, and a plain fetch has no offer (#522) |
| `www.aircanada.com` | 2026-12-27 | HTTP 403 from GitHub's runners (#524) |
| `www.aerlingus.com` | 2026-12-27 | Rendered page refused with HTTP 405 (#525) |
| `www.alaskaair.com` | 2026-12-27 | Serves an HTTP 406 error page to non-browser clients, from a home connection too (#527) |
| `www.ana.co.jp` | 2026-12-27 | Serves a "heavy traffic or maintenance" page to non-browser clients, `robots.txt` included (#526) |
| `www.china-airlines.com` | 2026-12-27 | Rendered page refused with HTTP 403 (#528) |
| `www.delta.com` | 2026-12-27 | HTTP 444 from GitHub's runners (#529) |
| `shebamiles.ethiopianairlines.com/miles/spend-miles` (one page) | 2026-12-27 | HTTP 403 from GitHub's runners; the site's chart page still loads (#530) |
| `www.etihad.com` | 2026-12-27 | `robots.txt` can't be fetched from GitHub's runners (#523) |
| `www.marriott.com` | 2026-12-27 | HTTP 403 from GitHub's runners (#531) |
| `www.saudia.com` | 2026-12-27 | Serves a bot challenge (#532) |
| `www.virginatlantic.com` | 2026-12-27 | `robots.txt` can't be fetched from GitHub's runners (#533) |

The 2026-12-27 entries each failed both weekly page runs, on 2026-12-19 and 2026-12-26, the same way. The data keeps the programs' official links; only the watcher passes them over. A chart whose official pages are all skipped is watched through its blog pages instead (up to two, as secondary), as if it had no official page. A skipped page gets no page check, no failure issue and no staleness issue. The next page or feed run drops it from `pages.json` and closes its site's failure issue with the reason once no other page on that site is failing. `npm run watch:report` lists it as "not watched: <reason>", never as stale, failing or never verified. The daily blog feeds (§3.6) cover these programs: they stay in the tracked list the feed classifier sees, so a post about them still becomes a `lead` issue.

**GitHub Actions access.** Issuer sites may block datacenter IPs. The first plan task renders every watched page from an Actions runner. Any host that fails moves to Cloudflare Browser Rendering, behind the existing `PageSource` interface. Only the render step changes.

### 3.4 Page check

For each watched URL:

1. **Fetch and normalize.** Remove scripts, navigation and footers, dates, tracking parameters, and blocks matching per-host patterns in `watch/normalize.json` (rotating promotions, for example). Hash the result with SHA-256.
2. **Unchanged hash.** Mark the card verified today. Done.
3. **Changed hash.**
   1. **Wayback.** Save the page with Save Page Now (anonymous, paced). A failed save is noted in the PR or issue and does not stop the check.
   2. **Triage.** The small model gets a line diff of the previous and new normalized text and the card's current replayed state. It returns `cosmetic` or `substantive` with a one-line reason. When unsure it must answer `substantive`, so triage can skip work but never hide a change.
   3. **Cosmetic.** Store the new text in R2, update the hash, mark the card verified.
   4. **Substantive, card page.** Run the extractor (API path, with quote checks) on the new text. Compare the extracted fields with the card's current replayed state for new applicants, using the backfill's change detection (earn rates compared without wording).
      - **Differences** become events on branch `watch/<card-id>`. Each event's `effective` is `{not_before: <the URL's last successful check>, not_after: <today>}`. Its sources are the Wayback save and the issuer page, with the extracted quote. The draft PR's evidence table shows the triage reason, a diff excerpt, and the old and new values.
      - **No differences.** Mark the card verified. Extraction found nothing new, which is a normal outcome.
      - Either way, store the new text in R2 and update the hash.
   5. **Substantive, program page.** Open or update an issue with the diff excerpt and the triage reason. Store the new text and update the hash.
4. **Fetch errors** (blocked, 4xx or 5xx, or a blank render). Do not mark the card verified. At the end of the run, open or comment on one "Watch failure: <host>" issue per site, listing that run's failing pages under each error. A page counts as recovered after three consecutive successes; the site's issue closes once none of its pages is failing. (One issue per page until 2026-12-14: a site that refuses `robots.txt` fails every page on it the same way, and the Dec 14 run opened 41 issues for 12 sites.)

**First run.** With no previous text in R2, each page is stored as its baseline. Because the stored data must match the live page, the extractor runs once on every card page, and any difference from the replayed state becomes a PR. Program pages are only stored. Expected cost: about 41 pages × $0.07 ≈ $3 at most.

### 3.5 Freshness

After each page run, every card whose `last_verified` is more than 14 days old gets a "stale" issue, opened or updated. It closes when the card is next verified.

### 3.6 Feed watcher

1. **Feeds.** `watch/feeds.json` lists the RSS feeds: Doctor of Credit, One Mile at a Time and Frequent Miler. Prince of Travel (Canada) was removed when v1 narrowed to the US on 2026-12-03.
2. **New posts only.** Fetch each feed politely; skip posts already in `feeds-seen.json`.
3. **Skip noise by title.** A title that starts with a rumor tag (`[Rumor]`, `Rumor:`) or a roundup name (`Last Chance Deals`, "Week in Review", "Weekly Roundup", "Best Posts Last Week") is skipped before any model call. The rules are anchored to the start of the title, so they only match titles that can't announce a change.
4. **Classify.** The small model gets the title, the summary and the list of tracked cards and programs, with programs whose award chart is `pricing: dynamic` marked "awards priced dynamically". It returns `in_scope`, a `kind` (`card-change`, `new-card`, `transfer-bonus`, `transfer-partner`, `devaluation`, `other`), the ids of the tracked cards it mentions, and `skip`: `none`, or why the post brings no new public data:

   | `skip` | For |
   |---|---|
   | `rumor` | rumors, leaks and speculation |
   | `targeted-offer` | targeted, NLL, upgrade, retention or referral-only offers |
   | `roundup` | deal and best-of roundups |
   | `dynamic-pricing` | award price moves on a program marked as priced dynamically |
   | `program-promo` | loyalty program promotions and rules that aren't card terms (join bonuses, promo codes, Companion Pass deadlines) |
   | `offer-ending` | "Last Call" or "ending soon" reminders with no new value |

   A noise post is kind `other`, and `skip` is honored only on kind `other`: a post the classifier gives a change kind (`card-change`, `new-card`, `transfer-bonus`, `transfer-partner`, `devaluation`) is always handled as a change, whatever its `skip`. The model is told to answer `none` when unsure, because a missed change costs more than an extra issue.

   A skipped post still re-checks the pages (§3.4) of the cards and programs it names; only its issue is left out. An `offer-ending` post is skipped only when every offer amount in its title and summary (`80K`, `80,000`) matches a points amount in the named cards' recorded public offers. If it names no amount, or names one we haven't recorded, it opens a lead issue. Every skipped post is logged with its kind and recorded in `feeds-skipped.json`.

   The rules were drawn from 12 lead issues triaged on 2026-12-09, where only one (#220) was new data; the 12 are the test fixtures.
5. **A post about a tracked card:**
   1. Run the page check (§3.4) on that card's pages first. A blog post often means the issuer page just changed, and the page is the primary source.
   2. Fetch the post (after a `robots.txt` check) and extract leads from it with the existing lead schema, with the post as `source_url`.
   3. Run the leads through `checkLead` and `applyLeads` against the card's timeline. That timeline includes any change the page check just found, so a post's date can narrow the watcher's window from "last check to today" to the day of the post.
   4. If anything applies, add it to the card's `watch/<card-id>` draft PR. Otherwise open an issue listing the leads and why each was not applied.

   The merge rule from the leads design still holds: leads never change a card's current terms, so a post alone never changes them. Current terms change only through the page check.
6. **Anything else in scope** (a new card, a transfer bonus, a transfer partner change, a devaluation, a future-dated announcement) opens an issue labeled `lead` with the summary and link.

### 3.7 Change feeds

`npm run build:feeds` writes `feeds/changes.atom` and `feeds/changes.json`:

- one entry per event across all data files, newest effective date first, latest 200;
- entry id `<entity-id>#<event-key>`;
- a generated title, such as "Amex Platinum: annual fee $695 → $895 (new applicants)", linking to the data file;
- events whose sources are all secondary marked unverified.

The output depends only on the data, so the workflow commits only when the content changed.

### 3.8 Interfaces

| Interface | Real | Fake (tests) |
|---|---|---|
| `Forge` (branches, PRs, issues, labels) | `gh` CLI | in-memory record of calls |
| `BlobStore` (previous page text) | R2 through its S3 API | in-memory map; disk for `--dry-run` |
| `StatusStore` (the `status` branch files) | git worktree on the `status` branch | in-memory |
| `Triage` | Anthropic API, small model | scripted answers |
| `FeedClassifier` | Anthropic API, small model | scripted answers |
| `CardExtractor` | existing `ClaudeExtractor` | existing fakes |

`npm run watch:pages -- [--card <id>] [--dry-run]` and `npm run watch:feeds -- [--dry-run]` run the same code locally. `--dry-run` uses a disk blob store and prints the PRs and issues it would open instead of creating them.

`npm run watch:report` prints the health check in one place: each card's and program's last verified age, anything past `stale_days`, failing pages, pages the skip list leaves unwatched with the reason, the recent `watch-pages` and `watch-feeds` runs, and this month's spend against the cap. It reads the `status` branch and `gh run list`, makes no model calls and always exits 0.

## 4. Testing

- **Normalizer:** saved page fixtures; dates, tracking parameters and listed promo blocks do not change the hash; a fee change does.
- **Page check:** one test per path: unchanged, cosmetic, substantive with a difference (PR with the right window and sources), substantive without one (verified), program page (issue), fetch error (one failure issue per site, not verified), three successes on every page of a site close its failure issue, first run (baseline plus extraction), budget cap reached (verification recorded, no model calls, one issue).
- **Freshness:** a card older than 14 days opens an issue; verification closes it; a second stale run updates rather than duplicates.
- **Feeds:** seen posts are skipped; out-of-scope posts do nothing; of the 12 triaged lead posts, only the public offers open issues, rumor and roundup titles never reach the model, and every skipped post is logged and recorded; a tracked-card post runs the page check, then becomes a PR when a lead applies or an issue when none does; new-card and transfer-bonus posts become `lead` issues.
- **Duplicates:** a second change to a card with an open watcher PR updates that PR.
- **Change feeds:** golden files for both formats; unverified events are marked; output is stable when the data is unchanged.
- **Access check:** a one-off workflow run that renders every watched page from Actions and reports which hosts fail.

## 5. Costs

| Item | Estimate (41 pages now; about 300 at full US scale) |
|---|---|
| Triage, per changed page | under $0.01 |
| Extraction, per substantive change | about $0.07 |
| Feed classification | about 40 posts a day, under $0.01 each |
| Feed lead extraction | a few posts a week, about $0.07 each |
| First run | about $3 |
| Monthly | about $5–15 now, $20–40 at full US scale; capped at $50 (was $30) |

## 6. Risks

| Risk | Mitigation |
|---|---|
| Issuers block GitHub Actions IPs | Access check first; failing hosts move to Cloudflare Browser Rendering |
| Noisy pages change every week | Per-host normalization patterns; triage filters cosmetic changes cheaply |
| Triage misses a real change | Triage must answer `substantive` when unsure; the first run and any feed post re-check pages fully |
| Wayback Save Page Now is slow or refuses | A failed save is noted and the check continues; the issuer page is still cited |
| Spend runs away | Per-run budget, monthly cap, spend recorded on the `status` branch |
| Duplicate PRs and issues | Open items for the same card or URL are found and updated |
| The `status` branch grows | One small commit per run; `feeds-seen.json` drops entries after 90 days |
