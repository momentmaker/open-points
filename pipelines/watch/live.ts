import { isPdfUrl, pdfText } from "../charts/pdf.js";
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

export interface PageFetcher extends Fetcher {
  getBytes(url: string): Promise<{ status: number; bytes: Uint8Array }>;
}

export interface Robots {
  allowed(url: string): Promise<boolean>;
}

export class LivePageReader implements LivePages {
  constructor(
    private readonly fetcher: PageFetcher,
    private readonly renderer: { renderUrl(url: string): Promise<string> },
    private readonly robots: Robots,
  ) {}

  async read(target: WatchTarget): Promise<LiveRead> {
    if (isPdfUrl(target.url)) return this.readPdf(target.url);
    try {
      if (!(await this.robots.allowed(target.url))) return { ok: false, reason: `robots.txt disallows ${target.url}` };
    } catch (error) {
      return { ok: false, reason: `fetch failed: ${(error as Error).message}` };
    }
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
    let response: Awaited<ReturnType<PageFetcher["getBytes"]>>;
    try {
      if (!(await this.robots.allowed(url))) return { ok: false, reason: "robots.txt disallows fetching this PDF" };
      response = await this.fetcher.getBytes(url);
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
