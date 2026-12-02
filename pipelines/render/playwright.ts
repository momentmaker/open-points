import { archiveUrl, type Snapshot } from "../wayback/wayback.js";
import type { Renderer } from "./render.js";

export const BLOCKED_RESOURCE_TYPES: ReadonlySet<string> = new Set(["image", "media", "font"]);
const TOOLBAR = /<!-- BEGIN WAYBACK TOOLBAR INSERT -->[\s\S]*?<!-- END WAYBACK TOOLBAR INSERT -->/g;

export function stripToolbar(html: string): string {
  return html.replace(TOOLBAR, "");
}

const DATA_TYPES: ReadonlySet<string> = new Set(["xhr", "fetch"]);
const ARCHIVED = /^https:\/\/web\.archive\.org\/web\/(\d{14})/;

export function captureSpan(urls: string[]): { from: string; to: string } | null {
  const stamps = urls.flatMap((url) => ARCHIVED.exec(url)?.[1] ?? []).sort();
  return stamps.length === 0 ? null : { from: stamps[0], to: stamps[stamps.length - 1] };
}

export interface ResponseLike {
  url(): string;
  request(): { resourceType(): string };
}

export interface RouteLike {
  request(): { resourceType(): string };
  abort(): Promise<void>;
  continue(): Promise<void>;
}

export interface PageLike {
  route(pattern: string, handler: (route: RouteLike) => Promise<void>): Promise<void>;
  on(event: "response", handler: (response: ResponseLike) => void): void;
  goto(url: string, options: { waitUntil: "networkidle"; timeout: number }): Promise<{ status(): number } | null | void>;
  content(): Promise<string>;
  close(): Promise<void>;
}

export interface BrowserLike {
  newPage(): Promise<PageLike>;
  close(): Promise<void>;
}

export async function launchChrome(): Promise<BrowserLike> {
  const { chromium } = await import("playwright-core");
  try {
    return (await chromium.launch({ channel: "chrome", headless: true })) as unknown as BrowserLike;
  } catch (error) {
    throw new Error(`Could not start Chrome for rendering (playwright-core, channel "chrome"); install Google Chrome. ${(error as Error).message}`);
  }
}

const isTimeout = (error: unknown): boolean =>
  error instanceof Error && (error.name === "TimeoutError" || /Timeout \d+ms exceeded/.test(error.message));

export class PlaywrightRenderer implements Renderer {
  private browser: Promise<BrowserLike> | null = null;

  constructor(
    private readonly launch: () => Promise<BrowserLike> = launchChrome,
    private readonly timeoutMs = 60_000,
  ) {}

  async render(snapshot: Snapshot): Promise<string> {
    const { html, dataUrls } = await this.load(archiveUrl(snapshot), "archive");
    const span = captureSpan(dataUrls);
    const stripped = stripToolbar(html);
    return span ? `${stripped}\n<!-- open-points:data-captures ${span.from} ${span.to} -->` : stripped;
  }

  async renderUrl(url: string): Promise<string> {
    return (await this.load(url, "page")).html;
  }

  private async load(url: string, label: string): Promise<{ html: string; dataUrls: string[] }> {
    this.browser ??= this.launch();
    const page = await (await this.browser).newPage();
    try {
      const dataUrls: string[] = [];
      page.on("response", (response) => {
        if (DATA_TYPES.has(response.request().resourceType())) dataUrls.push(response.url());
      });
      await page.route("**/*", (route) =>
        BLOCKED_RESOURCE_TYPES.has(route.request().resourceType()) ? route.abort() : route.continue(),
      );
      let response: { status(): number } | null | void = null;
      try {
        response = await page.goto(url, { waitUntil: "networkidle", timeout: this.timeoutMs });
      } catch (error) {
        if (!isTimeout(error)) throw error;
      }
      const status = response ? response.status() : 200;
      if (status !== 200) throw new Error(`${label} returned HTTP ${status} for ${url}`);
      return { html: await page.content(), dataUrls };
    } finally {
      await page.close();
    }
  }

  async close(): Promise<void> {
    if (!this.browser) return;
    const browser = this.browser;
    this.browser = null;
    let launched: BrowserLike;
    try {
      launched = await browser;
    } catch {
      return;
    }
    await launched.close();
  }
}
