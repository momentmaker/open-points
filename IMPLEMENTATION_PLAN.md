# open-points v1 — Implementation Plan

Spec: `docs/superpowers/specs/2026-11-29-open-points-v1-design.md`

## Stage 1: Core
**Goal**: Data format, JSON Schemas, library (replay, asOf, routes), validation, build outputs, seed data, CI.
**Success Criteria**: `npm test`, `npm run typecheck`, `npm run validate` and `npm run build` all pass on the seed dataset in CI.
**Tests**: dates, pointer changes, replay/asOf, schemas, loading, identity/reference/scope checks, routes, validate, build. Details in `docs/superpowers/plans/2026-11-30-open-points-core.md`.
**Status**: Complete

## Stage 2a: Extraction
**Goal**: Format fixes, fetch layer, Wayback, page text, Claude extractor, accuracy set and runner.
**Success Criteria**: All tests pass; `npm run eval:accuracy` meets precision ≥ 0.98 and recall ≥ 0.80 on the hand-verified set.
**Tests**: fetch, wayback, text, verify, facts, budget, extractor (stubbed client), accuracy scoring. Details in `docs/superpowers/plans/2026-11-29-open-points-extraction.md`.
**Status**: Complete (gate met 2026-11-30). The accuracy set was filled by Claude; on 2026-12-09 an independent agent re-read all 26 pages and 314 of 318 values agreed (one fix, #375). No person has checked it.

## Stage 2b: Wayback backfill
**Goal**: URL discovery, observations, change detection, bisect, assembly, evidence and PRs, one card at a time.
**Success Criteria**: A dry run for the Sapphire Reserve reproduces $450 → $550 (January 2020) → $795 (June 2025) for new applicants, and its file passes `npm run validate`.
**Tests**: observe, changes, bisect, assemble, evidence, pr, targets. Details in `docs/superpowers/plans/2026-11-30-open-points-backfill.md`.
**Status**: Complete (Sapphire Reserve backfill merged in PR #1 on 2026-11-30)

## Stage 2c: Leads and agreements
**Goal**: Blog leads, existing-cardholder events, issuers whose archived pages are JavaScript-only. (CFPB card agreements were dropped on 2026-12-09: blog leads and live pages cover what they were for.)
**Success Criteria**: Amex Platinum history with sourced events; Sapphire Reserve existing-cardholder fee dates.
**Tests**: Rendered archive, leads and lead evaluation; details in `docs/superpowers/plans/2026-11-30-open-points-rendered-archive.md` and `2026-12-01-open-points-leads.md`.
**Status**: Complete (2026-12-09). Rendered archive and blog leads are built; Amex Platinum's existing-cardholder fee events cite Amex press releases and Sapphire Reserve's existing-cardholder fee chain is recorded (#378).

## Stage 3: Watcher + feeds
**Goal**: Weekly page watch and daily feed watch (pages went weekly on 2026-11-30, spec §5.3), Save Page Now, triage and extraction, draft PRs, RSS leads with a noise filter, `status` branch, change feeds.
**Success Criteria**: Runs on schedule for 14 days with no unresolved staleness issues, counted from the first run that covers every card (2026-12-14), so 2026-12-28 at the earliest. Check with `npm run watch:report`.
**Tests**: Normalizer, change classification, dry-run PRs; details in `docs/superpowers/plans/2026-12-01-open-points-watcher.md`.
**Status**: Built and running (2026-12-09); waiting on the 14-day criterion. Sites that block non-browser clients or whose robots.txt can't be read (united.com, thankyou.com; americanexpress.com and bankofamerica.com since 2026-12-21; eleven airline and hotel sites since 2026-12-27) aren't watched; the feeds cover them, and a chart whose official page is skipped is watched through its blog pages.

## Added along the way
- Bulk backfill of every in-scope US card (97), plus hand-added cards where the live page blocked reads: `docs/superpowers/plans/2026-12-02-open-points-bulk-backfill.md`.
- Card application rules: `docs/superpowers/plans/2026-12-06-open-points-application-rules.md`.
- Award and hotel charts (three format rounds) and programs' bookable partners: `docs/superpowers/plans/2026-12-07-*` and `2026-12-08-*`.

## Stage 4: Distribution + release
**Goal**: npm package and CLI, generated types, `redirects.json`, `check-breaking`, release workflow, SQLite asset, a site for people to browse the data at op.iexj.com, `llms.txt`, and a rewritten README as the last step.
**Success Criteria**: A tagged 0.x release is installable from npm and served from jsDelivr; op.iexj.com is live.
**Tests**: check-breaking, package exports, CLI.
**Status**: Complete (2026-12-12). A (versioned releases: `redirects.json`, `check-breaking`, the release workflow, the SQLite asset, the site's release links) is done and v0.1.0 is released. C (the public site at op.iexj.com, phases 1–4) is live. B (npm package, CLI, generated types) is on npm: 0.2.1 was published by hand on 2026-12-12 (0.2.0 was published and withdrawn), and later releases publish from the release workflow through npm trusted publishing. D (README rewrite, and the npm package on the site's Data page) is done.
