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
**Status**: Complete (gate met 2026-11-30; the accuracy set still needs a human review)

## Stage 2b: Wayback backfill
**Goal**: URL discovery, observations, change detection, bisect, assembly, evidence and PRs, one card at a time.
**Success Criteria**: A dry run for the Sapphire Reserve reproduces $450 → $550 (January 2020) → $795 (June 2025) for new applicants, and its file passes `npm run validate`.
**Tests**: observe, changes, bisect, assemble, evidence, pr, targets. Details in `docs/superpowers/plans/2026-11-30-open-points-backfill.md`.
**Status**: Complete (Sapphire Reserve backfill merged in PR #1 on 2026-11-30)

## Stage 2c: Leads and agreements
**Goal**: Blog leads, CFPB card agreements, existing-cardholder events, issuers whose archived pages are JavaScript-only.
**Success Criteria**: Amex Platinum history with sourced events; Sapphire Reserve existing-cardholder fee dates.
**Tests**: To be planned.
**Status**: Not Started

## Stage 3: Watcher + feeds
**Goal**: Daily page watch, Save Page Now, triage and extraction, draft PRs, RSS leads, `status` branch, change feeds.
**Success Criteria**: Runs daily for 14 days with no unresolved staleness issues.
**Tests**: Normalizer, change classification, dry-run PRs.
**Status**: Not Started

## Stage 4: Distribution + release
**Goal**: npm package and CLI, generated types, `redirects.json`, `check-breaking`, release workflow, SQLite asset, docs site, `llms.txt`.
**Success Criteria**: A tagged 0.x release is installable from npm and served from jsDelivr; the docs site is live.
**Tests**: check-breaking, package exports, CLI.
**Status**: Not Started
