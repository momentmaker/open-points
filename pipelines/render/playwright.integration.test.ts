import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlToText } from "../text/text.js";
import { PlaywrightRenderer } from "./playwright.js";

test("a real archived Amex Platinum page renders its annual fee", { skip: process.env.OPEN_POINTS_RENDER_TEST !== "1" }, async () => {
  const renderer = new PlaywrightRenderer();
  try {
    const html = await renderer.render({
      timestamp: "20231001025500",
      original: "https://www.americanexpress.com/us/credit-cards/card/platinum/",
      digest: "",
    });
    assert.match(htmlToText(html), /Annual Fee: \$695/);
  } finally {
    await renderer.close();
  }
});
