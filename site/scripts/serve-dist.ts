import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = resolve(fileURLToPath(new URL("../dist", import.meta.url)));
const PORT = Number(process.argv[2] ?? process.env.OP_SMOKE_PORT ?? 4377);

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

async function fileFor(urlPath: string): Promise<string | null> {
  const decoded = decodeURIComponent(urlPath);
  const candidate = normalize(join(DIST, decoded));
  if (!candidate.startsWith(DIST)) return null;
  const target = decoded.endsWith("/") ? join(candidate, "index.html") : candidate;
  try {
    return (await stat(target)).isFile() ? target : null;
  } catch {
    return null;
  }
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  const file = await fileFor(pathname);
  if (!file) {
    const missing = await readFile(join(DIST, "404.html")).catch(() => Buffer.from("Not found"));
    res.writeHead(404, { "content-type": TYPES[".html"] }).end(missing);
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(await readFile(file));
});

server.listen(PORT, "127.0.0.1", () => console.log(`Serving ${DIST} on http://127.0.0.1:${PORT}/`));
