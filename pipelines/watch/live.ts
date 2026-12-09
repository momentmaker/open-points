import { fetchBytes, isPdfUrl, pdfText, type BytesFetch } from "../charts/pdf.js";
import type { Fetcher } from "../fetch/http.js";
import { htmlToText, looksBlank } from "../text/text.js";
import { stripChrome } from "./normalize.js";
import type { WatchTarget } from "./targets.js";

export type LiveRead = { ok: true; text: string } | { ok: false; reason: string };

export interface LivePages {
  read(target: WatchTarget): Promise<LiveRead>;
}

const CHALLENGE = /access denied|verify you are (a )?human|request unsuccessful|captcha|unusual traffic/i;
const CHALLENGE_MAX_CHARS = 2000;

export function looksChallenged(text: string): boolean {
  return text.length < CHALLENGE_MAX_CHARS && CHALLENGE.test(text);
}

export class LivePageReader implements LivePages {
  constructor(
    private readonly fetcher: Fetcher,
    private readonly renderer: { renderUrl(url: string): Promise<string> },
    private readonly fetchPdf: BytesFetch = fetchBytes,
  ) {}

  async read(target: WatchTarget): Promise<LiveRead> {
    if (isPdfUrl(target.url)) return this.readPdf(target.url);
    let html: string;
    if (target.render) {
      try {
        html = await this.renderer.renderUrl(target.url);
      } catch (error) {
        return { ok: false, reason: `render failed: ${(error as Error).message}` };
      }
    } else {
      try {
        const response = await this.fetcher.get(target.url);
        if (response.status !== 200) return { ok: false, reason: `status ${response.status}` };
        html = response.body;
      } catch (error) {
        return { ok: false, reason: `fetch failed: ${(error as Error).message}` };
      }
    }
    return checked(htmlToText(stripChrome(html)));
  }

  private async readPdf(url: string): Promise<LiveRead> {
    let response: Awaited<ReturnType<BytesFetch>>;
    try {
      response = await this.fetchPdf(url);
    } catch (error) {
      return { ok: false, reason: `fetch failed: ${(error as Error).message}` };
    }
    if (response.status !== 200) return { ok: false, reason: `status ${response.status}` };
    try {
      return checked(await pdfText(response.bytes));
    } catch (error) {
      return { ok: false, reason: `PDF could not be read: ${(error as Error).message}` };
    }
  }
}

function checked(text: string): LiveRead {
  if (looksChallenged(text)) return { ok: false, reason: "blocked: the site served a bot challenge" };
  if (looksBlank(text)) return { ok: false, reason: "blank page" };
  return { ok: true, text };
}
