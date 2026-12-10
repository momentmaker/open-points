import { test } from "node:test";
import assert from "node:assert/strict";
import { CHANNELS, distributionJsonLd, liveChannels } from "./distribution.js";

const GITHUB = /^https:\/\/github\.com\/momentmaker\/open-points(\/(tree|blob)\/main\/[A-Za-z0-9._/-]+)?$/;
const SITE_FILES = new Set(["https://op.iexj.com/llms.txt", "https://op.iexj.com/llms-full.txt"]);

test("channel ids are unique and the registry has every channel", () => {
  assert.deepEqual(CHANNELS.map((c) => c.id), ["repo", "data", "schema", "llms", "llms-full", "releases", "npm", "cdn"]);
});

test("the live channels are the ones that exist today", () => {
  assert.deepEqual(liveChannels().map((c) => c.id), ["repo", "data", "schema", "llms", "llms-full"]);
  assert.deepEqual(CHANNELS.filter((c) => !c.live).map((c) => c.id), ["releases", "npm", "cdn"]);
});

test("a live channel has a url and a channel that isn't live asserts none", () => {
  for (const channel of CHANNELS) assert.equal(channel.url !== null, channel.live, channel.id);
});

test("a live channel points at a GitHub path or a file the site serves", () => {
  for (const channel of liveChannels()) {
    assert.ok(GITHUB.test(channel.url!) || SITE_FILES.has(channel.url!), `${channel.id}: ${channel.url}`);
  }
});

test("every channel has a name and a one-sentence description", () => {
  for (const channel of CHANNELS) {
    assert.ok(channel.name.length > 0 && /[.]$/.test(channel.description), channel.id);
  }
});

test("the distribution lists live downloads only", () => {
  assert.deepEqual(distributionJsonLd(), [
    { "@type": "DataDownload", name: "open-points repository", url: "https://github.com/momentmaker/open-points", encodingFormat: "application/zip", contentUrl: "https://github.com/momentmaker/open-points/archive/refs/heads/main.zip" },
    { "@type": "DataDownload", name: "llms-full.txt", url: "https://op.iexj.com/llms-full.txt", encodingFormat: "text/plain", contentUrl: "https://op.iexj.com/llms-full.txt" },
  ]);
  const withReleases = CHANNELS.map((c) => (c.id === "releases" ? { ...c, download: { encodingFormat: "application/zip", contentUrl: "https://example.test/x.zip" } } : c));
  assert.equal(distributionJsonLd(withReleases).length, 2);
});
