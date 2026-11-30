# open-points v1 — Implementation Plan

Spec: `docs/superpowers/specs/2026-11-29-open-points-v1-design.md`

## Stage 1: Core
**Goal**: Data format, JSON Schemas, library (replay, asOf, routes), validation, build outputs, seed data, CI.
**Success Criteria**: `npm test`, `npm run typecheck`, `npm run validate` and `npm run build` all pass on the seed dataset in CI.
**Tests**: dates, pointer changes, replay/asOf, schemas, loading, identity/reference/scope checks, routes, validate, build. Details in `docs/superpowers/plans/2026-11-30-open-points-core.md`.
**Status**: Not Started

## Stage 2: Fetch + backfill
**Goal**: Fetch layer with private cache; Wayback, CFPB and blog sources; extraction with an accuracy set; bisect; one PR per card.
**Success Criteria**: Flagship cards reproduce known histories (e.g. Sapphire Reserve $450 → $550 → $795); extraction meets the accuracy threshold.
**Tests**: Accuracy set, bisect, PR assembly in dry-run mode.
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
