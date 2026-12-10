import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const THEMES = ["light", "dark"] as const;

type Target = { name: string; path: string; ready?: (page: Page) => Promise<void> };

const TARGETS: Target[] = [
  { name: "home", path: "/" },
  { name: "cards", path: "/cards/" },
  { name: "card page", path: "/cards/chase/sapphire-reserve/" },
  { name: "programs", path: "/programs/" },
  { name: "program page", path: "/programs/aadvantage/" },
  { name: "airline page", path: "/airlines/aa/" },
  { name: "award chart page", path: "/charts/aadvantage/" },
  { name: "hotel chart page", path: "/charts/hotels/choice-privileges/" },
  { name: "transfers", path: "/transfers/" },
  { name: "changes", path: "/changes/" },
  { name: "coming up", path: "/coming-up/" },
  { name: "search", path: "/search/" },
  { name: "about", path: "/about/" },
  { name: "data", path: "/data/" },
  { name: "schema page", path: "/data/schema/card/" },
  { name: "tools", path: "/tools/" },
  {
    name: "award price tool",
    path: "/tools/award-price/?from=JFK&to=HND&cabin=business&carrier=JL",
    ready: (page) => expect(page.locator("[data-award-output] table").first()).toBeVisible(),
  },
  {
    name: "points tool",
    path: "/tools/points/?from=chase/sapphire-reserve",
    ready: (page) => expect(page.locator("[data-points-output] table").first()).toBeVisible(),
  },
  {
    name: "compare tool",
    path: "/tools/compare/?cards=chase/sapphire-reserve,capital-one/venture-x",
    ready: (page) => expect(page.locator("[data-compare-output] table").first()).toBeVisible(),
  },
  {
    name: "eligibility tool with a card added",
    path: "/tools/eligibility/",
    ready: async (page) => {
      await page.getByLabel("Card", { exact: true }).selectOption({ label: "Chase Sapphire Reserve" });
      await page.locator("#elig-opened").fill("2024-03");
      await page.getByRole("button", { name: "Add card" }).click();
      await expect(page.locator("[data-elig-held] li")).toHaveCount(1);
      await expect(page.locator("[data-elig-output]")).toContainText("Chase Sapphire Reserve");
    },
  },
  {
    name: "command palette open",
    path: "/",
    ready: async (page) => {
      await page.keyboard.press("Control+k");
      await expect(page.getByRole("combobox", { name: /Search cards, programs/ })).toBeFocused();
    },
  },
];

async function violationsOn(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}: ${node.target.join(" ")} (${violation.help})`),
  );
}

test.use({ reducedMotion: "reduce" });

for (const theme of THEMES) {
  for (const { name, path, ready } of TARGETS) {
    test(`${name} has no axe violations in ${theme}`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("op-theme", value), theme);
      const response = await page.goto(path);
      expect(response?.status(), `${path} loaded`).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await ready?.(page);
      const found = await violationsOn(page);
      expect(found, `${path} in ${theme}`).toEqual([]);
    });
  }
}
