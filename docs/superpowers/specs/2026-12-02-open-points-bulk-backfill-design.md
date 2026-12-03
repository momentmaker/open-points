# open-points: Bulk US backfill and the partners pipeline — Design

**Date:** 2026-12-02
**Status:** Draft for review
**Parent spec:** `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§4.5 scope rule, §5.2 backfill, §8 definition of done)

## 1. Purpose

The dataset has 19 US cards: the Chase, Amex and Capital One travel cards that earn transferable points. The 1.0 definition of done needs every in-scope US card, and every program, transfer, carrier and alliance reachable from them. This part adds:

- a **partners pipeline** that reads each transferable program's partner page and records every transfer route, with the airline programs, carriers and alliance members those routes reach;
- the remaining in-scope US cards, in three batches, using the existing card backfill.

### Success means

- Every transferable program in the dataset has its complete current partner list as transfer records. Each route has today's ratio, minimum, increment and fee, with a quoted primary source.
- Every airline program reached by a transfer exists, with its carrier. Star Alliance, oneworld and SkyTeam have complete member lists (`members_complete: true`).
- Batch A (about 40 Chase and Amex co-brands) is backfilled with dated history and leads. Each card's PR passes `npm run validate`, including the scope rule.
- Batches B and C run on the same code, with only new target lists and partner sources.
- The watcher covers the new cards and programs within its time and budget limits.

### Not in this part

- Transfer history before today. A later pass will run Wayback history on bank-currency partner pages to date past ratio changes.
- Transfer bonuses: the data model has no place for them.
- Program-specific booking rules beyond `bookable.default: alliance`. They are corrected by hand where known.
- Non-US cards. Canada and Japan were dropped from v1 on 2026-12-03.

## 2. Decisions

| Decision | Choice |
|---|---|
| Order | Batch A (co-brands at Chase and Amex), then B (Citi, Wells Fargo, Bilt, U.S. Bank), then C (co-brands at Citi, Barclays, Bank of America) |
| Partner coverage | Everything reachable: every airline any program in the dataset transfers to, with its carrier and alliance membership |
| Transfer history | Current terms now, dated when read. The watcher keeps them current. Wayback history comes in a later pass |
| Card targets | A `targets.json` PR per batch, researched by hand and reviewed before any backfill runs |
| Card backfill | The existing pipeline through the Claude subscription (`--via session`), then leads, one PR per card |
| Partner extraction | Anthropic API, `EXTRACTION_MODEL`, with quote checks. Name resolution suggestions from `claude-haiku-5-5` |
| Unknown partner names | Proposed in the PR, never written silently |

## 3. Partners pipeline

### 3.1 Sources

`pipelines/partners/sources.json` lists each transferable program, its partner-page URL(s), and whether each page needs rendering. A program may have separate airline and hotel partner pages.

Batch A sources:
- Marriott Bonvoy, Hilton Honors, IHG One Rewards and World of Hyatt;
- a re-read of Amex Membership Rewards, Chase Ultimate Rewards and Capital One Miles, to fill in the partners recorded so far only in part.

Batch B adds Citi ThankYou, Wells Fargo Rewards, Bilt Rewards and U.S. Bank's transferable points.

### 3.2 Extraction

One structured read per page, with output in this shape:

```ts
interface PartnerRow {
  partner: string;            // as the page names it
  kind: "airline" | "hotel";
  ratio: { from: number; to: number };
  minimum: number | null;     // in source-program points
  increment: number | null;
  fee: { amount_minor: number; currency: string } | null;
  transfer_time: string | null;
  quote: string;              // the page text stating this row
}
```

Quotes are checked against the page text the same way card quotes are. A row whose quote can't be found is dropped and listed in the PR.

### 3.3 Resolver

`pipelines/partners/aliases.json` (outside `data/`, because the validator only accepts entity files there) maps partner names to program ids, for example `"Avios (British Airways Executive Club)"` → `global/programs/ba-executive-club`. Names are compared after lowercasing and folding whitespace and punctuation.

- **Known name:** resolves to its id.
- **Unknown name:** becomes a proposal. `claude-haiku-5-5` suggests an id slug, the operating carrier's IATA code, the carrier's name, and its alliance. Proposals are written only after the human accepts them. They appear in the PR as a table, and accepting means merging the PR. Each accepted name is added to `aliases.json`.

### 3.4 Records written

| Record | Path | State |
|---|---|---|
| Airline program | `global/programs/<slug>.json` | `type: airline`, `operator: global/carriers/<iata>`, `pooling: null`, `bookable: { default: "alliance", include: null, exclude: null }`, `links.official` |
| Hotel program | `global/programs/<slug>.json` | `type: hotel`, `operator: "none"`, `bookable: "none"`, the same `links` |
| Carrier | `global/carriers/<iata>.json` | `iata`, `name`, `program` |
| Alliance members | `global/alliances/<alliance>.json` | members keyed by lowercase IATA code, read from star-alliance.com, oneworld.com and skyteam.com; `members_complete: true` once the list is read in full |
| Transfer route | `<country>/transfers/<from-slug>/<to-slug>.json` | all required transfer fields: `ratio`, `minimum`, `increment`, `fee`, `annual_cap: null`, `block_bonus: null`, `transfer_time`, `requires_any_card: null`, `status: active` |

A route that already exists is re-verified when its terms are unchanged. When they differ, it gets a dated event from the last read to today, with the new page as the primary source, as the watcher does. A route missing from a page that previously listed it is not removed automatically. It is listed in the PR as "no longer on the page" for the human to decide, which follows the two-check caution learned from the watcher.

### 3.5 Output

`npm run partners -- <program-id> [--dry-run]` opens one PR per source program, branch `partners/<program-slug>`. The PR body has three tables:
- routes added, with ratio and quote;
- routes changed;
- programs and carriers proposed, which need acceptance.

The run also writes a cost line. `npm run validate`, including the scope rule, must pass before the PR opens.

## 4. Card batches

### 4.1 Targets

Each batch begins with a PR that adds its cards to `pipelines/backfill/targets.json`. Each entry has the card's name, current URL, `render` flag and static fields (network, segment, family, issuer, program, links). The entries are researched by hand from issuer sites. Earlier URLs are found during backfill by the existing Wayback prefix search. Nothing backfills until the targets PR is merged.

Batch A, about 40 cards:
- **Chase:**
  - United: Gateway, Explorer, Quest, Club, Business, Club Business
  - Southwest: Plus, Premier, Priority, Premier Business, Performance Business
  - IHG: Traveler, Premier, Premier Business
  - Marriott: Bold, Boundless, Bountiful
  - Hyatt: World of Hyatt, World of Hyatt Business
  - British Airways, Aer Lingus, Iberia
- **Amex:**
  - Delta: Blue, Gold, Platinum, Reserve, Gold Business, Platinum Business, Reserve Business
  - Hilton: Honors, Surpass, Aspire, Business
  - Marriott: Bevy, Brilliant, Business

The final list is whatever the targets PR settles. A card is in scope by §4.5 of the parent spec.

### 4.2 Running

- **Order:** the partners PRs for a batch merge first, so the cards' programs and routes exist for the scope rule.
- **Backfill:** each card runs with `npm run backfill -- <id> --via session`, then `npm run leads -- <id>`, in the background one card at a time.
- **Usage limits:** a limit stops a run cleanly, and stored answers let the rerun resume.
- **PRs:** one per card, with the existing evidence and leads tables.
- **Merging:** the human merges, singly or in bulk on approval.
- **CFPB:** for issuers that file per-card agreements (Amex here; Citi, Bank of America and Wells Fargo in later batches), quarterly CFPB fee data can narrow annual-fee windows. It is used where it helps, not as a separate pipeline.

### 4.3 Issuers and programs

Batch A adds no new issuers. It adds the programs its cards earn into:
- airlines: Delta SkyMiles, Southwest Rapid Rewards, British Airways Executive Club, Aer Lingus AerClub and Iberia Plus;
- hotels: Marriott Bonvoy, Hilton Honors, IHG One Rewards and World of Hyatt.

These come from the partners pipeline where a transfer reaches them; otherwise they are hand-written in the targets PR. Batches B and C add issuers (Citi, Wells Fargo, Bilt, U.S. Bank, Barclays, Bank of America) in their targets PRs.

## 5. Watcher growth

- The weekly page run grows from about 25 minutes (22 pages) to about 70 minutes after batch A. `watch-pages.yml` `timeout-minutes` goes from 120 to 300 (GitHub allows 360). If a run approaches the limit, the run is split by issuer later.
- `watch/config.json` `monthly_cap_usd` goes from 30 to 50 when the dataset passes 60 cards.
- Program pages added by the partners pipeline are watched like any program page: a substantive change opens an issue, and `npm run partners` is re-run by hand.

## 6. Costs

| Item | Estimate |
|---|---|
| Card backfill, batch A | $0 actual on the Claude subscription; about $200–400 at API prices |
| Partners pipeline | about $0.10 per page on the API; a few dollars per batch |
| Watcher after batch A | about $10–20 a month |

## 7. Testing

- **Partner extraction:** saved partner pages as fixtures; scripted model answers; quote checks drop unverifiable rows.
- **Resolver:**
  - a known name resolves;
  - punctuation and case variants resolve;
  - an unknown name becomes a proposal and writes nothing;
  - an accepted proposal writes the program, carrier and alias.
- **Records:**
  - a new route is written with every required field;
  - an unchanged route is re-verified;
  - a changed route gets a dated event;
  - a route missing from the page is reported, not removed.
- **Alliances:** a full member list sets `members_complete: true`.
- **PR body:** golden output for the three tables.
- **End to end:** a dry run on one saved partner page produces records that pass `npm run validate`.

## 8. Risks

| Risk | Mitigation |
|---|---|
| Partner pages are JavaScript tables | Use the renderer where needed; flag sources that render blank |
| Name resolution picks the wrong program | Unknown names are proposals the human accepts; known names come from a reviewed alias table |
| Hotel programs transfer to dozens of airlines | One PR per source program keeps review in readable units |
| A card fails the scope rule because a route is missing | Partners for a batch merge before its cards |
| Usage limits during a long batch | Runs stop cleanly and resume from stored answers |
| The watcher outgrows its time or budget | Timeout and cap raised in config; split by issuer if needed |
