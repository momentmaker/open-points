import { test } from "node:test";
import assert from "node:assert/strict";
import { curlFetch, hostRoutedFetch, parseCurlOutput, type CurlExec } from "./curl.js";
import { USER_AGENT } from "./http.js";

const raw = (text: string) => Buffer.from(text.replace(/\n/g, "\r\n"), "latin1");

function fake(output: string): { exec: CurlExec; calls: { command: string; args: string[] }[] } {
  const calls: { command: string; args: string[] }[] = [];
  return {
    calls,
    exec: async (command, args) => {
      calls.push({ command, args });
      return raw(output);
    },
  };
}

test("status, headers and body are parsed from curl -i output", async () => {
  const { exec } = fake("HTTP/2 429\nRetry-After: 120\nContent-Type: text/plain\n\nsuspected abusive bot traffic");
  const response = await curlFetch(exec)("https://web.archive.org/x", { headers: {} });
  assert.equal(response.status, 429);
  assert.equal(response.headers?.get("Retry-After"), "120");
  assert.equal(await response.text(), "suspected abusive bot traffic");
});

test("redirect and interim header blocks are skipped to reach the final response", () => {
  const parsed = parseCurlOutput(raw("HTTP/1.1 302 Found\nLocation: /next\n\nHTTP/2 200\nX-A: b\n\nfinal"));
  assert.equal(parsed.status, 200);
  assert.equal(parsed.body.toString(), "final");
});

test("a body that begins like a header block is kept when the response is final", () => {
  assert.equal(parseCurlOutput(raw("HTTP/2 200\n\nHTTP/1.1 fake\n\nx")).body.toString(), "HTTP/1.1 fake\r\n\r\nx");
});

test("bytes are returned intact", async () => {
  const bytes = Buffer.concat([raw("HTTP/2 200\n\n"), Buffer.from([0, 255, 128])]);
  const response = await curlFetch(async () => bytes)("https://web.archive.org/x", { headers: {} });
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [0, 255, 128]);
});

test("curl is invoked with the project user agent, a timeout and the request headers", async () => {
  const { exec, calls } = fake("HTTP/2 200\n\nok");
  await curlFetch(exec)("https://web.archive.org/x", { headers: { "x-test": "1" } });
  const { command, args } = calls[0];
  assert.equal(command, "curl");
  assert.equal(args[args.indexOf("-A") + 1], USER_AGENT);
  assert.ok(args.includes("--max-time"));
  assert.ok(args.includes("x-test: 1"));
  assert.equal(args.at(-1), "https://web.archive.org/x");
});

test("output without a header block is an error", () => {
  assert.throws(() => parseCurlOutput(Buffer.from("garbage")), /no HTTP header block/);
});

test("requests are routed by host, others use the fallback", async () => {
  const ok = (status: number) => async () => ({ status, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) });
  const routed = hostRoutedFetch({ "web.archive.org": ok(201) }, ok(202));
  assert.equal((await routed("https://web.archive.org/a", { headers: {} })).status, 201);
  assert.equal((await routed("https://example.com/a", { headers: {} })).status, 202);
});
