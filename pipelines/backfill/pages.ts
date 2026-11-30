import type { Fetcher } from "../fetch/http.js";
import type { Renderer } from "../render/render.js";
import { htmlToText } from "../text/text.js";
import { snapshotUrl, type Snapshot } from "../wayback/wayback.js";

export type PageRead = { ok: true; text: string } | { ok: false; reason: string };

export interface PageSource {
  read(snapshot: Snapshot): Promise<PageRead>;
}

export class RawPageSource implements PageSource {
  constructor(private readonly fetcher: Fetcher) {}

  async read(snapshot: Snapshot): Promise<PageRead> {
    const response = await this.fetcher.get(snapshotUrl(snapshot));
    return response.status === 200 ? { ok: true, text: htmlToText(response.body) } : { ok: false, reason: `status ${response.status}` };
  }
}

export class RenderedPageSource implements PageSource {
  constructor(private readonly renderer: Renderer) {}

  async read(snapshot: Snapshot): Promise<PageRead> {
    return { ok: true, text: htmlToText(await this.renderer.render(snapshot)) };
  }
}
