import { BudgetExceededError } from "../extract/budget.js";
import { RateLimitedError, type Fetcher } from "../fetch/http.js";
import type { Renderer } from "../render/render.js";
import { htmlToText } from "../text/text.js";
import { snapshotDate, snapshotUrl, type Snapshot } from "../wayback/wayback.js";

export type PageRead = { ok: true; text: string; dataFrom?: string; dataUntil?: string } | { ok: false; reason: string };

const DATA_CAPTURES = /<!-- open-points:data-captures (\d{14}) (\d{14}) -->/;

export interface PageSource {
  read(snapshot: Snapshot): Promise<PageRead>;
}

export class RawPageSource implements PageSource {
  constructor(private readonly fetcher: Fetcher) {}

  async read(snapshot: Snapshot): Promise<PageRead> {
    const url = snapshotUrl(snapshot);
    const response = await this.fetcher.get(url);
    if (response.status === 429) throw new RateLimitedError(url);
    return response.status === 200 ? { ok: true, text: htmlToText(response.body) } : { ok: false, reason: `status ${response.status}` };
  }
}

export class RenderedPageSource implements PageSource {
  constructor(private readonly renderer: Renderer) {}

  async read(snapshot: Snapshot): Promise<PageRead> {
    let html: string;
    try {
      html = await this.renderer.render(snapshot);
    } catch (error) {
      if (error instanceof BudgetExceededError) throw error;
      return { ok: false, reason: `render failed: ${(error as Error).message}` };
    }
    const span = DATA_CAPTURES.exec(html);
    const text = htmlToText(html);
    if (!span) return { ok: true, text };
    return { ok: true, text, dataFrom: snapshotDate({ timestamp: span[1] }), dataUntil: snapshotDate({ timestamp: span[2] }) };
  }
}
