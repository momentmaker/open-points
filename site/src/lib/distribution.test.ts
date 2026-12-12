import { test } from "node:test";
import assert from "node:assert/strict";
import { channels, distributionJsonLd, liveChannels, floatingMajor, parseRelease } from "./distribution.js";

const CHANNELS = channels(null);
const RELEASE = parseRelease("v0.1.0");

const GITHUB = /^https:\/\/github\.com\/momentmaker\/open-points(\/(tree|blob)\/main\/[A-Za-z0-9._/-]+)?$/;
const SITE_FILES = new Set(["https://op.iexj.com/llms.txt", "https://op.iexj.com/llms-full.txt"]);
const NPM_PAGE = "https://www.npmjs.com/package/open-points";

test("channel ids are unique and the registry has every channel", () => {
  assert.deepEqual(CHANNELS.map((c) => c.id), ["repo", "data", "schema", "llms", "llms-full", "releases", "npm", "cdn"]);
});

test("the live channels are the ones that exist today", () => {
  assert.deepEqual(liveChannels().map((c) => c.id), ["repo", "data", "schema", "llms", "llms-full", "npm"]);
  assert.deepEqual(CHANNELS.filter((c) => !c.live).map((c) => c.id), ["releases", "cdn"]);
});

test("a live channel has a url and a channel that isn't live asserts none", () => {
  for (const channel of CHANNELS) assert.equal(channel.url !== null, channel.live, channel.id);
});

test("a live channel points at a GitHub path, a file the site serves or the npm package page", () => {
  for (const channel of liveChannels()) {
    assert.ok(GITHUB.test(channel.url!) || SITE_FILES.has(channel.url!) || channel.url === NPM_PAGE, `${channel.id}: ${channel.url}`);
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

test("a release turns on the releases and cdn channels with their urls", () => {
  const live = liveChannels(channels(RELEASE));
  assert.deepEqual(live.map((c) => c.id), ["repo", "data", "schema", "llms", "llms-full", "releases", "npm", "cdn"]);
  assert.equal(live.find((c) => c.id === "releases")!.url, "https://github.com/momentmaker/open-points/releases/tag/v0.1.0");
  assert.equal(live.find((c) => c.id === "cdn")!.url, "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0.1.0/build/index.json");
});

test("the npm package is live with or without a release and links to its npm page", () => {
  for (const all of [CHANNELS, channels(RELEASE)]) assert.equal(all.find((c) => c.id === "npm")!.url, NPM_PAGE);
});

test("with a release every live channel still has a url", () => {
  const all = channels(RELEASE);
  for (const channel of all) assert.equal(channel.url !== null, channel.live, channel.id);
});

test("a release tag is vX.Y.Z and gives its version and floating major", () => {
  assert.deepEqual(parseRelease("v1.2.3"), { tag: "v1.2.3", version: "1.2.3" });
  assert.equal(parseRelease(""), null);
  assert.equal(parseRelease(undefined), null);
  for (const bad of ["1.2.3", "v1.2", "v1.2.3-rc1", "latest"]) assert.throws(() => parseRelease(bad), new RegExp(bad.replace(/\./g, "\\.")));
});

test("the floating major comes from the tag", () => {
  assert.equal(floatingMajor(parseRelease("v12.0.1")!), "v12");
});
