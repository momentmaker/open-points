import { test } from "node:test";
import assert from "node:assert/strict";
import { kindOfId } from "./kinds.js";
import { createSchemaValidator, SCHEMA_BASE } from "./schema.js";
import { airlineProgramState, airportsFile, awardChartState, hotelChartState, TEST_AIRPORTS, cardState, event, programState, ruleState, smallWorld, source, timeline, tl, transferState } from "./test-fixtures.js";

const validator = createSchemaValidator();
const CARD = "us/cards/test-bank/test-card";

function cardWith(overrides: Record<string, unknown>) {
  return timeline("card", CARD, cardState(overrides));
}

function assertRejected(kind: Parameters<typeof validator.validateFile>[0], json: unknown) {
  assert.notDeepEqual(validator.validateFile(kind, json), [], "expected at least one schema issue");
}

test("every smallWorld file passes its schema", () => {
  for (const [id, json] of Object.entries(smallWorld())) {
    const kind = kindOfId(id);
    assert.ok(kind, `no kind for ${id}`);
    assert.deepEqual(validator.validateFile(kind, json), [], id);
  }
});

test("a secondary source may not carry a quote", () => {
  const json = cardWith({});
  json.initial.sources = [source({ type: "secondary", kind: "blog", quote: "copied text" })];
  assertRejected("card", json);
});

test("a secondary source must be a blog, a forum or an official page", () => {
  const json = cardWith({});
  json.initial.sources = [source({ type: "secondary", kind: "press-release", quote: null })];
  assertRejected("card", json);
});

test("a secondary official page without a quote is accepted", () => {
  const json = cardWith({});
  json.initial.sources = [source({ type: "secondary", kind: "official-page", quote: null })];
  assert.deepEqual(validator.validateFile("card", json), []);
});

test("a secondary official page may not carry a quote", () => {
  const json = cardWith({});
  json.initial.sources = [source({ type: "secondary", kind: "official-page", quote: "Annual fee: $550" })];
  assertRejected("card", json);
});

test("a secondary blog source without a quote is accepted", () => {
  const json = cardWith({});
  json.initial.sources = [source({ type: "secondary", kind: "blog", quote: null })];
  assert.deepEqual(validator.validateFile("card", json), []);
});

test("a file must declare its own kind's schema", () => {
  const json = cardWith({});
  json.$schema = `${SCHEMA_BASE}program.schema.json`;
  assertRejected("card", json);
});

test("a personal card cannot have business terms", () => {
  assertRejected("card", cardWith({ business: { reports_to_personal_credit: false, personal_guarantee: true, sole_proprietor_ok: true } }));
});

test("a business card can have business terms", () => {
  const json = cardWith({
    segment: "business",
    business: { reports_to_personal_credit: false, personal_guarantee: true, sole_proprietor_ok: true },
  });
  assert.deepEqual(validator.validateFile("card", json), []);
});

test("an every-n-years credit needs every_years", () => {
  const credit = {
    label: "Global Entry",
    amount: { amount: 12000, currency: "USD" },
    frequency: "every-n-years",
    every_years: null,
    reset: "cardmember",
    enrollment_required: false,
    merchants: null,
  };
  assertRejected("card", cardWith({ credits: { "global-entry": credit } }));
  assert.deepEqual(validator.validateFile("card", cardWith({ credits: { "global-entry": { ...credit, every_years: 4 } } })), []);
});

test("a bank program cannot list bookable partners", () => {
  const json = timeline("program", "us/programs/test-points", programState({ bookable: { default: "alliance", exclude: null, include: null } }));
  assertRejected("program", json);
});

test("an airline program must describe what it can book", () => {
  const json = timeline("program", "global/programs/xa-miles", airlineProgramState("global/carriers/xa", { bookable: "none" }));
  assertRejected("program", json);
});

test("a set change must include from", () => {
  const json = cardWith({});
  json.events = [event("fee-up", "2021-01-01", [{ op: "set", path: "/fx_fee_bps", to: 300 }])];
  assertRejected("card", json);
});

test("a fee priced per block of points is accepted", () => {
  const state = transferState("us/programs/test-points", "global/programs/xa-miles", {
    fee: { per_points: 1000, amount: { amount: 60, currency: "USD" }, cap: { amount: 9900, currency: "USD" } },
  });
  assert.deepEqual(validator.validateState("transfer", state), []);
});

test("a negative annual fee is rejected", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.annual_fee.amount = -1;
  assertRejected("card", world[CARD]);
});

test("an earn cap is a limit, \"none\" or null, and nothing else", () => {
  const withCap = (cap: unknown) => {
    const state = cardState();
    state.earn.dining.cap = cap as never;
    return timeline("card", CARD, state);
  };
  assert.deepEqual(validator.validateFile("card", withCap("none")), []);
  assert.deepEqual(validator.validateFile("card", withCap(null)), []);
  assertRejected("card", withCap("unknown"));
});

test("record kinds have no state schema", () => {
  assert.throws(() => validator.validateState("transfer-bonus", {}), /records, not timelines/);
});

test("an unknown transfer ratio is null", () => {
  const state = transferState("us/programs/test-points", "global/programs/xa-miles", { ratio: null });
  assert.deepEqual(validator.validateState("transfer", state), []);
});

test("a transfer must say whether it has card-specific ratios", () => {
  const state: Record<string, unknown> = transferState("us/programs/test-points", "global/programs/xa-miles");
  delete state.ratio_by_card;
  assert.notDeepEqual(validator.validateState("transfer", state), []);
});

test("a card-specific ratio is keyed by card id", () => {
  const withCards = (ratioByCard: unknown) => transferState("us/programs/test-points", "global/programs/xa-miles", { ratio_by_card: ratioByCard });
  assert.deepEqual(validator.validateState("transfer", withCards(null)), []);
  assert.deepEqual(validator.validateState("transfer", withCards({ "us/cards/test-bank/test-card": { from: 1, to: 1 } })), []);
  assert.notDeepEqual(validator.validateState("transfer", withCards({ "Test Card": { from: 1, to: 1 } })), []);
  assert.notDeepEqual(validator.validateState("transfer", withCards({ "us/cards/test-bank/test-card": { from: 0, to: 1 } })), []);
  assert.notDeepEqual(validator.validateState("transfer", withCards({ "us/cards/test-bank/test-card": null })), []);
});

test("card-specific ratios list at least one card; none recorded is null", () => {
  const state = transferState("us/programs/test-points", "global/programs/xa-miles", { ratio_by_card: {} });
  assert.notDeepEqual(validator.validateState("transfer", state), []);
});

test("an alliance must say whether its member list is complete", () => {
  const world = smallWorld();
  delete tl(world, "global/alliances/test-alliance").initial.state.members_complete;
  assertRejected("alliance", world["global/alliances/test-alliance"]);
});

function cardWithEarn(patch: (rate: Record<string, unknown>) => void) {
  const state = cardState();
  patch(state.earn.dining as unknown as Record<string, unknown>);
  return timeline("card", CARD, state);
}

test("an earn rate without min_transaction is rejected", () => {
  assertRejected("card", cardWithEarn((rate) => delete rate.min_transaction));
});

test("an earn rate without cap_group is rejected", () => {
  assertRejected("card", cardWithEarn((rate) => delete rate.cap_group));
});

test("an earn rate with min_transaction and cap_group validates", () => {
  const json = cardWithEarn((rate) => {
    rate.min_transaction = { amount: 500000, currency: "USD" };
    rate.cap_group = "bonus-2x";
  });
  assert.deepEqual(validator.validateFile("card", json), []);
});

test("\"none\" and null are accepted for min_transaction and cap_group", () => {
  for (const unrecorded of ["none", null]) {
    const json = cardWithEarn((rate) => {
      rate.min_transaction = unrecorded;
      rate.cap_group = unrecorded;
    });
    assert.deepEqual(validator.validateFile("card", json), []);
  }
});

test("a cap_group must be a slug", () => {
  assertRejected("card", cardWithEarn((rate) => { rate.min_transaction = null; rate.cap_group = "Bonus 2X"; }));
});

test("a card state needs card_type, which is credit, charge or null", () => {
  const schemas = createSchemaValidator();
  const { card_type: _omit, ...withoutType } = cardState();
  assert.notDeepEqual(schemas.validateState("card", withoutType), []);
  for (const value of ["credit", "charge", null]) assert.deepEqual(schemas.validateState("card", { ...cardState(), card_type: value }), []);
  assert.notDeepEqual(schemas.validateState("card", { ...cardState(), card_type: "debit" }), []);
});

test("each rule type validates with its own parameters", () => {
  const schemas = createSchemaValidator();
  const cases = [
    ruleState(),
    ruleState({ type: "holding-limit", params: { max_existing: 1, counts: { segments: ["personal"], card_types: null } } }),
    ruleState({ effect: "no-bonus", type: "bonus-lookback", params: { lookback: "lifetime", trigger: "held", on: "this-card" } }),
    ruleState({ effect: "no-bonus", type: "bonus-lookback", params: { lookback: { months: 48 }, trigger: "bonus-received", on: { family: "sapphire" } } }),
    ruleState({ type: "exclusive-holding", params: { while_holding: { cards: ["us/cards/test-bank/test-card"] } } }),
    ruleState({ type: "discretionary", params: {} }),
    ruleState({ applies_to: { family: "sapphire" } }),
    ruleState({ applies_to: { cards: ["us/cards/test-bank/test-card"] } }),
  ];
  for (const state of cases) assert.deepEqual(schemas.validateState("rule", state), [], JSON.stringify(state));
});

test("a new-account limit must say which card types it counts", () => {
  const schemas = createSchemaValidator();
  const { card_types: _omit, ...counts } = ruleState().params.counts as Record<string, unknown>;
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ params: { ...ruleState().params, counts } })), []);
  for (const card_types of [["credit"], ["credit", "charge"], null]) {
    assert.deepEqual(schemas.validateState("rule", ruleState({ params: { ...ruleState().params, counts: { ...counts, card_types } } })), [], JSON.stringify(card_types));
  }
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ params: { ...ruleState().params, counts: { ...counts, card_types: ["debit"] } } })), []);
});

test("exclusive holding accepts this-card", () => {
  const schemas = createSchemaValidator();
  assert.deepEqual(schemas.validateState("rule", ruleState({ type: "exclusive-holding", params: { while_holding: "this-card" } })), []);
});

test("a rule's parameters must match its type", () => {
  const schemas = createSchemaValidator();
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ type: "holding-limit" })), []);
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ type: "bonus-lookback", params: { lookback: "forever", trigger: "held", on: "this-card" } })), []);
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ effect: "maybe" })), []);
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ params: { ...ruleState().params, max_existing: -1 } })), []);
  assert.notDeepEqual(schemas.validateState("rule", ruleState({ type: "discretionary", params: { max_existing: 1 } })), []);
});

test("the airports table validates, and a malformed airport does not", () => {
  const schemas = createSchemaValidator();
  assert.deepEqual(schemas.validateFile("airports", airportsFile()), []);
  assert.notDeepEqual(schemas.validateFile("airports", airportsFile([{ ...TEST_AIRPORTS[0], country: "jpn" }])), []);
  assert.notDeepEqual(schemas.validateFile("airports", airportsFile([{ ...TEST_AIRPORTS[0], lat: 91 }])), []);
  assert.notDeepEqual(schemas.validateFile("airports", airportsFile([{ ...TEST_AIRPORTS[0], iata: "hnd" }])), []);
});

const NO_TABLES = { zones: null, tables: null, seasons: null, distance_basis: null };

test("award charts validate in each pricing mode", () => {
  const schemas = createSchemaValidator();
  const cases = [
    awardChartState(),
    awardChartState({ ...NO_TABLES, pricing: "dynamic", dynamic: { floor: { economy: 5000, premium: null, business: 20000, first: null }, cap: null } }),
    awardChartState({ ...NO_TABLES, pricing: "unknown", one_way: null }),
    awardChartState({ dynamic_carriers: ["global/carriers/xb", "global/carriers/xa"] }),
    awardChartState({ ...NO_TABLES, pricing: "dynamic", dynamic: { floor: null, cap: null }, dynamic_carriers: [] }),
    awardChartState({ seasons: { peak: [{ start: "2027-03-14", end: "2027-04-06" }] } }),
    awardChartState({ zones: null, tables: [{ carriers: { carriers: ["global/carriers/xb"] }, trip: "round-trip", season: null, rows: [{ from: null, to: null, symmetric: true, distance: { min: 0, max: 650 }, prices: { economy: 7500, premium: null, business: 15000, first: null } }] }], distance_basis: "segment" }),
  ];
  for (const state of cases) assert.deepEqual(schemas.validateState("award-chart", state), [], JSON.stringify(state));
});

test("award charts accept the three price units and reject a malformed one", () => {
  const schemas = createSchemaValidator();
  for (const unit of [{ kind: "points" }, { kind: "currency", currency: "NZD" }, { kind: "named", name: "Airpoints Dollars" }]) {
    assert.deepEqual(schemas.validateState("award-chart", awardChartState({ unit })), [], JSON.stringify(unit));
  }
  const missing: Record<string, unknown> = awardChartState();
  delete missing.unit;
  for (const unit of [undefined, { kind: "currency", currency: "nzd" }, { kind: "currency" }, { kind: "named", name: "" }, { kind: "named" }, { kind: "points", currency: "NZD" }, { kind: "dollars" }]) {
    const state = unit === undefined ? missing : awardChartState({ unit });
    assert.notDeepEqual(schemas.validateState("award-chart", state), [], JSON.stringify(unit));
  }
});

test("a table may carry its own distance basis, trip or segment, and nothing else", () => {
  const schemas = createSchemaValidator();
  for (const basis of ["trip", "segment"]) {
    const state = awardChartState();
    (state.tables as any)[0].distance_basis = basis;
    assert.deepEqual(schemas.validateState("award-chart", state), [], basis);
  }
  for (const basis of [null, "route", ""]) {
    const state = awardChartState();
    (state.tables as any)[0].distance_basis = basis;
    assert.notDeepEqual(schemas.validateState("award-chart", state), [], String(basis));
  }
});

test("a table may carry its own zones, shaped like the chart's", () => {
  const schemas = createSchemaValidator();
  const europe = { countries: ["GB"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] };
  const valid = awardChartState();
  (valid.tables as any)[0].zones = { europe, home: { ...europe, countries: ["US"] } };
  assert.deepEqual(schemas.validateState("award-chart", valid), []);
  for (const zones of [null, {}, { Europe: europe }, { europe: { countries: ["GB"] } }, { europe: { ...europe, airports_include: ["lhr"] } }]) {
    const state = awardChartState();
    (state.tables as any)[0].zones = zones;
    assert.notDeepEqual(schemas.validateState("award-chart", state), [], JSON.stringify(zones));
  }
});

test("a table may carry a price tier with a name and a rank of 1 or more", () => {
  const schemas = createSchemaValidator();
  const withTier = (tier: unknown) => {
    const state = awardChartState();
    (state.tables as any)[0].tier = tier;
    return schemas.validateState("award-chart", state);
  };
  assert.deepEqual(withTier({ name: "Promotion Award Ticket", rank: 1 }), []);
  assert.deepEqual(withTier({ name: "Reward+", rank: 2 }), []);
  for (const tier of [null, { name: "Saver", rank: 0 }, { name: "Saver", rank: 1.5 }, { name: "", rank: 1 }, { name: "Saver" }, { rank: 1 }, { name: "Saver", rank: 1, cheapest: true }]) {
    assert.notDeepEqual(withTier(tier), [], JSON.stringify(tier));
  }
});

test("a table may say connections change its price, only as true", () => {
  const schemas = createSchemaValidator();
  const flagged = (value: unknown) => {
    const state = awardChartState();
    (state.tables as any)[0].connections_change_price = value;
    return schemas.validateState("award-chart", state);
  };
  assert.deepEqual(flagged(true), []);
  for (const value of [false, null, "true"]) assert.notDeepEqual(flagged(value), [], JSON.stringify(value));
});

test("a zone may be a catch-all with an except list of countries and no members", () => {
  const schemas = createSchemaValidator();
  const withRest = (zone: unknown) => schemas.validateState("award-chart", awardChartState({ zones: { ...awardChartState().zones, elsewhere: zone } }));
  assert.deepEqual(withRest({ rest: true, except: [] }), []);
  assert.deepEqual(withRest({ rest: true, except: ["CU", "KP"] }), []);
  for (const zone of [{ rest: false, except: [] }, { rest: true }, { rest: true, except: ["cu"] }, { rest: true, except: [], countries: ["GB"] }, { rest: true, except: [], countries: [], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] }]) {
    assert.notDeepEqual(withRest(zone), [], JSON.stringify(zone));
  }
});

test("award charts reject tables outside chart pricing, bad prices and bad codes", () => {
  const schemas = createSchemaValidator();
  const invalid = (state: unknown) => assert.notDeepEqual(schemas.validateState("award-chart", state), [], JSON.stringify(state));
  invalid(awardChartState({ pricing: "dynamic" }));
  invalid(awardChartState({ ...NO_TABLES, pricing: "unknown", dynamic: { floor: null, cap: null } }));
  invalid(awardChartState({ distance_basis: null }));
  invalid(awardChartState({ dynamic_carriers: ["UA"] }));
  invalid(awardChartState({ dynamic_carriers: ["global/carriers/xb", "global/carriers/xb"] }));
  const missing: Record<string, unknown> = awardChartState();
  delete missing.dynamic_carriers;
  invalid(missing);
  const negative = awardChartState();
  (negative.tables as any)[0].rows[0].prices.business = -5;
  invalid(negative);
  invalid(awardChartState({ zones: { home: { countries: ["usa"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] } } }));
  invalid(awardChartState({ surcharges: { default: "medium", by_carrier: {} } }));
});

test("hotel charts validate, with categories only when priced by chart", () => {
  const schemas = createSchemaValidator();
  assert.deepEqual(schemas.validateState("hotel-chart", hotelChartState()), []);
  assert.deepEqual(schemas.validateState("hotel-chart", hotelChartState({ pricing: "dynamic", categories: null, dynamic: { floor: 5000, cap: 120000 } })), []);
  assert.notDeepEqual(schemas.validateState("hotel-chart", hotelChartState({ pricing: "dynamic" })), []);
  assert.notDeepEqual(schemas.validateState("hotel-chart", hotelChartState({ categories: { "1": { standard: 0 } } })), []);
});

test("a table may be limited to a zone slug or to lists of countries, regions and airports", () => {
  const schemas = createSchemaValidator();
  const withWithin = (within: unknown) => {
    const state = awardChartState();
    (state.tables as any)[0].within = within;
    return schemas.validateState("award-chart", state);
  };
  assert.deepEqual(withWithin("home"), []);
  assert.deepEqual(withWithin("same-country"), []);
  assert.deepEqual(withWithin({ countries: ["US", "CA"], regions: [], airports: [] }), []);
  assert.deepEqual(withWithin({ countries: [], regions: ["US-HI"], airports: ["BKK"] }), []);
  for (const within of [null, "", "Home", { countries: [], regions: [], airports: [] }, { countries: ["US"] }, { countries: ["usa"], regions: [], airports: [] }, { countries: ["US"], regions: [], airports: [], zones: [] }]) {
    assert.notDeepEqual(withWithin(within), [], JSON.stringify(within));
  }
});

function cardWithTier(extra: Record<string, unknown>) {
  const tier = { spend: { amount: 600000, currency: "USD" }, months: 6, rewards: [{ type: "points", points: 85000, program: "us/programs/amex-mr" }], ...extra };
  return validator.validateState("card", cardState({ offers: { public: { tiers: [tier], eligibility_text: null, via: null } } }));
}

test("an offer tier may say its bonus is a ceiling", () => {
  assert.deepEqual(cardWithTier({ up_to: true }), []);
  assert.deepEqual(cardWithTier({ up_to: false }), []);
});

test("an offer tier without up_to is still valid", () => {
  assert.deepEqual(cardWithTier({}), []);
});

test("an offer tier's up_to must be a boolean", () => {
  assert.notDeepEqual(cardWithTier({ up_to: "yes" }), []);
});

function cardWithOfferEnds(ends: unknown) {
  const tier = { spend: { amount: 400000, currency: "USD" }, months: 3, rewards: [{ type: "points", points: 60000, program: "us/programs/chase-ur" }] };
  return validator.validateState("card", cardState({ offers: { public: { tiers: [tier], eligibility_text: null, via: null, ends } } }));
}

test("an offer may carry an end date", () => {
  assert.deepEqual(cardWithOfferEnds("2027-01-13"), []);
});

test("an offer end date must be a full date", () => {
  assert.notDeepEqual(cardWithOfferEnds("2027-01"), []);
});
