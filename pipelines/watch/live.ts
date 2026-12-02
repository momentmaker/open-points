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
  ) {}

  async read(target: WatchTarget): Promise<LiveRead> {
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
    const text = htmlToText(stripChrome(html));
    if (looksChallenged(text)) return { ok: false, reason: "blocked: the site served a bot challenge" };
    if (looksBlank(text)) return { ok: false, reason: "blank page" };
    return { ok: true, text };
  }
}
