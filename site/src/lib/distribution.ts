import { REPO_URL, SITE_URL } from "../model/paths.js";

export type ChannelId = "repo" | "data" | "schema" | "llms" | "llms-full" | "releases" | "npm" | "cdn";

export interface Channel {
  id: ChannelId;
  name: string;
  url: string;
  description: string;
  live: boolean;
  download?: { encodingFormat: string; contentUrl: string };
}

export const CHANNELS: readonly Channel[] = [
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
    url: `${REPO_URL}/releases`,
    description: "Tagged snapshots of the dataset.",
    live: false,
  },
  {
    id: "npm",
    name: "npm package",
    url: "https://www.npmjs.com/package/open-points",
    description: "The dataset and its schemas as a package.",
    live: false,
  },
  {
    id: "cdn",
    name: "CDN",
    url: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/",
    description: "The data and schema files over a CDN.",
    live: false,
  },
];

export function liveChannels(channels: readonly Channel[] = CHANNELS): Channel[] {
  return channels.filter((channel) => channel.live);
}

export function distributionJsonLd(channels: readonly Channel[] = CHANNELS): object[] {
  return liveChannels(channels).flatMap((channel) =>
    channel.download
      ? [{ "@type": "DataDownload", name: channel.id === "repo" ? "open-points repository" : channel.name, url: channel.url, encodingFormat: channel.download.encodingFormat, contentUrl: channel.download.contentUrl }]
      : [],
  );
}
