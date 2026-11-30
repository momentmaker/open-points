# open-points: Rendered archive pages (Plan 2c, part 1) — Design

**Date:** 2026-11-30
**Status:** Draft for review
**Parent spec:** `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§5.1 says pages that need JavaScript are rendered; §5.2 backfill)

## 1. Purpose

Some issuers' card pages are empty in the Wayback Machine's raw HTML: their terms load in the browser after JavaScript runs. Amex and Capital One are like this across every year we checked, and Citi's newer pages leave the numbers blank. The backfill (Plan 2b) reads raw HTML, so these cards have no history.

A test on 2026-11-30 showed that opening the archived page in a headless browser fixes this for part of the history:

- Amex Platinum, Jul 2021: "Annual Fee: $695".
- Amex Platinum, Oct 2023: "$695" and "5X points on flights / prepaid hotels".
- Amex Platinum, Oct 2025: "$895".
- Venture X, Nov 2021: "75,000 bonus miles … $4,000 … 3 months".
- Amex pages from 2017–2019 rendered nearly empty.

After about 15 renders the Wayback Machine refused connections. Each render fetches dozens of archived files.

This sub-project lets the backfill read rendered pages, and uses it to backfill every Amex Membership Rewards card and every Capital One Miles card.

### Success means

- Amex Platinum's timeline shows the $695 → $895 change, with the window narrowed to weeks or less, and passes `npm run validate`.
- Venture X's timeline starts at its 2021 launch with its launch offer.
- The accuracy set, including the new rendered cases, still meets precision ≥ 0.98 and recall ≥ 0.80 through the session.
- Rendering never gets the run blocked for more than one back-off, and a blocked run can resume without re-rendering what it already has.

### Not in this part

- History before about 2021 for Amex. It renders empty and waits for blog leads (Plan 2c, part 2).
- Full transfer-partner lists for Amex and Capital One. Only the edges needed for the scope rule are added.
- Co-branded cards (Delta, Marriott, Hilton) and cash-back cards that only become miles when paired (Savor, Quicksilver).

## 2. Decisions

| Decision | Choice |
|---|---|
| Renderer | `playwright-core` driving the installed Chrome (`channel: "chrome"`), with no bundled browser download. GitHub's runners have Chrome, so the watcher can reuse it. |
| What loads | Scripts, data requests, documents and styles. Images, media and fonts are blocked to cut requests to the archive. |
| Which address | The viewer address `web.archive.org/web/<ts>/<url>`, so the archive rewrites and serves the page's scripts and saved data. |
| When to render | Per target, `render: true`. It is explicit because Citi's half-filled pages aren't blank, so an automatic "looks blank" switch would miss them. |
| Pacing | At most one render per 60 seconds, recorded on disk so it holds across runs. |
| Refused connections | Wait 5 minutes and retry once. If it fails again, stop the run cleanly, the same way as a usage limit. |
| Cache | Rendered HTML is cached forever under the viewer URL in `.cache/`, never committed. |
| Extraction | Unchanged: same session extractor, prompt, schema, quote checks and store. Rendered text is just a different page text. |

## 3. Design

### 3.1 Renderer

```ts
interface Renderer {
  render(snapshot: Snapshot): Promise<string>; // HTML after scripts run, Wayback toolbar removed
}
```

- **`PlaywrightRenderer`** launches Chrome once per run and opens one page per render.
  - It blocks `image`, `media` and `font` requests.
  - It navigates to the viewer URL and waits for network idle, capped at 60 s.
  - It removes `#wm-ipp-base` and `#wm-ipp` (the Wayback toolbar) and returns `page.content()`.
- **`PacedRenderer`** wraps any renderer and handles three things:
  - **Cache:** a `DiskCache` keyed by the viewer URL.
  - **Spacing:** a `HostClock`, the same idea as `PoliteFetcher`, enforces at least 60 s between renders.
  - **Refused connections:** one retry after 5 minutes. A second refusal throws `ArchiveBlockedError`, which the backfill treats like `BudgetExceededError`: it stops, records cost, and a rerun resumes.

### 3.2 Pipeline integration

- `BackfillTarget` gains `render?: boolean`.
- `SnapshotObserver` gets its page text from a `PageSource`:
  - `RawPageSource`: today's behaviour, `fetcher` plus `htmlToText`.
  - `RenderedPageSource`: `PacedRenderer` plus `htmlToText`.
- Blank-page detection, extraction, change detection, bisect, assembly, evidence and PRs are unchanged.
- Bisect probes on rendered targets cost one render each, at most 4 per change. That's about 40 extra minutes for a card with 10 changes, and the cache makes reruns free.
- `--estimate` on a rendered target counts renders that aren't cached yet and reports them as time (minutes) next to session calls.
- The accuracy runner gains an optional `render: true` per case.

### 3.3 Data

- **Issuers:** `us/issuers/amex` (American Express) and `us/issuers/capital-one` (Capital One).
- **Programs:** `us/programs/amex-mr` (Membership Rewards) and `us/programs/capital-one-miles` (Capital One Miles).
- **Transfers:** `amex-mr → aeroplan`, `amex-mr → ana-mileage-club` and `capital-one-miles → aeroplan`.
  - A ratio, minimum or fee is filled in only when a primary source states it; otherwise it is `null`.
  - Sources may be rendered official pages, press releases or program announcements.
- **Targets**, all with `render: true`:
  - **Membership Rewards:** Platinum, Gold, Green, Business Platinum, Business Gold, Blue Business Plus, and discontinued MR cards the archive has (EveryDay Preferred, EveryDay), marked `discontinued`.
  - **Capital One Miles:** Venture X, Venture, VentureOne, Venture X Business, Spark Miles and Spark Miles Select.
  - URLs are found by archive prefix searches under `americanexpress.com/us/credit-cards/card/`, `americanexpress.com/us/business/` and Capital One's card and small-business paths. Every URL kept or rejected is logged with the reason.
- **Static fields:**
  - Network: `amex` for Amex; Visa or Mastercard per card for Capital One, from the issuer page.
  - `business: null` for business cards.
  - `predecessor` is `"none"` or `null` when unknown.

### 3.4 Accuracy set

Add about 6 rendered cases: Amex Platinum 2021, 2023 and 2025, Amex Gold (one year), Venture X 2021, and Venture (one year). The expected values are read from the rendered text and marked by the set's provenance note as needing a human check. The gate stays at precision ≥ 0.98 and recall ≥ 0.80.

### 3.5 Run order

1. Accuracy set through the session, including the rendered cases.
2. Amex Platinum alone, as the canary. Review its events before anything else.
3. The remaining cards in one background chain.
4. Review each card's events, then open one PR per card from stored answers.

## 4. Testing

- `PacedRenderer` gets unit tests with a fake renderer and a fake clock for:
  - cache hit without a render
  - 60 s spacing, including across instances that share a disk clock
  - one retry after a refused connection
  - `ArchiveBlockedError` after a second refusal
- `PlaywrightRenderer` gets unit tests against a fake `Page`:
  - toolbar removal
  - the request types it blocks
- **Integration:** a real-browser test is skipped unless `OPEN_POINTS_RENDER_TEST=1`, so CI never contacts the archive.
- `RenderedPageSource` and `RawPageSource` share the observer tests.
- Backfill targets test: every `render: true` target still has valid static fields and URLs.

## 5. Risks

| Risk | Mitigation |
|---|---|
| The archive blocks rendering | 60 s spacing, blocked images and fonts, disk-cached renders, clean stop and resume |
| A snapshot renders a partial page | Quote checks drop values that aren't on the rendered text; unknown readings never create changes |
| Rendered text includes other cards (comparison widgets) | Same as raw pages today: the card name is in the prompt and evidence rows are reviewed |
| Chrome isn't installed (CI, other machines) | The renderer fails with a clear message naming `channel: "chrome"`; the watcher plan will confirm Chrome on runners |
