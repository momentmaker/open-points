import type { Dataset } from "../../../src/dataset.js";
import type { Kind } from "../../../src/kinds.js";
import { date, plural } from "../lib/format.js";
import { offerReading, statusText } from "../lib/labels.js";
import { matrixDescription } from "../lib/seo.js";
import { liveTools } from "../lib/tools.js";
import { allianceView } from "./alliance.js";
import { cardView } from "./card.js";
import { carrierView } from "./carrier.js";
import { awardChartView, hotelChartView } from "./chart.js";
import type { EntityBasics } from "./entity.js";
import { issuerView } from "./issuer.js";
import { transferMatrix } from "./matrix.js";
import { entityPages } from "./pages.js";
import { SITE_URL } from "./paths.js";
import { programView } from "./program.js";

export const LLMS_PATH = "/llms.txt";
export const LLMS_FULL_PATH = "/llms-full.txt";

const url = (path: string) => `${SITE_URL}${path}`;
const byPath = (a: EntityBasics, b: EntityBasics) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

function summaryOf(dataset: Dataset, page: EntityBasics, today: string): { summary: string; extra: string[] } {
  const known = <T>(view: T | null): T => {
    if (view === null) throw new Error(`${page.id} has a page but no view as of ${today}`);
    return view;
  };
  const views: Partial<Record<Kind, () => { summary: string }>> = {
    program: () => known(programView(dataset, page.id, today)),
    carrier: () => known(carrierView(dataset, page.id, today)),
    alliance: () => known(allianceView(dataset, page.id, today)),
    issuer: () => known(issuerView(dataset, page.id, today)),
    "award-chart": () => known(awardChartView(dataset, page.id, today)),
    "hotel-chart": () => known(hotelChartView(dataset, page.id, today)),
  };
  if (page.kind === "card") {
    const view = known(cardView(dataset, page.id, today, null));
    const { value, sub } = offerReading(view);
    const current = !statusText(view.status) && !view.offerEnded && view.offer !== null;
    const detail = sub ? (current ? ` ${sub}` : ` (${sub})`) : "";
    return { summary: view.summary, extra: [`Welcome offer: ${value}${detail}`] };
  }
  const view = views[page.kind];
  if (!view) throw new Error(`${page.id} is a ${page.kind}, which has no page summary`);
  return { summary: view().summary, extra: [] };
}

export function llmsFull(dataset: Dataset, today: string): string {
  const blocks = entityPages(dataset, today)
    .sort(byPath)
    .map((page) => {
      const { summary, extra } = summaryOf(dataset, page, today);
      const lines = [`## ${page.name}`, url(page.path), summary, ...extra, `As of ${date(today)}. Last changed ${date(page.lastChanged)}. Raw data: ${page.rawUrl}`];
      return lines.join("\n");
    });
  return `# open-points: full text\n\n> The current summary of every card, program, airline, alliance, issuer and award chart page on op.iexj.com, as of ${date(today)}. No history; each page has its dated changes.\n\n${blocks.join("\n\n")}\n`;
}

const SECTIONS: readonly { name: string; path: string; kinds: readonly Kind[]; note: (count: number) => string }[] = [
  { name: "Cards", path: "/cards/", kinds: ["card"], note: (n) => `${n} of the cards we track, with fees, welcome offers and transfer partners` },
  { name: "Programs", path: "/programs/", kinds: ["program"], note: (n) => `${plural(n, "points program")}: banks, airlines and hotels` },
  { name: "Airlines", path: "/airlines/", kinds: ["carrier"], note: (n) => `${plural(n, "airline")}, with alliance and the programs that can book them` },
  { name: "Alliances", path: "/alliances/", kinds: ["alliance"], note: (n) => `${plural(n, "airline alliance")} and their members` },
  { name: "Issuers", path: "/issuers/", kinds: ["issuer"], note: (n) => `${plural(n, "card issuer")} and their cards` },
  { name: "Charts", path: "/charts/", kinds: ["award-chart", "hotel-chart"], note: (n) => `${plural(n, "award and hotel chart")}, in points` },
];

export function llmsIndex(dataset: Dataset, today: string, pages: EntityBasics[]): string {
  const counted = SECTIONS.map((s) => `- [${s.name}](${url(s.path)}): ${s.note(pages.filter((p) => s.kinds.includes(p.kind)).length)}`);
  const others = [
    `- [Transfers](${url("/transfers/")}): ${matrixDescription(transferMatrix(dataset, today))}`,
    `- [Changes](${url("/changes/")}): Dated changes to cards, programs, transfers and charts, newest first`,
    `- [Tools](${url("/tools/")}): Calculators that run on this data`,
    ...liveTools().map((t) => `- [${t.name}](${url(t.path)}): ${t.description}`),
    `- [Data](${url("/data/")}): Where to get the dataset, the schema reference, and the licenses: ODbL for the data, MIT for the code`,
  ];
  const optional = [
    `- [llms-full.txt](${url(LLMS_FULL_PATH)}): The current summary of every card, program, airline, alliance, issuer and chart page, one block each`,
    `- [Sitemap](${url("/sitemap.xml")}): Every page, with its last change`,
    `- [Feed](${url("/feed.xml")}): The latest changes as a feed`,
  ];
  return [
    "# open-points",
    `> An open dataset of travel credit cards, points programs, transfer partners, airline alliances and award charts, with the dated history of every change. This index is as of ${date(today)}.`,
    ["## Sections", ...counted, ...others].join("\n"),
    ["## Optional", ...optional].join("\n"),
  ].join("\n\n") + "\n";
}
