import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const AWARD = "/tools/award-price/?from=JFK&to=HND&cabin=business&carrier=JL";
const POINTS = "/tools/points/?from=chase/sapphire-reserve";
const COMPARE = "/tools/compare/?cards=chase/sapphire-reserve,capital-one/venture-x";
const ELIGIBILITY = "/tools/eligibility/";
const STORAGE_KEY = "op-eligibility-v1";
const RESERVE = "chase/sapphire-reserve";
const COMPARED = ["chase/sapphire-reserve", "capital-one/venture-x"];

async function reserveProgram(request: APIRequestContext): Promise<{ card: string; program: string }> {
  const index = await (await request.get("/tools/data/points.json")).json();
  const card = index.cards[RESERVE];
  return { card: card.name, program: index.programs[card.program].name };
}

const MOBILE_PAGES: { name: string; path: string; ready: (page: Page) => Promise<void> }[] = [
  { name: "home", path: "/", ready: async () => {} },
  { name: "tools index", path: "/tools/", ready: async () => {} },
  { name: "data", path: "/data/", ready: async () => {} },
  { name: "card schema", path: "/data/schema/card/", ready: (page) => expect(page.locator("table").first()).toBeVisible() },
  { name: "award price", path: AWARD, ready: (page) => expect(page.locator("[data-award-output] table").first()).toBeVisible() },
  { name: "points", path: POINTS, ready: (page) => expect(page.locator("[data-points-output] table").first()).toBeVisible() },
  { name: "compare", path: COMPARE, ready: (page) => expect(page.locator("[data-compare-output] table").first()).toBeVisible() },
  { name: "eligibility", path: ELIGIBILITY, ready: async (page) => {
      await addHeldCard(page, "Chase Sapphire Reserve", "2024-03");
      await expect(page.locator("[data-elig-held] li")).toHaveCount(1);
      await expect(page.locator("[data-elig-output]")).toContainText("Chase Sapphire Reserve");
    },
  },
];

async function addHeldCard(page: Page, card: string, month: string) {
  await page.getByLabel("Card", { exact: true }).selectOption({ label: card });
  await page.locator("#elig-opened").fill(month);
  await page.getByRole("button", { name: "Add card" }).click();
}

test("award price shows priced rows and the availability label, and announces a one-line summary", async ({ page }) => {
  await page.goto(AWARD);
  const output = page.locator("[data-award-output]");
  await expect(output.getByText(/check availability with the program/).first()).toBeVisible();
  await expect(output.locator("td.price").filter({ hasText: /^[\d,]+ points/ }).first()).toBeVisible();
  await expect(output.getByRole("rowheader").first()).toBeVisible();
  await expect(page.locator("[data-award-announce]")).toHaveText(/^Prices for 1 airline: \d+ programs?$/);
  await expect(page.locator("[data-tool-results]")).not.toHaveAttribute("aria-live", /.*/);
});

test("points lists a card's own program first, and announces a one-line summary", async ({ page, request }) => {
  const { card, program } = await reserveProgram(request);
  await page.goto(POINTS);
  const output = page.locator("[data-points-output]");
  await expect(output.getByText(`${card} earns ${program}.`)).toBeVisible();
  const firstRow = output.locator("tbody tr").first();
  await expect(firstRow).toContainText(program);
  await expect(firstRow).toContainText("No transfer needed");
  await expect(page.locator("[data-points-announce]")).toHaveText(/^\d+ programs? reachable$/);
  await expect(page.locator("[data-tool-results]")).not.toHaveAttribute("aria-live", /.*/);
});

test("compare shows the annual fee row for two cards, and announces a one-line summary", async ({ page, request }) => {
  const { cards } = await (await request.get("/tools/data/cards.json")).json();
  const expectedFees = COMPARED.map((key) => cards.find((c: { key: string }) => c.key === key).feeText);
  await page.goto(COMPARE);
  const fee = page.locator("[data-compare-output] tr", { has: page.getByRole("rowheader", { name: "Annual fee" }) });
  await expect(fee.getByRole("cell")).toHaveCount(2);
  await expect(fee.getByRole("cell")).toHaveText(expectedFees);
  await expect(page.locator("[data-compare-announce]")).toHaveText("Comparing 2 cards");
  await expect(page.locator("[data-tool-results]")).not.toHaveAttribute("aria-live", /.*/);
});

test("eligibility keeps a card across a reload and clears it after confirming", async ({ page }) => {
  await page.goto(ELIGIBILITY);
  await addHeldCard(page, "Chase Sapphire Reserve", "2024-03");
  const held = page.locator("[data-elig-held] li");
  await expect(held).toHaveCount(1);
  await expect(held.first()).toContainText("Chase Sapphire Reserve");

  await page.reload();
  await expect(held).toHaveCount(1);
  await expect(held.first()).toContainText("Chase Sapphire Reserve");

  await page.getByRole("button", { name: "Clear my cards" }).click();
  await expect(page.getByText("Remove your card from this browser?")).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key) !== null, STORAGE_KEY)).toBe(true);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(held).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBeNull();

  await page.reload();
  await expect(held).toHaveCount(0);
});

test("the palette opens the award tool with the form filled in", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox", { name: /Search cards, programs/ });
  await expect(input).toBeFocused();
  await input.fill("JFK HND business");
  const tool = page.getByRole("option", { name: /Tool/ }).first();
  await expect(tool).toHaveAttribute("href", "/tools/award-price/?from=JFK&to=HND&cabin=business");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/tools\/award-price\/\?from=JFK&to=HND&cabin=business/);
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("JFK");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("HND");
  await expect(page.getByLabel("Cabin")).toHaveValue("business");
});

test("the theme switch toggles data-theme", async ({ page }) => {
  await page.goto("/");
  const root = page.locator("html");
  const toggle = page.locator("[data-theme-toggle]").first();
  await expect(toggle).toBeVisible();
  await expect(root).not.toHaveAttribute("data-theme", /.+/);
  await toggle.click();
  const first = await root.getAttribute("data-theme");
  expect(first === "light" || first === "dark").toBe(true);
  await toggle.click();
  const second = await root.getAttribute("data-theme");
  expect(second === "light" || second === "dark").toBe(true);
  expect(second).not.toBe(first);
});

test.describe("at 380px wide", () => {
  test.use({ viewport: { width: 380, height: 800 } });

  for (const theme of ["light", "dark"] as const) {
    for (const { name, path, ready } of MOBILE_PAGES) {
      test(`${name} does not scroll sideways in ${theme}`, async ({ page }) => {
        await page.addInitScript((value) => localStorage.setItem("op-theme", value), theme);
        await page.goto(path);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await ready(page);
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(width).toBeLessThanOrEqual(380);
      });
    }
  }
});

test.describe("keyboard only", () => {
  test("award price", async ({ page }) => {
    await page.goto("/tools/award-price/");
    await page.getByLabel("From", { exact: true }).focus();
    await page.keyboard.type("JFK");
    await page.keyboard.press("Tab");
    await page.keyboard.type("HND");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Business");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Japan");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await expect(page.getByLabel(/Japan Airlines/)).toBeChecked();
    await page.getByRole("button", { name: "Price it" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-award-output]").getByText(/\d[\d,]* points/).first()).toBeVisible();
  });

  test("points", async ({ page, request }) => {
    const { program } = await reserveProgram(request);
    await page.goto("/tools/points/");
    await page.getByLabel("Where are your points?").focus();
    await page.keyboard.type("Chase Sapphire Reserve");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const firstRow = page.locator("[data-points-output] tbody tr").first();
    await expect(firstRow).toContainText(program);
    await expect(firstRow).toContainText("No transfer needed");
  });

  test("compare", async ({ page }) => {
    await page.goto("/tools/compare/");
    await page.getByLabel("First card").focus();
    await page.keyboard.type("Chase Sapphire Reserve");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Capital One Venture X");
    await expect(page.getByRole("rowheader", { name: "Annual fee" })).toBeVisible();
  });

  test("eligibility", async ({ page }) => {
    await page.goto(ELIGIBILITY);
    await page.getByLabel("Card", { exact: true }).focus();
    await page.keyboard.type("Chase Sapphire Reserve");
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-elig-held] li")).toHaveCount(1);
  });
});
