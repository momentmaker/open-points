import { USER_AGENT } from "../fetch/http.js";

export type BytesFetch = (url: string) => Promise<{ status: number; bytes: Uint8Array }>;

export const fetchBytes: BytesFetch = async (url) => {
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
};

export const isPdfUrl = (url: string): boolean => /\.pdf($|[?#])/i.test(url);

export async function pdfText(bytes: Uint8Array): Promise<string> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: bytes, useSystemFonts: true, isEvalSupported: false }).promise;
  try {
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      pages.push(content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join(""));
    }
    return pages.join("\n").replace(/[ \t]+/g, " ");
  } finally {
    await doc.destroy();
  }
}
