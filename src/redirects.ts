import { readFileSync } from "node:fs";
import { join } from "node:path";
import { kindOfId } from "./kinds.js";

export type Redirects = Readonly<Record<string, string>>;

const FILE = "redirects.json";

export function loadRedirects(root: string): Redirects {
  let text: string;
  try {
    text = readFileSync(join(root, FILE), "utf-8");
  } catch (e) {
    throw new Error(`${FILE}: ${(e as Error).message}`);
  }
  return parseRedirects(text);
}

export function parseRedirects(text: string): Redirects {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(`${FILE}: ${(e as Error).message}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${FILE}: must be an object of old id to new id`);
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "string") throw new Error(`${FILE}: "${key}" must map to a string`);
  }
  return parsed as Redirects;
}

export function redirectIssues(redirects: Redirects, ids: ReadonlySet<string>): string[] {
  const issues: string[] = [];
  const keys = Object.keys(redirects);
  for (const key of keys) {
    const target = redirects[key];
    if (kindOfId(key) === null) issues.push(`"${key}" is not an entity id`);
    if (kindOfId(target) === null) issues.push(`"${key}": target "${target}" is not an entity id`);
    else if (!ids.has(target)) issues.push(`"${key}": target "${target}" is not an existing entity id`);
    if (ids.has(key)) issues.push(`"${key}" still exists as an entity; remove the redirect or the id's move`);
    if (Object.hasOwn(redirects, target)) issues.push(`"${key}": target "${target}" is itself redirected (chain or loop)`);
  }
  if (keys.some((key, i) => i > 0 && keys[i - 1] > key)) issues.push("keys are not sorted");
  return issues;
}

export function resolveId(redirects: Redirects, id: string): string {
  return Object.hasOwn(redirects, id) ? redirects[id] : id;
}
