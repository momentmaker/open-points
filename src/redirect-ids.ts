export type Redirects = Readonly<Record<string, string>>;

export const REDIRECTS_FILE = "redirects.json";

export function parseRedirects(text: string): Redirects {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(`${REDIRECTS_FILE}: ${(e as Error).message}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${REDIRECTS_FILE}: must be an object of old id to new id`);
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "string") throw new Error(`${REDIRECTS_FILE}: "${key}" must map to a string`);
  }
  return parsed as Redirects;
}

export function resolveId(redirects: Redirects, id: string): string {
  return Object.hasOwn(redirects, id) ? redirects[id] : id;
}
