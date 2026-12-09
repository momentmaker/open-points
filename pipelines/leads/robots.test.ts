import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowed, parseRobots, RobotsGate } from "./robots.js";

const ROBOTS = ["User-agent: Googlebot", "Disallow: /", "", "User-agent: *", "Disallow: /private/", "Allow: /private/press/", "Disallow: /*.pdf$"].join("\n");

test("rules for every agent are read and the longest match wins", () => {
  const rules = parseRobots(ROBOTS);
  assert.equal(isAllowed(rules, "/2025/06/fee-change/"), true);
  assert.equal(isAllowed(rules, "/private/notes"), false);
  assert.equal(isAllowed(rules, "/private/press/release"), true);
  assert.equal(isAllowed(rules, "/files/terms.pdf"), false);
});

test("a site without robots.txt allows everything, and the file is fetched once per host", async () => {
  const urls: string[] = [];
  const gate = new RobotsGate({
    get: async (url: string) => {
      urls.push(url);
      return { url, status: 404, fetchedAt: "", body: "" };
    },
  });
  assert.equal(await gate.allowed("https://blog.test/a"), true);
  assert.equal(await gate.allowed("https://blog.test/b"), true);
  assert.deepEqual(urls, ["https://blog.test/robots.txt"]);
});

test("a disallowed path is refused", async () => {
  const gate = new RobotsGate({ get: async (url: string) => ({ url, status: 200, fetchedAt: "", body: ROBOTS }) });
  assert.equal(await gate.allowed("https://blog.test/private/x"), false);
});

const OURS = [
  "User-agent: *",
  "Disallow: /private/",
  "",
  "User-agent: Open-Points-Backfill",
  "Disallow: /cards/",
].join("\n");

test("a group naming our crawler replaces the rules for every agent", () => {
  const rules = parseRobots(OURS);
  assert.equal(isAllowed(rules, "/cards/sapphire"), false);
  assert.equal(isAllowed(rules, "/private/notes"), true);
});

test("groups naming our crawler are combined", () => {
  const rules = parseRobots([OURS, "", "User-agent: open-points-backfill", "Disallow: /offers/"].join("\n"));
  assert.equal(isAllowed(rules, "/cards/sapphire"), false);
  assert.equal(isAllowed(rules, "/offers/today"), false);
  assert.equal(isAllowed(rules, "/private/notes"), true);
});

test("a group for another crawler doesn't apply to us", () => {
  const rules = parseRobots(["User-agent: open-points-other", "Disallow: /", "", "User-agent: *", "Disallow: /private/"].join("\n"));
  assert.equal(isAllowed(rules, "/cards/sapphire"), true);
  assert.equal(isAllowed(rules, "/private/notes"), false);
});

test("a robots.txt that is rate-limited, fails with a server error or can't be fetched stops the crawl with a reason", async () => {
  for (const status of [429, 503]) {
    const gate = new RobotsGate({ get: async (url: string) => ({ url, status, fetchedAt: "", body: "" }) });
    await assert.rejects(gate.allowed("https://blog.test/a"), new RegExp(`robots.txt unavailable \\(HTTP ${status}\\)`));
  }
  const unreachable = new RobotsGate({ get: async () => { throw new Error("connection reset"); } });
  await assert.rejects(unreachable.allowed("https://blog.test/a"), /robots.txt unavailable \(connection reset\)/);
});

test("a robots.txt that is forbidden or missing allows everything", async () => {
  const gate = new RobotsGate({ get: async (url: string) => ({ url, status: 403, fetchedAt: "", body: "" }) });
  assert.equal(await gate.allowed("https://blog.test/a"), true);
});
