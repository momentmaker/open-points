export function packIco(pngs: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach((png, i) => {
    const at = i * 16;
    dir.writeUInt8(png.size >= 256 ? 0 : png.size, at);
    dir.writeUInt8(png.size >= 256 ? 0 : png.size, at + 1);
    dir.writeUInt8(0, at + 2);
    dir.writeUInt8(0, at + 3);
    dir.writeUInt16LE(1, at + 4);
    dir.writeUInt16LE(32, at + 6);
    dir.writeUInt32LE(png.data.length, at + 8);
    dir.writeUInt32LE(offset, at + 12);
    offset += png.data.length;
  });
  return Buffer.concat([header, dir, ...pngs.map((p) => p.data)]);
}
