import { test } from "node:test";
import assert from "node:assert/strict";
import { minimalPdf } from "./fixtures.js";
import { isPdfUrl, pdfText } from "./pdf.js";

test("pdfText reads the text of a PDF", async () => {
  assert.match(await pdfText(minimalPdf("Business 75,000")), /Business 75,000/);
});

test("isPdfUrl spots .pdf links, with or without a query", () => {
  assert.equal(isPdfUrl("https://example.com/chart.pdf"), true);
  assert.equal(isPdfUrl("https://example.com/chart.PDF?v=2"), true);
  assert.equal(isPdfUrl("https://example.com/chart"), false);
});
