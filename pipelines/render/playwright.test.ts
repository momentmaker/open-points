import { test } from "node:test";
import assert from "node:assert/strict";
import { captureSpan, PlaywrightRenderer, stripToolbar, type BrowserLike, type PageLike, type ResponseLike, type RouteLike } from "./playwright.js";

const SNAPSHOT = { timestamp: "20231001025500", original: "https://www.americanexpress.com/us/credit-cards/card/platinum/", digest: "d" };

function fakeBrowser(goto: () => Promise<void> = async () => undefined, status = 200) {
  const log = { launches: 0, gotoUrls: [] as string[], closedPages: 0, closedBrowsers: 0 };
  let handler: ((route: RouteLike) => Promise<void>) | null = null;
  const page: PageLike = {
    route: async (_pattern, h) => {
      handler = h;
    },
    goto: async (url) => {
      log.gotoUrls.push(url);
      await goto();
      return { status: () => status };
    },
    on: () => undefined,
    content: async () => "<p>Annual Fee: $695</p>",
    close: async () => {
      log.closedPages += 1;
    },
  };
  const browser: BrowserLike = {
    newPage: async () => page,
    close: async () => {
      log.closedBrowsers += 1;
    },
  };
  const launch = async () => {
    log.launches += 1;
    return browser;
  };
  const route = async (type: string) => {
    let outcome = "";
    await handler?.({
      request: () => ({ resourceType: () => type }),
      abort: async () => {
        outcome = "abort";
      },
      continue: async () => {
        outcome = "continue";
      },
    });
    return outcome;
  };
  return { launch, log, route };
}

test("images, media and fonts are blocked and everything else loads", async () => {
  const { launch, route } = fakeBrowser();
  await new PlaywrightRenderer(launch).render(SNAPSHOT);
  const outcomes = Object.fromEntries(
    await Promise.all(["image", "media", "font", "script", "xhr", "fetch", "stylesheet", "document"].map(async (t) => [t, await route(t)])),
  );
  assert.deepEqual(outcomes, {
    image: "abort",
    media: "abort",
    font: "abort",
    script: "continue",
    xhr: "continue",
    fetch: "continue",
    stylesheet: "continue",
    document: "continue",
  });
});

test("the viewer URL is opened and its HTML returned", async () => {
  const { launch, log } = fakeBrowser();
  const html = await new PlaywrightRenderer(launch).render(SNAPSHOT);
  assert.deepEqual(log.gotoUrls, [`https://web.archive.org/web/20231001025500/${SNAPSHOT.original}`]);
  assert.equal(html, "<p>Annual Fee: $695</p>");
  assert.equal(log.closedPages, 1);
});

test("a page that never goes idle is still read after the timeout", async () => {
  const timeout = Object.assign(new Error("page.goto: Timeout 60000ms exceeded."), { name: "TimeoutError" });
  const { launch } = fakeBrowser(async () => Promise.reject(timeout));
  assert.equal(await new PlaywrightRenderer(launch).render(SNAPSHOT), "<p>Annual Fee: $695</p>");
});

test("a connection error is passed on with its text, and the page is closed", async () => {
  const { launch, log } = fakeBrowser(async () => Promise.reject(new Error("page.goto: net::ERR_CONNECTION_REFUSED at https://web.archive.org/")));
  await assert.rejects(new PlaywrightRenderer(launch).render(SNAPSHOT), /net::ERR_CONNECTION_REFUSED/);
  assert.equal(log.closedPages, 1);
});

test("the browser starts once for many renders and closes once", async () => {
  const { launch, log } = fakeBrowser();
  const renderer = new PlaywrightRenderer(launch);
  await renderer.render(SNAPSHOT);
  await renderer.render({ ...SNAPSHOT, timestamp: "20251001000147" });
  await renderer.close();
  await renderer.close();
  assert.equal(log.launches, 1);
  assert.equal(log.closedBrowsers, 1);
});

test("closing a renderer that never rendered starts no browser", async () => {
  const { launch, log } = fakeBrowser();
  await new PlaywrightRenderer(launch).close();
  assert.equal(log.launches, 0);
});

test("the Wayback toolbar is cut out between its markers", () => {
  const html = "<html><body><!-- BEGIN WAYBACK TOOLBAR INSERT --><div id=\"wm-ipp-base\">Toolbar 123 captures</div><!-- END WAYBACK TOOLBAR INSERT --><p>Annual Fee: $695</p></body></html>";
  assert.equal(stripToolbar(html), "<html><body><p>Annual Fee: $695</p></body></html>");
  assert.equal(stripToolbar("<p>no toolbar</p>"), "<p>no toolbar</p>");
});

test("the capture span covers only the archived data requests", () => {
  assert.deepEqual(
    captureSpan([
      "https://web.archive.org/web/20210411090428/https://acquisition-1.americanexpress.com/api/content",
      "https://web.archive.org/web/20210827120000/https://icm.aexp-static.com/data.json",
      "https://wayback-api.archive.org/services/context/notices?url=x",
    ]),
    { from: "20210411090428", to: "20210827120000" },
  );
  assert.equal(captureSpan([]), null);
});

test("a render records the span of its data captures in the HTML", async () => {
  const { launch, emit } = fakeBrowserWithResponses([
    ["xhr", "https://web.archive.org/web/20210411090428/https://api.test/a"],
    ["fetch", "https://web.archive.org/web/20210827120000/https://api.test/b"],
    ["script", "https://web.archive.org/web/20190101000000/https://cdn.test/lib.js"],
  ]);
  const html = await new PlaywrightRenderer(launch).render(SNAPSHOT);
  assert.equal(emit.length, 3);
  assert.match(html, /<!-- open-points:data-captures 20210411090428 20210827120000 -->$/);
});

function fakeBrowserWithResponses(responses: [string, string][]) {
  const emit: ResponseLike[] = [];
  let listener: ((r: ResponseLike) => void) | null = null;
  const page: PageLike = {
    route: async () => undefined,
    on: (_event, handler) => {
      listener = handler;
    },
    goto: async () => {
      for (const [type, url] of responses) {
        const response = { url: () => url, request: () => ({ resourceType: () => type }) };
        emit.push(response);
        listener?.(response);
      }
    },
    content: async () => "<p>Annual Fee: $695</p>",
    close: async () => undefined,
  };
  const browser: BrowserLike = { newPage: async () => page, close: async () => undefined };
  return { launch: async () => browser, emit };
}

test("a non-200 archive response is reported as an error", async () => {
  const { launch } = fakeBrowser(async () => undefined, 429);
  await assert.rejects(new PlaywrightRenderer(launch).render(SNAPSHOT), /archive returned HTTP 429/);
});

test("closing after a failed launch doesn't throw", async () => {
  const renderer = new PlaywrightRenderer(async () => Promise.reject(new Error("Could not start Chrome")));
  await assert.rejects(renderer.render(SNAPSHOT), /Could not start Chrome/);
  await renderer.close();
});

test("a live page is visited at its own URL, not through the archive", async () => {
  const { launch, log } = fakeBrowser();
  const html = await new PlaywrightRenderer(launch).renderUrl("https://www.americanexpress.com/us/credit-cards/card/gold-card/");
  assert.deepEqual(log.gotoUrls, ["https://www.americanexpress.com/us/credit-cards/card/gold-card/"]);
  assert.match(html, /Annual Fee: \$695/);
});

test("a live page that answers with an error status fails", async () => {
  const { launch } = fakeBrowser(async () => undefined, 403);
  await assert.rejects(new PlaywrightRenderer(launch).renderUrl("https://www.americanexpress.com/x"), /HTTP 403/);
});
