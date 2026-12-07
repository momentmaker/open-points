import type { Fetcher } from "../fetch/http.js";

export interface Snapshot {
  timestamp: string;
  original: string;
  digest: string;
}

export interface CapturedUrl {
  original: string;
  firstTimestamp: string;
}

type Located = Pick<Snapshot, "timestamp" | "original">;

const CDX_ENDPOINT = "https://web.archive.org/cdx/search/cdx";
const ASSET = /\.(js|css|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|json|xml|pdf)(\?|$)/i;

const ANY_QUERY = "?*";

const pageOf = (url: string): string => url.split("?")[0].replace(/\/+$/, "").toLowerCase();

export function cdxUrl(pageUrl: string, to?: string): string {
  const anyQuery = pageUrl.endsWith(ANY_QUERY);
  const params = new URLSearchParams({
    url: anyQuery ? pageUrl.slice(0, -ANY_QUERY.length).replace(/\/+$/, "") : pageUrl,
    output: "json",
    fl: "timestamp,original,statuscode,digest",
    filter: "statuscode:200",
    collapse: "digest",
  });
  if (anyQuery) params.set("matchType", "prefix");
  if (to) params.set("to", to);
  return `${CDX_ENDPOINT}?${params}`;
}

export function prefixCdxUrl(prefix: string): string {
  const params = new URLSearchParams({
    url: prefix,
    matchType: "prefix",
    output: "json",
    fl: "original,timestamp",
    filter: "statuscode:200",
    collapse: "urlkey",
  });
  return `${CDX_ENDPOINT}?${params}`;
}

function parseRows(body: string): { header: string[]; data: string[][] } {
  if (body.trim() === "") return { header: [], data: [] };
  let rows: string[][];
  try {
    rows = JSON.parse(body) as string[][];
  } catch {
    throw new Error(`CDX response is not JSON: ${body.slice(0, 80)}`);
  }
  const [header = [], ...data] = rows;
  return { header, data };
}

function column(header: string[], name: string): number {
  const index = header.indexOf(name);
  if (index === -1) throw new Error(`CDX response has no "${name}" column`);
  return index;
}

export function parseCdx(body: string): Snapshot[] {
  const { header, data } = parseRows(body);
  if (data.length === 0) return [];
  const t = column(header, "timestamp");
  const o = column(header, "original");
  const d = column(header, "digest");
  return data
    .map((row) => ({ timestamp: row[t], original: row[o], digest: row[d] }))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export function parseUrlList(body: string): CapturedUrl[] {
  const { header, data } = parseRows(body);
  if (data.length === 0) return [];
  const o = column(header, "original");
  const t = column(header, "timestamp");
  return data
    .map((row) => ({ original: row[o], firstTimestamp: row[t] }))
    .filter((u) => !ASSET.test(u.original))
    .sort((a, b) => a.original.localeCompare(b.original));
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
  const snapshots = parseCdx(response.body);
  if (!pageUrl.endsWith(ANY_QUERY)) return snapshots;
  const page = pageOf(pageUrl);
  return snapshots.filter((s) => pageOf(s.original) === page);
}

export async function listSnapshotsForUrls(fetcher: Fetcher, urls: string[], to?: string): Promise<Snapshot[]> {
  const all: Snapshot[] = [];
  for (const url of urls) all.push(...(await listSnapshots(fetcher, url, to)));
  return all.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export async function listUrls(fetcher: Fetcher, prefix: string): Promise<CapturedUrl[]> {
  const response = await fetcher.get(prefixCdxUrl(prefix));
  if (response.status !== 200) throw new Error(`CDX prefix query failed (${response.status}) for ${prefix}`);
  return parseUrlList(response.body);
}
