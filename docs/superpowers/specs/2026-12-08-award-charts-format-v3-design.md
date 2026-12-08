# open-points: Award chart format, round 3 — Design

**Date:** 2026-12-08
**Status:** Draft for review
**Parent specs:** `docs/superpowers/specs/2026-12-07-open-points-award-charts-design.md` (round 1) and `docs/superpowers/specs/2026-12-08-award-charts-format-v2-design.md` (round 2)

## 1. Why

After round 2, five programs still fail validation: Turkish, China Eastern, JAL, Cathay and Velocity. Royal Orchid (#269) stays held, and Copa and Saudia record only their cheaper tier. A diagnosis against each program's sources found three format gaps and a handful of extraction mistakes. The round-1 rule still holds: a wrong price is worse than `unknown`.

| Gap | Seen in | Today |
|---|---|---|
| A. Two price tiers for the same seat | Turkish (Promotion / Award Ticket), JAL (base / PLUS miles), Copa (Saver / Standard), Saudia (Reward / Reward+) | duplicate rows stop the chart, or the chart keeps only the cheaper tier and never says so |
| B. A zone for "everywhere else" | Cathay ("Type 1: any route not involving Type 2 countries"), Velocity ("Other Destinations"), China Eastern ("除Ⅰ和Ⅱ以外的国家", countries other than I and II), Thai (Bangkok to anywhere) | a rest-of-world zone has to list every country, and the converter strips countries no page names |
| C. A table for trips inside one country, whichever country | Turkish (partner same-country awards, 15,000 / 22,500 / 30,000), China Eastern ("一国之内", within one country) | as a general table it prices US→Canada at the domestic rate, a wrong price |
| D. Extraction mistakes the format can already express | JAL (overlapping route zones; the oneworld round-the-world chart stored as a table; seasonal tables with First only), Cathay (multi-carrier chart), Velocity (short- and long-haul merged) | validation stops the chart, or JAL economy and business come back `unknown` on every dated trip |

## 2. Changes

### A. Price tiers
- A table may carry `tier: { "name": "<as printed>", "rank": <integer ≥ 1> }`. `rank` 1 is the cheapest tier; `name` keeps the program's wording ("Promotion Award Ticket", "Saver", "Reward+", "PLUS miles"). A table without `tier` behaves as today.
- Tables that match the same trips (same carriers, trip, season, `within` and zone set) either all carry `tier`, with distinct ranks, or none do. Validation treats `tier` as part of a table's identity, so the duplicate-row and zone/distance clash checks run per tier.
- `awardPrice` prices every applicable tier table with the existing rules, then:
  - `points` is a range from the cheapest tier's lowest price to the dearest tier's highest (a single number when they are equal);
  - a new `tiers` field lists `{ name, rank, points }` per tier in rank order; `tiers` is `null` when no table carries `tier`;
  - if any tier comes back `unknown`, the whole quote is `unknown`; a partial range would hide the dearer price. A tier that doesn't offer the cabin (`"none"`) is left out of the range and the list; if no tier offers it, the quote is `not-bookable` (`cabin`).
- `awardOptions` ranks a tiered quote by its lowest price, as it already does for a season range.
- Extraction: when a chart prints parallel price columns for the same routes (Saver / Standard, Promotion / Award, base / PLUS), the model writes one table per tier with the tier named as printed. The two-run alignment and union match tables by tier as well as by carriers, trip, season and area.
- Migration: none. Copa's and Saudia's merged charts keep the cheaper tier alone until their reruns add the dearer tier.

### B. Catch-all zone
- A zone may be `{ "rest": true, "except": ["<ISO country>", ...] }`: every airport that no other zone in its zone set holds, minus airports in the `except` countries. It lists no members of its own.
- Resolution: an airport resolves to a named zone first; only if none holds it, to the catch-all; an airport in an `except` country resolves to no zone (`unknown`, `no-zone`).
- At most one catch-all per zone set. Validation rejects a catch-all with members and a set with two catch-alls. The one-zone-per-airport overlap check ignores the catch-all.
- Guards against an airport landing in the catch-all because a named zone is incomplete:
  - when the converter removes a country from a named zone because no page names it, it adds that country to the set's catch-all `except` list;
  - when a zone set with a catch-all also has an empty named zone, the converter drops the catch-all and its rows, with a Check these line. Those trips are `unknown`.
- Extraction: the prompt asks for a zone with `rest: true` when a chart defines a zone as "all other countries", "any route not involving …" or "other destinations".

### C. Same-country table
- `within` gains the form `"same-country"`: the table applies only when every airport of the trip (origin, connections, destination) is in one ISO 3166-1 country, whichever country that is. Its precedence is that of any `within` table (round 2 §F).
- It may carry its own `zones` and distance bands, so China Eastern's group II ↔ group II row can only match US→US, Canada→Canada and so on, and mainland China rows keep their 1–1,200 km bands.
- "Country" is the airport's ISO country code. Hawaii is US. Puerto Rico has its own code (PR), so JFK–SJU is not same-country and falls to the general table; a program that prices Puerto Rico as domestic is a known edge, listed in the chart's Check these lines when its source says so.
- Per-segment charts: the round-2 rule applies. When only some legs are inside one country, the quote is `unknown` ("price it leg by leg").
- Extraction: the prompt asks for `within: "same-country"` when a table applies to "domestic flights within the same country" on any carrier or country.

### D. Prompt fixes
- Zones within one map must not overlap. If two printed routes share an airport, make a smaller zone for it and repeat the row (JAL: Haneda, Narita, Kansai/Chubu).
- Skip round-the-world and multi-carrier itinerary charts; they price an itinerary across several airlines, not one carrier's trip (JAL's oneworld round-the-world chart, Cathay's multi-carrier chart). Mention them in notes.
- A seasonal table carries every cabin the chart prices in that season, copying season-less cabins into it (JAL first-class seasons).
- A price that depends on a flight number is left blank (JAL JL031/JL034).
- Short-haul and long-haul charts with different zone maps stay separate tables (Velocity).

If the model still makes these mistakes: overlapping zones and round-the-world tables fail validation, so the run stops; a season table missing cabins gives `unknown`. A flight-number price the model fills in anyway passes validation, so the PR review checks JAL's Bangkok rows by hand.

## 3. Not in this round
- Prices that depend on flight number, and Japan domestic charts whose zones are defined by routes rather than airports: left `unknown`.
- Nested `within` areas that both apply (Velocity Australia-domestic inside short-haul): unchanged; they blend into a range.
- Availability of each tier: the quote names the tiers; whether saver space exists is a live-availability question (round 1, not in scope).

## 4. Build and order
One plan, tasks in this order: A (tiers) → B (catch-all) → C (same-country) → D (prompt fixes). Each task: schema, pricing, checks, extraction prompt and converter, a §11 line in the round-1 spec and its §3.1 field table, tests, and the affected goldens. After the plan lands, rerun through the usual review, with merges on the owner's approval:
- the five failing programs: Turkish, China Eastern, JAL, Cathay, Velocity;
- Royal Orchid, after closing #269 with the owner's approval;
- Copa and Saudia, to record their dearer tiers;
- EVA, Air China and TAP, to recover prices the price check now reads (#289).

## 5. Testing
- Schema and validation fixtures for each new field, valid and invalid: two tiers with the same rank, a tiered and an untiered table matching the same trips, a catch-all with members, two catch-alls in one set, `within: "same-country"` with and without its own zones.
- Pricing:
  - a two-tier quote gives `points` as the range and `tiers` in rank order; a single-tier chart gives `tiers: null`;
  - one tier `unknown` makes the whole quote `unknown`;
  - an airport in a named zone never resolves to the catch-all; an airport in an `except` country resolves to no zone;
  - a catch-all set with an empty named zone loses its catch-all, and those trips are `unknown`;
  - a same-country table prices US→US and never US→Canada; a per-segment trip with one leg inside a country and one outside is `unknown`;
  - `awardOptions` ranks a tiered quote by its lowest tier.
- Extraction: conversion builds `tier`, `rest` and `within: "same-country"`; a removed country lands in `except`; prompts carry the round-3 sentences.
- The three goldens still pass the gate.
