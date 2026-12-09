# open-points: Leads (Plan 2c, part 2) — Design

**Date:** 2026-12-01
**Status:** Draft for review
**Parent spec:** `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§4.6 sources, §5.2 step 2 "collect leads" and step 5 "verify")

## 1. Purpose

The archive backfill (Plans 2b and 2c part 1) gets values right, but leaves three gaps:

1. **Loose dates.** Rendered Amex and Capital One pages are often built from data captured months or years away from the page date, so change windows are wide. Amex Platinum's $695 → $895 is May–November 2025, and some windows span years. Quarterly sampling also leaves Chase windows of days to weeks.
2. **No existing-cardholder dates.** Card pages describe terms for applicants, so every event so far is for new applicants. Fee increases reach current cardholders on different, later dates.
3. **Unreadable years.** Some years have no readable snapshots: Amex before about 2019, and Venture X and Venture X Business after 2021.

Leads are dated claims from blogs and issuer announcements. They close these gaps without overriding what the issuers' own pages showed.

### Success means

- Every change in the lead accuracy set is found with the right date and audience. The set's items include:
  - Sapphire Reserve $795 for new applicants (June 2025) and for existing cardholders
  - Amex Platinum $695 for new applicants and for existing cardholders
  - Amex Gold $325
  - Sapphire Reserve $550 (January 2020)
- `npm run leads -- <id>` updates a card's file, which still passes `npm run validate`, and opens a PR whose evidence lists applied, unconfirmed and conflicting leads.
- No applied lead contradicts the archived pages.

### Not in this part

- History before a card's first readable snapshot, such as Platinum's $450 → $550 in 2017. Adding it means rebuilding the initial state from leads, and most other fields at that date would be unknown.
- Crawling specific sites' archives. Discovery is targeted web search only.
- CFPB agreements (Plan 2c, part 3; dropped on 2026-12-09, see `IMPLEMENTATION_PLAN.md`).

## 2. Decisions

| Decision | Choice |
|---|---|
| Discovery | A headless Claude session per card (`claude -p`, subscription) with only web search and web fetch enabled, asked targeted questions built from the card's timeline |
| Verification | We fetch each lead's URL ourselves (cached, rate-limited, `robots.txt` respected). The page must contain the new value and the date. Leads that fail are "unconfirmed" and never applied. |
| Source types | Blog or forum: `secondary`, URL only, no quote. Press release, program announcement or issuer page: `primary`, with a ≤ 200-character quote that appears on the page. |
| Merge rule | Add and narrow, never override. Contradicting leads are listed, not applied. |
| Entry point | `npm run leads -- <card-id> [--dry-run]`. It works on the committed card file, is idempotent (sources de-duplicated by URL), and opens one PR per card. |

## 3. Design

### 3.1 Questions

`questionsFor(timeline)` builds the session's questions from the card file:

- **Narrowing:** for each event whose window is longer than 7 days:
  > "The {card}'s {field} changed from {from} to {to} between {not_before} and {not_after}. On what date did this take effect for new applicants, and on what date for existing cardholders?"
- **Existing cardholders:** for each annual-fee event, even a narrow one:
  > "When did existing cardholders of the {card} start paying {to}?"
- **Gaps:** for each stretch of more than 12 months inside the timeline with no event and no readable observation (taken from the evidence of the last backfill run, or treated as the whole span when unknown):
  > "What changes did the {card}'s annual fee, welcome offer and earn rates have between {from} and {to}? Give dates and sources."

### 3.2 Leads

The session returns structured output:

```ts
interface Lead {
  path: "/annual_fee" | "/offers/public" | `/earn/${string}` | "/fx_fee_bps";
  audience: "new" | "existing" | "all";
  date: string;                 // YYYY-MM-DD, or YYYY-MM if only the month is known
  from: LeadValue | null;       // same value shapes as extraction: fee amount_minor, offer points/spend/months, earn points/category/channel
  to: LeadValue;
  source_url: string;
  source_kind: "blog" | "forum" | "press-release" | "program-announcement" | "official-page";
  quote: string | null;         // for primary kinds only: the sentence that states the change
}
```

### 3.3 Verification

`checkLead(lead, page)` runs on page text fetched by `PoliteFetcher`, after a `robots.txt` check per host. The page must:

- state the new value, using the same number checks as quote verification;
- state the date, in any common format ("June 23, 2025", "6/23/2025", "2025-06-23"; just the month for a month-only date).

For a primary kind, the quote must appear on the page (whitespace-insensitive) and contain the new value. Otherwise the lead is downgraded to secondary with no quote.

### 3.4 Merge

`applyLeads(timeline, leads)` returns the new timeline plus a report with three lists: applied, unconfirmed and conflicting.

- **Narrow:**
  - **When:** a confirmed `new` or `all` lead matches an event on the same path, with the same `from` and `to` after normalization, and its date lies inside the event's window.
  - **Effect:** the event's `effective` becomes the lead date (or month), and the lead's source is appended. Snapshot sources stay.
- **Existing cardholders:**
  - **When:** a confirmed `existing` lead, or an `all` lead whose date differs from the new-applicant event.
  - **Effect:** a new event for existing cardholders.
  - **Check:** its `from` must equal the replayed existing-cardholder state at that date, or the lead is conflicting.
  - **Key:** `<YYYY-MM>-<field>-existing`.
- **Gap:**
  - **When:** a confirmed lead inside the timeline whose `from` equals the replayed state just before its date, and which matches no existing event.
  - **Effect:** a new event.
  - **Verified or not:** it is verified if any source is primary, and otherwise unverified (all sources secondary, as spec §4.6 defines).
- **Conflicting**, listed and not applied, when any of these hold:
  - the date lies outside the matching event's window;
  - `from` or `to` disagrees with the archive-derived event or the replayed state;
  - two confirmed leads give different dates or values for the same change and audience.
- **Validation:** the result must pass `checkTimeline` (schema, replay for both audiences, overlaps). A lead whose application breaks the check is moved to conflicting and the merge is retried without it.

### 3.5 Output

- The card file is updated in place.
- The PR body lists:
  - **applied leads:** event, date, audience, source and whether it is now verified;
  - **unconfirmed leads:** URL and the reason, either that the page didn't state the value or date, or that `robots.txt` blocked it;
  - **conflicting leads:** what disagreed.
- The cost log records session calls and page fetches.

### 3.6 Lead accuracy set

`eval/lead-set.json` holds about 8 well-known changes. Each has card id, path, audience, expected date and the source URL used to confirm it, found and fetched while building the set; that URL is not given to the model. `npm run eval:leads` runs discovery and verification for each and scores exact date matches. The gate is that all items are found with the correct date (month precision where only the month is known), plus no applied lead that conflicts.

## 4. Testing

- **`questionsFor`:** wide windows, fee events and gaps produce the expected questions; narrow non-fee events produce none.
- **`checkLead`:**
  - the value and date must both be on the page;
  - each date format is accepted;
  - a month-only date matches;
  - a fake quote on a primary lead is downgraded.
- **`robots`:** a parser for `User-agent: *` Disallow and Allow rules, longest match wins; fetch is refused when disallowed.
- **`applyLeads`:**
  - narrow inside the window;
  - reject outside the window;
  - add an existing-cardholder event with the correct `from`;
  - reject a wrong `from`;
  - gap event verified when a source is primary;
  - idempotent re-run;
  - conflicting duplicate leads;
  - the result passes `checkTimeline`.
- **`LeadFinder`:** the args restrict tools to web search and fetch, the output is schema-checked, and a usage limit stops the run cleanly (same patterns as `ClaudeCodeExtractor`).

## 5. Risks

| Risk | Mitigation |
|---|---|
| The model invents a URL or date | Every lead is fetched and checked; unconfirmed leads are never applied |
| A blog has the date wrong | Leads can't override archive windows; disagreements go to the PR for review |
| Sites block fetching or forbid it | `robots.txt` respected; such leads stay unconfirmed |
| Existing-cardholder dates vary by renewal month | The lead date is when the change began; `note` records "at renewal on or after" when the source says so |
| Usage limits on long sessions | One session per card; stored results resume; a limit stops cleanly |
