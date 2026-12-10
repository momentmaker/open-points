import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fontCharacters } from "./woff.js";

const require = createRequire(import.meta.url);
const font = (pkg: string, file: string) => readFileSync(join(dirname(require.resolve(`${pkg}/package.json`)), "files", file));

test("a WOFF font's characters are read from its cmap", () => {
  const grotesk = fontCharacters(font("@fontsource/space-grotesk", "space-grotesk-latin-700-normal.woff"));
  for (const ch of ["A", "z", "0", " ", "$", "™", "®", "é", "–"]) assert.ok(grotesk.has(ch.codePointAt(0)!), ch);
  for (const ch of ["℠", "→", "≥"]) assert.equal(grotesk.has(ch.codePointAt(0)!), false, ch);
  const mono = fontCharacters(font("@fontsource/jetbrains-mono", "jetbrains-mono-latin-500-normal.woff"));
  assert.ok(mono.has("·".codePointAt(0)!));
});

test("a file that isn't a WOFF font is refused", () => {
  assert.throws(() => fontCharacters(Buffer.from("not a font at all, just some text")), /WOFF/);
});
