import { inflateSync } from "node:zlib";

const WOFF_SIGNATURE = "wOFF";
const HEADER_BYTES = 44;
const DIRECTORY_ENTRY_BYTES = 20;

function table(font: Buffer, tag: string): Buffer {
  if (font.length < HEADER_BYTES || font.toString("latin1", 0, 4) !== WOFF_SIGNATURE) throw new Error("Not a WOFF font");
  const count = font.readUInt16BE(12);
  for (let i = 0; i < count; i++) {
    const entry = HEADER_BYTES + i * DIRECTORY_ENTRY_BYTES;
    if (font.toString("latin1", entry, entry + 4) !== tag) continue;
    const offset = font.readUInt32BE(entry + 4);
    const compressed = font.readUInt32BE(entry + 8);
    const original = font.readUInt32BE(entry + 12);
    const bytes = font.subarray(offset, offset + compressed);
    return compressed < original ? inflateSync(bytes) : bytes;
  }
  throw new Error(`The WOFF font has no ${tag} table`);
}

function format4(cmap: Buffer, at: number, out: Set<number>): void {
  const segments = cmap.readUInt16BE(at + 6) / 2;
  const ends = at + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const rangeOffsets = deltas + segments * 2;
  for (let s = 0; s < segments; s++) {
    const end = cmap.readUInt16BE(ends + s * 2);
    const start = cmap.readUInt16BE(starts + s * 2);
    const delta = cmap.readInt16BE(deltas + s * 2);
    const rangeOffset = cmap.readUInt16BE(rangeOffsets + s * 2);
    for (let code = start; code <= end && code !== 0xffff; code++) {
      let glyph: number;
      if (rangeOffset === 0) glyph = (code + delta) & 0xffff;
      else {
        const index = cmap.readUInt16BE(rangeOffsets + s * 2 + rangeOffset + (code - start) * 2);
        glyph = index === 0 ? 0 : (index + delta) & 0xffff;
      }
      if (glyph !== 0) out.add(code);
    }
  }
}

function format12(cmap: Buffer, at: number, out: Set<number>): void {
  const groups = cmap.readUInt32BE(at + 12);
  for (let g = 0; g < groups; g++) {
    const group = at + 16 + g * 12;
    const [start, end, firstGlyph] = [cmap.readUInt32BE(group), cmap.readUInt32BE(group + 4), cmap.readUInt32BE(group + 8)];
    for (let code = start; code <= end; code++) if (firstGlyph + (code - start) !== 0) out.add(code);
  }
}

export function fontCharacters(font: Buffer): Set<number> {
  const cmap = table(font, "cmap");
  const out = new Set<number>();
  const subtables = cmap.readUInt16BE(2);
  for (let i = 0; i < subtables; i++) {
    const at = cmap.readUInt32BE(8 + i * 8);
    const format = cmap.readUInt16BE(at);
    if (format === 4) format4(cmap, at, out);
    else if (format === 12) format12(cmap, at, out);
  }
  if (out.size === 0) throw new Error("The WOFF font's cmap has no format 4 or 12 subtable");
  return out;
}
