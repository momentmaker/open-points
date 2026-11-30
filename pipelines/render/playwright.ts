import { archiveUrl, type Snapshot } from "../wayback/wayback.js";
import type { Renderer } from "./render.js";

export const BLOCKED_RESOURCE_TYPES: ReadonlySet<string> = new Set(["image", "media", "font"]);
const TOOLBAR = /<!-- BEGIN WAYBACK TOOLBAR INSERT -->[\s\S]*?<!-- END WAYBACK TOOLBAR INSERT -->/g;

export function stripToolbar(html: string): string {
  return html.replace(TOOLBAR, "");
}

export interface RouteLike {
  request(): { resourceType(): string };
  abort(): Promise<void>;
  continue(): Promise<void>;
}

export interface PageLike {
  route(pattern: string, handler: (route: RouteLike) => Promise<void>): Promise<void>;
  goto(url: string, options: { waitUntil: "networkidle"; timeout: number }): Promise<unknown>;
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
    this.browser ??= this.launch();
    const page = await (await this.browser).newPage();
    try {
      await page.route("**/*", (route) =>
        BLOCKED_RESOURCE_TYPES.has(route.request().resourceType()) ? route.abort() : route.continue(),
      );
      try {
        await page.goto(archiveUrl(snapshot), { waitUntil: "networkidle", timeout: this.timeoutMs });
      } catch (error) {
        if (!isTimeout(error)) throw error;
      }
      return stripToolbar(await page.content());
    } finally {
      await page.close();
    }
  }

  async close(): Promise<void> {
    if (!this.browser) return;
    const browser = this.browser;
    this.browser = null;
    await (await browser).close();
  }
}
