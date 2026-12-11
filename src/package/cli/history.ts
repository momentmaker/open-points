import { isValidFullDate } from "../../dates.js";
import type { HistoryEntry } from "../../rules.js";

const SEGMENTS = ["personal", "business", "corporate"];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isDate = (value: unknown): value is string => typeof value === "string" && isValidFullDate(value);

function cardProblem(card: unknown): string | null {
  if (typeof card === "string" && card !== "") return null;
  if (isObject(card) && typeof card.issuer === "string" && SEGMENTS.includes(card.segment as string)) {
    const reports = card.reports_to_personal_credit;
    if (reports === null || typeof reports === "boolean") return null;
  }
  return `"card" must be a card id or { issuer, segment, reports_to_personal_credit }`;
}

function entryProblem(raw: unknown): string | null {
  if (!isObject(raw)) return "must be an object";
  const card = cardProblem(raw.card);
  if (card) return card;
  if (!isDate(raw.opened)) return `"opened" must be a real YYYY-MM-DD date`;
  if (raw.closed !== null && !isDate(raw.closed)) return `"closed" must be a real YYYY-MM-DD date or null`;
  if (raw.bonus_received !== null && raw.bonus_received !== "none" && !isDate(raw.bonus_received)) {
    return `"bonus_received" must be a real YYYY-MM-DD date, "none" or null`;
  }
  if (typeof raw.authorized_user !== "boolean") return `"authorized_user" must be true or false`;
  return null;
}

export function parseHistory(text: string): { entries: HistoryEntry[] } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { error: `The history file is not valid JSON: ${(error as Error).message}` };
  }
  if (!Array.isArray(parsed)) return { error: "The history file must be a JSON array of entries." };
  for (const [index, raw] of parsed.entries()) {
    const problem = entryProblem(raw);
    if (problem) return { error: `History entry ${index + 1}: ${problem}.` };
  }
  return { entries: parsed as HistoryEntry[] };
}
