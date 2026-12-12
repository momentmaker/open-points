import { REPO_URL, SITE_URL } from "../model/paths.js";

export type ChannelId = "repo" | "data" | "schema" | "llms" | "llms-full" | "releases" | "npm" | "cdn";

export interface Channel {
  id: ChannelId;
  name: string;
  url: string | null;
  description: string;
  live: boolean;
  download?: { encodingFormat: string; contentUrl: string };
}

export interface Release {
  tag: string;
  version: string;
}

const RELEASE_TAG = /^v(\d+\.\d+\.\d+)$/;

export function parseRelease(tag: string | undefined): Release | null {
  if (tag === undefined || tag === "") return null;
  const match = RELEASE_TAG.exec(tag);
  if (!match) throw new Error(`OP_RELEASE must look like v1.2.3, got "${tag}"`);
  return { tag, version: match[1]! };
}

export function floatingMajor(release: Release): string {
  return `v${release.version.split(".")[0]}`;
}

export function cdnUrl(ref: string): string {
  return `https://cdn.jsdelivr.net/gh/momentmaker/open-points@${ref}/build/index.json`;
}

export function sqliteDownloadUrl(release: Release): string {
  return `${REPO_URL}/releases/download/${release.tag}/open-points.sqlite`;
}

export function releaseUrl(release: Release): string {
  return `${REPO_URL}/releases/tag/${release.tag}`;
}

const BASE_CHANNELS: readonly Channel[] = [
  {
    id: "repo",
    name: "GitHub repository",
    url: REPO_URL,
    description: "The dataset, its schemas, the code and the full history, with a zip of the current files.",
    live: true,
    download: { encodingFormat: "application/zip", contentUrl: `${REPO_URL}/archive/refs/heads/main.zip` },
  },
  {
    id: "data",
    name: "Data files",
    url: `${REPO_URL}/tree/main/data`,
    description: "One JSON file per entity: each holds its first record and every dated change since.",
    live: true,
  },
  {
    id: "schema",
    name: "Schema files",
    url: `${REPO_URL}/tree/main/schema/v0`,
    description: "The JSON Schema files every data file must match.",
    live: true,
  },
  {
    id: "llms",
    name: "llms.txt",
    url: `${SITE_URL}/llms.txt`,
    description: "An index of this site for language models, as plain text.",
    live: true,
  },
  {
    id: "llms-full",
    name: "llms-full.txt",
    url: `${SITE_URL}/llms-full.txt`,
    description: "The current summary of every card, program, airline, alliance, issuer and chart page, as plain text.",
    live: true,
    download: { encodingFormat: "text/plain", contentUrl: `${SITE_URL}/llms-full.txt` },
  },
  {
    id: "releases",
    name: "Releases",
    url: null,
    description: "Tagged snapshots of the dataset.",
    live: false,
  },
  {
    id: "npm",
    name: "npm package",
    url: "https://www.npmjs.com/package/open-points",
    description: "The dataset, its schemas and types, a library and a command-line tool, installed with npm i open-points.",
    live: true,
  },
  {
    id: "cdn",
    name: "CDN",
    url: null,
    description: "The data and schema files over a CDN.",
    live: false,
  },
];

export function channels(release: Release | null): readonly Channel[] {
  return BASE_CHANNELS.map((channel) => {
    if (!release) return channel;
    if (channel.id === "releases") return { ...channel, url: releaseUrl(release), live: true };
    if (channel.id === "cdn") return { ...channel, url: cdnUrl(release.tag), live: true };
    return channel;
  });
}

export function liveChannels(channels_: readonly Channel[] = BASE_CHANNELS): Channel[] {
  return channels_.filter((channel) => channel.live);
}

export function distributionJsonLd(channels_: readonly Channel[] = BASE_CHANNELS): object[] {
  return liveChannels(channels_).flatMap((channel) =>
    channel.download
      ? [{ "@type": "DataDownload", name: channel.id === "repo" ? "open-points repository" : channel.name, url: channel.url, encodingFormat: channel.download.encodingFormat, contentUrl: channel.download.contentUrl }]
      : [],
  );
}
