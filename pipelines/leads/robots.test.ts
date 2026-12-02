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
