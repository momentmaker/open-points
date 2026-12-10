import { CABINS } from "../../../src/awards.js";
import { airportIndex, type Airport } from "../../../src/geo.js";
import type { Dataset } from "../../../src/state.js";
import { date } from "../lib/format";
import { fromRaw, toolToday, type RawEntity } from "../lib/tool-data";
import { listParam, readParams, writeParams, type Params } from "../lib/url-state";
import { AWARD_PARAMS, awardResults, awardSummary, CHART_PRICE_LABEL, carrierCodes, carrierLabel, resolveAward, type QuoteRow, type ReachIndex, type ResultGroup } from "../model/award-tool";

const AWARD_URL = "/tools/data/award.json";
const REACH_URL = "/tools/data/reach.json";
const PROMPT = "Enter a trip and pick the airline that operates it to see what it costs in points.";
const FIX_INPUTS = "Fix the inputs above to see prices.";

interface AwardData {
  today: string;
  entities: RawEntity[];
}

interface ReachData {
  reach: ReachIndex;
}

type Child = Node | string | null;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  for (const child of children) if (child !== null) node.append(child);
  return node;
}

const link = (href: string, text: string) => h("a", { href }, text);

function showMessages(box: HTMLElement, messages: string[]): void {
  box.replaceChildren(...messages.map((message) => h("p", {}, message)));
}

function banksNode(row: QuoteRow): HTMLElement | null {
  if (row.kind === "unknown") return null;
  if (row.banks.length === 0) return h("p", {}, h("span", { class: "label" }, "Transfer from: "), "no bank transfers to this program are recorded");
  const items = row.banks.map((bank) => h("li", {},
    link(bank.path, bank.name),
    ` ${bank.ratio ?? "ratio not recorded"}`,
    ...(bank.note ? [" · ", link(bank.path, bank.note)] : []),
  ));
  return h("div", {}, h("p", {}, h("span", { class: "label" }, "Transfer from:")), h("ul", { class: "banks" }, ...items));
}

function sourcesNode(row: QuoteRow): HTMLElement | null {
  if (row.sources.length === 0) return null;
  return h("details", {},
    h("summary", {}, `Sources (${row.sources.length})`),
    h("ul", {}, ...row.sources.map((s) => h("li", {}, link(s.url, s.label)))),
  );
}

function rowNodes(row: QuoteRow): HTMLElement[] {
  const program = h("th", { scope: "row", class: "program" }, link(row.program.path, row.program.name), row.chartPath ? h("span", { class: "chart-link" }, link(row.chartPath, "Chart")) : null);
  const main = h("tr", {}, program, h("td", { class: row.kind === "unknown" ? "price unknown" : "price" }, row.price));
  const detail = h("td", { colspan: "2" },
    row.detail.length > 0 ? h("ul", { class: "detail-lines" }, ...row.detail.map((line) => h("li", {}, line))) : null,
    banksNode(row),
    row.verified ? h("p", { class: "muted" }, row.verified) : null,
    sourcesNode(row),
  );
  return detail.childNodes.length > 0 ? [main, h("tr", { class: "detail" }, detail)] : [main];
}

function groupNode(group: ResultGroup): HTMLElement {
  const body: Child[] = group.none
    ? [h("p", {}, group.none)]
    : [h("div", { class: "panel table-wrap" }, h("table", {},
        h("caption", { class: "visually-hidden" }, `Programs that book ${group.carrier}`),
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Program"), h("th", { scope: "col" }, "Price"))),
        h("tbody", {}, ...group.rows.flatMap(rowNodes)),
      ))];
  const label = group.none ? null : h("p", { class: "chart-label" }, CHART_PRICE_LABEL);
  return h("section", { class: "award-group" }, h("h2", {}, group.carrier), label, ...body);
}

function airportOptions(airports: Map<string, Airport>): HTMLOptionElement[] {
  let regions: Intl.DisplayNames | null = null;
  try {
    regions = new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    regions = null;
  }
  return [...airports.values()].map((a) => h("option", { value: a.iata, label: `${a.name}, ${regions?.of(a.country) ?? a.country}` }));
}

function start(dataset: Dataset, today: string, reach: ReachIndex): void {
  const form = document.querySelector<HTMLFormElement>("[data-award-form]")!;
  const output = document.querySelector<HTMLElement>("[data-award-output]")!;
  const messages = document.querySelector<HTMLElement>("[data-award-messages]")!;
  const announce = document.querySelector<HTMLElement>("[data-award-announce]")!;
  const filter = document.querySelector<HTMLInputElement>("[data-carrier-filter]")!;
  const pickedLine = document.querySelector<HTMLElement>("[data-carrier-picked]")!;
  const items = [...document.querySelectorAll<HTMLLIElement>("[data-carrier-list] li")];
  const boxes = [...form.querySelectorAll<HTMLInputElement>('input[name="carrier"]')];
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;

  document.getElementById("tool-as-of")!.textContent = date(today);
  const airports = airportIndex(dataset);
  document.getElementById("award-airports")!.replaceChildren(...airportOptions(airports));
  const airportSet = new Set(airports.keys());
  const carriers = carrierCodes(dataset, today);
  const nameOf = new Map([...carriers].map(([code, id]) => [code, carrierLabel(dataset, id, today).label]));

  let picked: string[] = [];
  const showPicked = () => {
    pickedLine.textContent = picked.length === 0 ? "No airline picked yet." : `Picked: ${picked.map((code) => nameOf.get(code) ?? code).join(", ")}`;
  };
  const pick = (codes: string[]) => {
    picked = codes.filter((code) => nameOf.has(code));
    for (const box of boxes) box.checked = picked.includes(box.value);
    showPicked();
  };
  for (const box of boxes) {
    box.addEventListener("change", () => {
      picked = box.checked ? [...picked.filter((code) => code !== box.value), box.value] : picked.filter((code) => code !== box.value);
      showPicked();
    });
  }
  filter.addEventListener("input", () => {
    const query = filter.value.trim().toLowerCase();
    for (const item of items) {
      const box = item.querySelector("input");
      item.hidden = query !== "" && !box?.checked && !(item.dataset.carrierSearch ?? "").includes(query);
    }
  });

  function fill(params: Params): void {
    for (const name of ["from", "to", "via", "date"]) input(name).value = params[name] ?? "";
    const cabin = (params.cabin ?? "").trim().toLowerCase();
    input("cabin").value = (CABINS as readonly string[]).includes(cabin) ? cabin : "";
    pick(listParam(params.carrier).map((code) => code.toUpperCase()));
  }

  function render(params: Params, unknown: string[]): void {
    const { form: trip, messages: notes } = resolveAward(params, unknown, airportSet, carriers);
    showMessages(messages, notes);
    if (!trip) {
      announce.textContent = "";
      output.replaceChildren(h("p", { class: "muted" }, notes.length > 0 && AWARD_PARAMS.some((key) => (params[key] ?? "").trim() !== "") ? FIX_INPUTS : PROMPT));
      return;
    }
    try {
      const groups = awardResults(dataset, trip, today, reach);
      output.replaceChildren(...groups.map(groupNode));
      announce.textContent = awardSummary(groups);
    } catch (error) {
      console.error("award tool: rendering these prices failed", error);
      announce.textContent = "Something went wrong showing these prices.";
      output.replaceChildren(h("p", {}, "Something went wrong showing these prices. Try other inputs, or use the chart pages."));
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const params: Params = { from: input("from").value, to: input("to").value, via: input("via").value, cabin: input("cabin").value, carrier: picked.join(","), date: input("date").value };
    history.replaceState(null, "", `${location.pathname}${writeParams(params)}${location.hash}`);
    render(params, []);
  });

  const initial = readParams(location.search, AWARD_PARAMS);
  fill(initial.params);
  render(initial.params, initial.unknown);
}

async function loadJson<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url);
    if (response.ok) return (await response.json()) as T;
    console.error(`award tool: ${url} answered ${response.status}`);
    return null;
  } catch (error) {
    console.error(`award tool: loading ${url} failed`, error);
    return null;
  }
}

function fail(message: string): void {
  const messages = document.querySelector<HTMLElement>("[data-award-messages]");
  if (messages) showMessages(messages, [message]);
  document.querySelector<HTMLElement>("[data-award-output]")?.replaceChildren();
}

const [award, reachData] = await Promise.all([loadJson<AwardData>(AWARD_URL), loadJson<ReachData>(REACH_URL)]);
if (!award || !reachData) {
  fail("The award charts didn't load. Check your connection and reload, or use the chart pages.");
} else {
  try {
    start(fromRaw(award.entities), toolToday(award.today, new Date()), reachData.reach);
  } catch (error) {
    console.error("award tool: starting failed", error);
    fail("Something went wrong setting up this tool. Reload to try again, or use the chart pages.");
  }
}
