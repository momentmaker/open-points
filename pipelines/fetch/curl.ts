import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { USER_AGENT, type FetchLike } from "./http.js";

export type CurlExec = (command: string, args: string[]) => Promise<Buffer>;

const TIMEOUT_SECONDS = 60;
const MAX_REDIRECTS = 20;
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const HEADER_END = Buffer.from("\r\n\r\n");

const execFileAsync = promisify(execFile);

const realExec: CurlExec = async (command, args) =>
  (await execFileAsync(command, args, { encoding: "buffer", maxBuffer: MAX_BUFFER_BYTES })).stdout;

interface Head {
  status: number;
  headers: Map<string, string>;
}

function parseHead(block: string): Head {
  const [statusLine, ...lines] = block.split("\r\n");
  const status = Number(/^HTTP\/\S+ (\d{3})/.exec(statusLine)?.[1]);
  if (!Number.isInteger(status)) throw new Error(`curl returned an unreadable status line: ${statusLine}`);
  const headers = new Map<string, string>();
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return { status, headers };
}

export function parseCurlOutput(output: Buffer): { status: number; headers: Map<string, string>; body: Buffer } {
  let rest = output;
  for (;;) {
    const end = rest.indexOf(HEADER_END);
    if (end < 0 || !rest.subarray(0, 5).equals(Buffer.from("HTTP/"))) throw new Error("curl output has no HTTP header block");
    const head = parseHead(rest.subarray(0, end).toString("latin1"));
    rest = rest.subarray(end + HEADER_END.length);
    const followed = rest.subarray(0, 5).equals(Buffer.from("HTTP/"));
    if (followed && (head.status < 200 || (head.status >= 300 && head.status < 400))) continue;
    return { ...head, body: rest };
  }
}

export function curlFetch(exec: CurlExec = realExec): FetchLike {
  return async (url, init) => {
    const headerArgs = Object.entries(init.headers).flatMap(([name, value]) => ["-H", `${name}: ${value}`]);
    const output = await exec("curl", [
      "-sS",
      "-i",
      "--compressed",
      "-L",
      "--max-redirs",
      String(MAX_REDIRECTS),
      "--max-time",
      String(TIMEOUT_SECONDS),
      "-A",
      USER_AGENT,
      ...headerArgs,
      url,
    ]);
    const { status, headers, body } = parseCurlOutput(output);
    return {
      status,
      headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
      text: async () => body.toString("utf-8"),
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    };
  };
}

export function hostRoutedFetch(routes: Record<string, FetchLike>, fallback: FetchLike): FetchLike {
  return (url, init) => (routes[new URL(url).host] ?? fallback)(url, init);
}
