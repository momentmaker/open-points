import type { Dataset, Entity } from "../../../src/dataset.js";
import type { TimelineEvent } from "../../../src/replay.js";
import { ALLIANCE, BASIC, card, cardState, CLOSED, dataset, entity, event, PREMIER } from "./fixtures.js";

type State = Record<string, unknown>;

export const BANK = "us/programs/test-points";
export const AIR = "global/programs/test-air";
export const SILENT_AIR = "global/programs/silent-air";
export const SOLO_AIR = "global/programs/solo-air";
export const HOTEL_PROGRAM = "global/programs/test-hotel";
export const ENDED_TRANSFER = "us/transfers/test-points/solo-air";

export function program(id: string, overrides: State = {}, events: TimelineEvent[] = []): Entity {
  const name = id.split("/")[2].split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  return entity(id, { bookable: "none", links: { official: "https://example.com/program" }, name: { en: name }, operator: "none", pooling: null, type: "bank", ...overrides }, events);
}

export function airline(id: string, operator: string, include: Record<string, { note: string | null }> | null, extra: State = {}, events: TimelineEvent[] = []): Entity {
  return program(id, { type: "airline", operator, bookable: { default: "alliance", exclude: null, include }, ...extra }, events);
}

export function transfer(from: string, to: string, overrides: State = {}, events: TimelineEvent[] = [], effective = "2019-01-01"): Entity {
  const slug = (id: string) => id.split("/")[2];
  return entity(`us/transfers/${slug(from)}/${slug(to)}`, {
    annual_cap: null, block_bonus: null, fee: null, from, increment: null, minimum: 1000,
    ratio: { from: 1, to: 1 }, ratio_by_card: null, requires_any_card: null, status: "active", to,
    transfer_time: { max_hours: 48, min_hours: 0 }, ...overrides,
  }, events, effective);
}

export function carrier(slug: string, name: string, programId: string | null): Entity {
  return entity(`global/carriers/${slug}`, { iata: slug.toUpperCase(), name: { en: name }, program: programId });
}

export type CarrierSet = "own" | "partners" | "all" | { carriers: string[] };

export function chart(id: string, programId: string, pricing: "chart" | "dynamic" | "unknown", dynamicCarriers: string[] = [], tables: CarrierSet[] = []): Entity {
  return entity(id, { program: programId, pricing, dynamic_carriers: dynamicCarriers, tables: pricing === "chart" ? tables.map((carriers) => ({ carriers })) : null });
}

export function programEntities(): Entity[] {
  const ended = event("2026-06-ended", "2026-06-01", [{ op: "set", path: "/status", from: "active", to: "ended" }], { audience: "all" });
  return [
    entity("us/issuers/test-bank", { links: { official: "https://example.com" }, name: { en: "Test Bank" }, parent: "none" }),
    program(BANK, { pooling: "household" }),
    airline(AIR, "global/carriers/ta", { tc: { note: "Test Airways C is a partner, priced dynamically." } }),
    airline(SILENT_AIR, "global/carriers/tb", null),
    airline(SOLO_AIR, "global/carriers/td", {}),
    program(HOTEL_PROGRAM, { type: "hotel" }),
    carrier("ta", "Test Airways A", AIR),
    carrier("tb", "Test Airways B", SILENT_AIR),
    carrier("tc", "Test Airways C", AIR),
    carrier("td", "Test Airways D", SOLO_AIR),
    entity(ALLIANCE, { members: { ta: true, tb: true }, members_complete: true, name: { en: "Test Alliance" } }),
    card(PREMIER, cardState()),
    card(BASIC, cardState({ name: { en: "Basic" }, family: "basic", offers: null })),
    card(CLOSED, cardState({ name: { en: "Closed" }, family: "closed", status: "closed-to-new" })),
    transfer(BANK, AIR, { requires_any_card: [PREMIER] }),
    transfer(BANK, HOTEL_PROGRAM, { ratio_by_card: { [BASIC]: { from: 4, to: 3 } } }),
    transfer(BANK, SILENT_AIR, { ratio: null, transfer_time: null, minimum: null }),
    transfer(BANK, SOLO_AIR, {}, [ended]),
    transfer(HOTEL_PROGRAM, AIR, { ratio: { from: 3, to: 1 }, minimum: 3000, transfer_time: { max_hours: 504, min_hours: 336 } }),
    chart("global/award-charts/test-air", AIR, "chart"),
    chart("global/award-charts/silent-air", SILENT_AIR, "dynamic"),
    chart("global/hotel-charts/test-hotel", HOTEL_PROGRAM, "dynamic"),
  ];
}

export function programDataset(replace: Entity[] = []): Dataset {
  const swap = new Map(replace.map((e) => [e.id, e]));
  const base = programEntities();
  return dataset([...base.map((e) => swap.get(e.id) ?? e), ...replace.filter((e) => !base.some((b) => b.id === e.id))]);
}
