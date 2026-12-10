import type { Dataset, Entity } from "../../../src/dataset.js";
import { kindOfId } from "../../../src/kinds.js";
import type { DateSpec } from "../../../src/dates.js";
import type { Source, Timeline, TimelineEvent } from "../../../src/replay.js";
import { cardView, type CardView } from "./card.js";

type State = Record<string, unknown>;

const SCHEMA = "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/";
export const PREMIER = "us/cards/test-bank/premier";

export function source(overrides: Partial<Source> = {}): Source {
  return { url: "https://example.com/premier", archive_url: null, type: "primary", kind: "official-page", accessed: "2026-12-01", quote: null, ...overrides };
}

export function event(key: string, effective: DateSpec, changes: TimelineEvent["changes"], overrides: Partial<TimelineEvent> = {}): TimelineEvent {
  return { key, announced: null, effective, audience: "new", changes, sources: [source()], note: null, ...overrides };
}

export function entity(id: string, initialState: State, events: TimelineEvent[] = [], effective: DateSpec = "2019-01-01"): Entity {
  const kind = kindOfId(id);
  if (!kind) throw new Error(`fixture id "${id}" has no known kind`);
  const json: Timeline = { $schema: `${SCHEMA}${kind}.schema.json`, id, initial: { effective, state: initialState, sources: [source()] }, events };
  return { id, kind, file: `data/${id}.json`, text: JSON.stringify(json), json };
}

export function card(id: string, initialState: State, events: TimelineEvent[] = []): Entity {
  return entity(id, initialState, events);
}

export function dataset(entities: Entity[]): Dataset {
  return { entities: new Map(entities.map((e) => [e.id, e])) };
}

export function fee(cents: number): State {
  return { amount: cents, currency: "USD", first_year_waived: false, tax_included: null, waiver_condition: null };
}

export type Reward = { type: "points"; points: number; program: string } | { type: "certificate"; label: string } | { type: "statement-credit"; amount: { amount: number; currency: string } };

export function pointsReward(points: number): Reward {
  return { type: "points", points, program: "us/programs/test-points" };
}

export function offer(rewards: Reward[], spendCents: number, months: number, extra: State = {}): State {
  return { eligibility_text: null, tiers: [{ months, rewards, spend: { amount: spendCents, currency: "USD" } }], via: null, ...extra };
}

export function upTo(o: State): State {
  return { ...o, tiers: (o.tiers as State[]).map((t) => ({ ...t, up_to: true })) };
}

export function earnRate(category: string, points: number, label: string): State {
  return {
    auto_top_category: false, cap: null, cap_group: null, category, channel: "any", label, min_transaction: null,
    per: { amount: 100, currency: "USD" }, points, rotating: false, rounding: null,
  };
}

export function cardState(overrides: State = {}): State {
  return {
    annual_fee: fee(55000),
    benefits: null,
    business: "none",
    card_type: "credit",
    credits: null,
    earn: {
      dining: earnRate("dining", 3, "3X Points on dining at restaurants"),
      other: earnRate("other", 1, "1 point per dollar on all other purchases"),
    },
    family: "premier",
    fx_fee_bps: 0,
    issuer: "us/issuers/test-bank",
    links: { official: "https://example.com/premier", terms: null },
    name: { en: "Premier" },
    network: "visa",
    offers: { public: offer([pointsReward(50000)], 400000, 3) },
    predecessor: "none",
    program: "us/programs/test-points",
    requires_local_credit_history: null,
    segment: "personal",
    status: "active",
    ...overrides,
  };
}

export function baseEntities(): Entity[] {
  return [
    entity("us/issuers/test-bank", { links: { official: "https://example.com" }, name: { en: "Test Bank" }, parent: "none" }),
    entity("us/programs/test-points", { bookable: "none", links: { official: "https://example.com/points" }, name: { en: "Test Points" }, operator: "none", pooling: "household", type: "bank" }),
    entity("global/programs/test-air", { bookable: "none", links: { official: "https://example.com/air" }, name: { en: "Test Air" }, operator: "none", pooling: "none", type: "airline" }),
    entity("us/transfers/test-points/test-air", {
      annual_cap: null, block_bonus: null, fee: null, from: "us/programs/test-points", increment: null, minimum: 1000,
      ratio: { from: 1, to: 1 }, ratio_by_card: null, requires_any_card: null, status: "active", to: "global/programs/test-air",
      transfer_time: { max_hours: 48, min_hours: 0 },
    }),
  ];
}

export interface FixtureOptions {
  name?: string;
  offers?: null;
  withFreeNight?: boolean;
  ends?: string;
  status?: "active" | "closed-to-new" | "product-change-only" | "discontinued";
  pendingFee?: { not_before: string; not_after: string; cents: number };
  existingFee?: string;
  firstEffective?: DateSpec;
  latestOfferEffective?: DateSpec;
  latestUpTo?: boolean;
}

export function premierCard(opts: FixtureOptions = {}): Entity {
  const latestRewards: Reward[] = [pointsReward(125000)];
  if (opts.withFreeNight) latestRewards.push({ type: "certificate", label: "Free Night Reward" });
  const flat = offer(latestRewards, 600000, 3, opts.ends ? { ends: opts.ends } : {});
  const latest = opts.latestUpTo ? upTo(flat) : flat;
  const events: TimelineEvent[] = [
    event("2021-01-offers-public", "2021-01-01", [
      { op: "set", path: "/offers/public", from: offer([pointsReward(50000)], 400000, 3), to: offer([pointsReward(60000)], 400000, 3) },
    ]),
    event("2025-06-annual-fee", "2025-06-23", [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(79500) }]),
    event("2026-10-offers-public", opts.latestOfferEffective ?? "2026-10-01", [{ op: "set", path: "/offers/public", from: offer([pointsReward(60000)], 400000, 3), to: latest }]),
  ];
  if (opts.offers === null) {
    events.push(event("2026-11-offers", "2026-11-01", [{ op: "set", path: "/offers", from: { public: latest }, to: null }]));
  }
  if (opts.pendingFee) {
    const { not_before, not_after, cents } = opts.pendingFee;
    events.push(event("2026-12-annual-fee", { not_before, not_after }, [{ op: "set", path: "/annual_fee", from: fee(79500), to: fee(cents) }]));
  }
  if (opts.existingFee) {
    events.push(event("annual-fee-existing", opts.existingFee, [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(99900) }], { audience: "existing" }));
  }
  const initial = cardState({ name: { en: opts.name ?? "Premier" }, status: opts.status ?? "active" });
  return entity(PREMIER, initial, events, opts.firstEffective ?? "2019-01-01");
}

export function fixtureDataset(opts: FixtureOptions = {}): Dataset {
  return dataset([...baseEntities(), premierCard(opts)]);
}

export function withEvents(base: Entity, extra: TimelineEvent[]): Entity {
  const json = base.json as Timeline;
  return entity(base.id, json.initial.state, [...json.events, ...extra], json.initial.effective);
}

export const HOTEL = "us/cards/test-bank/hotel";
export const CLOSED = "us/cards/test-bank/closed";
export const BASIC = "us/cards/test-bank/basic";
export const ALLIANCE = "global/alliances/test-alliance";
export const TRANSFER = "us/transfers/test-points/test-air";

export function carrier(slug: string, name: string): Entity {
  return entity(`global/carriers/${slug}`, { iata: slug.toUpperCase(), name: { en: name }, program: "global/programs/test-air" });
}

export function boardDataset(): Dataset {
  const premier = withEvents(premierCard(), [
    event("2026-12-annual-fee", "2026-12-05", [{ op: "set", path: "/annual_fee", from: fee(79500), to: fee(89500) }]),
    event("2026-12-annual-fee-existing", "2026-12-03", [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(99900) }], { audience: "existing" }),
  ]);

  const hotelBefore = offer([pointsReward(100000)], 300000, 3);
  const hotelNow = offer([pointsReward(130000), { type: "certificate", label: "Free Night Reward" }], 300000, 6, { ends: "2027-01-13" });
  const hotel = entity(HOTEL, cardState({ name: { en: "Hotel" }, family: "hotel", offers: { public: hotelBefore } }), [
    event("2026-12-offers-public", "2026-12-02", [{ op: "set", path: "/offers/public", from: hotelBefore, to: hotelNow }]),
    event("2026-12-annual-fee", { not_before: "2026-12-01", not_after: "2026-12-31" }, [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(69500) }]),
  ], "2020-01-01");

  const closed = card(CLOSED, cardState({ name: { en: "Closed" }, family: "closed", offers: { public: offer([pointsReward(200000)], 1000000, 6) } }), [
    event("2024-03-status", "2024-03-01", [{ op: "set", path: "/status", from: "active", to: "closed-to-new" }]),
    event("annual-fee-wide", { not_before: "2024-05-01", not_after: "2026-12-07" }, [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(59500) }]),
    event("2027-02-annual-fee", "2027-02-01", [{ op: "set", path: "/annual_fee", from: fee(59500), to: fee(69500) }]),
  ]);

  const basic = card(BASIC, cardState({ name: { en: "Basic" }, family: "basic", offers: null }));

  const alliance = entity(ALLIANCE, { members: { ta: true }, members_complete: false, name: { en: "Test Alliance" } }, [
    event("2026-12-members", "2026-12-03", [
      { op: "set", path: "/members", from: { ta: true }, to: { ta: true, tb: true } },
      { op: "set", path: "/members_complete", from: false, to: true },
    ], { audience: "all" }),
    event("2026-12-tb-exit", "2026-12-16", [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { ta: true } }], { audience: "all" }),
  ]);

  const firstRatioByCard = event("2026-12-ratio-by-card", "2026-12-04", [{ op: "set", path: "/ratio_by_card", from: null, to: { [PREMIER]: { from: 1, to: 2 } } }], { audience: "all" });
  const base = baseEntities().map((e) => (e.id === TRANSFER ? withEvents(e, [firstRatioByCard]) : e));

  return dataset([...base, carrier("ta", "Test Airways A"), carrier("tb", "Test Airways B"), premier, hotel, closed, basic, alliance]);
}

export function knownCardView(...args: Parameters<typeof cardView>): CardView {
  const view = cardView(...args);
  if (!view) throw new Error(`${args[1]} has no record as of ${args[2]}`);
  return view;
}
