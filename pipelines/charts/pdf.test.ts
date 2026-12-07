import { test } from "node:test";
import assert from "node:assert/strict";
import { isPdfUrl, pdfText } from "./pdf.js";

function minimalPdf(text: string): Uint8Array {
  const stream = `BT /F1 12 Tf 10 50 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

test("pdfText reads the text of a PDF", async () => {
  assert.match(await pdfText(minimalPdf("Business 75,000")), /Business 75,000/);
});

test("isPdfUrl spots .pdf links, with or without a query", () => {
  assert.equal(isPdfUrl("https://example.com/chart.pdf"), true);
  assert.equal(isPdfUrl("https://example.com/chart.PDF?v=2"), true);
  assert.equal(isPdfUrl("https://example.com/chart"), false);
});
