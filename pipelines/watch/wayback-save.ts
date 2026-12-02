import { USER_AGENT } from "../fetch/http.js";

export type SaveFetch = (
  url: string,
  init: { redirect: "manual"; headers: Record<string, string>; signal?: AbortSignal },
) => Promise<{ status: number; headers: { get(name: string): string | null } }>;

const ARCHIVED = /\/web\/\d{14}\/.+/;

export async function savePage(url: string, fetchFn: SaveFetch = (u, init) => fetch(u, init)): Promise<string | null> {
  try {
    const response = await fetchFn(`https://web.archive.org/save/${url}`, { redirect: "manual", headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(60_000) });
    if (response.status >= 400) return null;
    const where = response.headers.get("location") ?? response.headers.get("content-location");
    const match = where ? ARCHIVED.exec(where) : null;
    return match ? `https://web.archive.org${match[0]}` : null;
  } catch {
    return null;
  }
}
