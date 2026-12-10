import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isValidFullDate } from "../../../src/dates.js";

function isDateMap(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((v) => typeof v === "string" && isValidFullDate(v));
}

export function readVerified(dir: string | undefined, warn: (message: string) => void = console.warn): Record<string, string> | null {
  if (!dir) return null;
  const file = join(dir, "last-verified.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    warn(`OP_STATUS_DIR is set but ${file} can't be read (${(e as Error).message}); freshness marks are left off.`);
    return null;
  }
  if (isDateMap(parsed)) return parsed;
  warn(`OP_STATUS_DIR is set but ${file} isn't an object of id to YYYY-MM-DD date; freshness marks are left off.`);
  return null;
}
