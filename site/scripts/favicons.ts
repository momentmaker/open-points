import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { packIco } from "./ico.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const markSvg = readFileSync(join(root, "src/assets/mark.svg"));

const lightChrome = "<style>@media (prefers-color-scheme: light){ .ground{ fill:#141a18 } }</style>";
const faviconSvg = markSvg.toString().replace("<rect", `${lightChrome}<rect`);

function render(size: number): Promise<Buffer> {
  return sharp(markSvg, { density: 384 }).resize(size, size).png().toBuffer();
}

mkdirSync(publicDir, { recursive: true });

const icoSizes = [16, 32, 48];
const icoPngs = await Promise.all(icoSizes.map(async (size) => ({ size, data: await render(size) })));
writeFileSync(join(publicDir, "favicon.ico"), packIco(icoPngs));
writeFileSync(join(publicDir, "favicon.svg"), faviconSvg);
writeFileSync(join(publicDir, "apple-touch-icon.png"), await render(180));
writeFileSync(join(publicDir, "icon-192.png"), await render(192));
writeFileSync(join(publicDir, "icon-512.png"), await render(512));
