import type { Fetcher } from "../fetch/http.js";

export interface Snapshot {
  timestamp: string;
  original: string;
  digest: string;
}

type Located = Pick<Snapshot, "timestamp" | "original">;

export function cdxUrl(pageUrl: string, to?: string): string {
  const params = new URLSearchParams({
    url: pageUrl,
    output: "json",
    fl: "timestamp,original,statuscode,digest",
    filter: "statuscode:200",
    collapse: "digest",
  });
  if (to) params.set("to", to);
  return `https://web.archive.org/cdx/search/cdx?${params}`;
}

export function parseCdx(body: string): Snapshot[] {
  if (body.trim() === "") return [];
  let rows: string[][];
  try {
    rows = JSON.parse(body) as string[][];
  } catch {
    throw new Error(`CDX response is not JSON: ${body.slice(0, 80)}`);
  }
  if (rows.length === 0) return [];
  const [header, ...data] = rows;
  const column = (name: string): number => {
    const index = header.indexOf(name);
    if (index === -1) throw new Error(`CDX response has no "${name}" column`);
    return index;
  };
  const t = column("timestamp");
  const o = column("original");
  const d = column("digest");
  return data
    .map((row) => ({ timestamp: row[t], original: row[o], digest: row[d] }))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export function quarterlySample(snapshots: Snapshot[]): Snapshot[] {
  const seen = new Set<string>();
  const sample: Snapshot[] = [];
  for (const snapshot of [...snapshots].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
    const quarter = Math.floor((Number(snapshot.timestamp.slice(4, 6)) - 1) / 3) + 1;
    const key = `${snapshot.timestamp.slice(0, 4)}-Q${quarter}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sample.push(snapshot);
  }
  return sample;
}

export function snapshotUrl(s: Located): string {
  return `https://web.archive.org/web/${s.timestamp}id_/${s.original}`;
}

export function archiveUrl(s: Located): string {
  return `https://web.archive.org/web/${s.timestamp}/${s.original}`;
}

export function snapshotDate(s: Pick<Snapshot, "timestamp">): string {
  return `${s.timestamp.slice(0, 4)}-${s.timestamp.slice(4, 6)}-${s.timestamp.slice(6, 8)}`;
}

export async function listSnapshots(fetcher: Fetcher, pageUrl: string, to?: string): Promise<Snapshot[]> {
  const response = await fetcher.get(cdxUrl(pageUrl, to));
  if (response.status !== 200) throw new Error(`CDX query failed (${response.status}) for ${pageUrl}`);
  return parseCdx(response.body);
}
