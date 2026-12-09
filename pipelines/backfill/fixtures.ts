import type { Snapshot } from "../wayback/wayback.js";
import type { Observation } from "./observe.js";

export function snap(timestamp: string, original = "https://card.test/page"): Snapshot {
  return { timestamp, original, digest: `d${timestamp}` };
}

export function obs(
  timestamp: string,
  values: Record<string, unknown>,
  earnKnown = Object.keys(values).some((path) => path.startsWith("/earn/")),
  unknown: string[] = [],
): Observation {
  return {
    snapshot: snap(timestamp),
    date: `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}`,
    dataFrom: `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}`,
    dataUntil: `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}`,
    values: new Map(Object.entries(values)),
    earnKnown,
    unknown: new Set(unknown),
    quotes: new Map(Object.keys(values).map((path) => [path, `quote for ${path}`])),
  };
}

export function fee(amount: number) {
  return { amount, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null };
}

export function rate(category: string, points: number) {
  return {
    label: `${points}X on ${category}`,
    category,
    points,
    per: { amount: 100, currency: "USD" },
    rounding: null,
    cap: null,
    min_transaction: null,
    cap_group: null,
    channel: "any",
    rotating: false,
    auto_top_category: false,
  };
}
