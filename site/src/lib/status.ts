import { readFileSync } from "node:fs";
import { join } from "node:path";

const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isDateMap(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((v) => typeof v === "string" && FULL_DATE.test(v));
}

export function readVerified(dir: string | undefined): Record<string, string> | null {
  if (!dir) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, "last-verified.json"), "utf8"));
    return isDateMap(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
