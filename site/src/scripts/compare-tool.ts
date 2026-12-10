import { readParams, writeParams } from "../lib/url-state";
import { statusText } from "../lib/labels";
import { compareRows, compareSummary, parseCards, rawKeys, type CompareCard, type CompareRow } from "../model/compare-tool";

const DATA_URL = "/tools/data/cards.json";
const KNOWN = ["cards"] as const;
const PROMPT = "Choose two or three cards to compare them.";
const FIX_INPUTS = "Fix the cards above to see the comparison.";

type Child = Node | string | null;

interface CardsData {
  today: string;
  cards: CompareCard[];
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  for (const child of children) if (child !== null) node.append(child);
  return node;
}

function headerCell(card: CompareCard): HTMLElement {
  const status = statusText(card.status);
  return h("th", { scope: "col" }, h("a", { href: card.path }, card.name), status ? h("span", { class: "sub" }, status) : null);
}

function rowNode(row: CompareRow): HTMLElement {
  return h("tr", {},
    h("th", { scope: "row" }, row.label, row.same ? h("span", { class: "note" }, "Same on all") : null),
    ...row.cells.map((cell) => h("td", { class: "cell" }, cell)),
  );
}

function table(cards: CompareCard[], rows: CompareRow[]): HTMLElement {
  return h("div", { class: "panel table-wrap" }, h("table", {},
    h("caption", { class: "visually-hidden" }, "The chosen cards side by side"),
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, h("span", { class: "visually-hidden" }, "Term")), ...cards.map(headerCell))),
    h("tbody", {}, ...rows.map(rowNode)),
  ));
}

function list(items: string[]): HTMLElement {
  return h("ul", {}, ...items.map((item) => h("li", {}, item)));
}

function partnerSections(cards: CompareCard[], shared: string[], onlyIn: Record<string, string[]>): HTMLElement[] {
  const sections: HTMLElement[] = [h("h2", {}, "Where the points can go")];
  if (shared.length > 0) sections.push(h("h3", {}, "Shared by all"), list(shared));
  for (const card of cards) {
    const own = onlyIn[card.key] ?? [];
    sections.push(h("h3", {}, shared.length > 0 ? `Only ${card.name}` : card.name));
    if (own.length > 0) sections.push(list(own));
    else if (card.transfers.length === 0) sections.push(h("p", {}, "No transfer partners recorded for this card."));
    else sections.push(h("p", {}, "No partners beyond the shared ones."));
  }
  return sections;
}

function showMessages(box: HTMLElement, messages: string[]): void {
  box.replaceChildren(...messages.map((message) => h("p", {}, message)));
}

function start(data: CardsData): void {
  const form = document.querySelector<HTMLFormElement>("[data-compare-form]")!;
  const output = document.querySelector<HTMLElement>("[data-compare-output]")!;
  const messages = document.querySelector<HTMLElement>("[data-compare-messages]")!;
  const announce = document.querySelector<HTMLElement>("[data-compare-announce]")!;
  const pickers = [...form.querySelectorAll<HTMLSelectElement>("[data-compare-picker]")];
  const known = new Set(data.cards.map((card) => card.key));

  function render(raw: string | undefined, unknown: string[]): void {
    const keys = rawKeys(raw);
    pickers.forEach((picker, i) => { picker.value = known.has(keys[i] ?? "") ? keys[i]! : ""; });
    const notes = unknown.length > 0 ? [`Ignoring unknown parameters: ${unknown.join(", ")}.`] : [];
    announce.textContent = "";
    if (raw === undefined) {
      showMessages(messages, notes);
      output.replaceChildren(h("p", { class: "muted" }, PROMPT));
      return;
    }
    const parsed = parseCards(data.cards, raw);
    if ("error" in parsed) {
      showMessages(messages, [parsed.error, ...notes]);
      output.replaceChildren(h("p", { class: "muted" }, FIX_INPUTS));
      return;
    }
    showMessages(messages, notes);
    try {
      const { rows, sharedPartners, onlyIn } = compareRows(parsed.cards);
      output.replaceChildren(table(parsed.cards, rows), ...partnerSections(parsed.cards, sharedPartners, onlyIn));
      announce.textContent = compareSummary(parsed.cards);
    } catch (error) {
      console.error("compare tool: rendering the comparison failed", error);
      announce.textContent = "Something went wrong showing this comparison.";
      output.replaceChildren(h("p", {}, "Something went wrong showing this comparison. Try other cards, or use the card pages."));
    }
  }

  function choose(): void {
    const cards = pickers.map((picker) => picker.value).filter((key) => key !== "").join(",");
    history.replaceState(null, "", `${location.pathname}${writeParams({ cards })}${location.hash}`);
    render(cards === "" ? undefined : cards, []);
  }

  form.addEventListener("change", choose);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    choose();
  });
  form.querySelector("[data-compare-swap]")!.addEventListener("click", () => {
    const [first, second] = pickers as [HTMLSelectElement, HTMLSelectElement];
    [first.value, second.value] = [second.value, first.value];
    choose();
  });

  const initial = readParams(location.search, KNOWN);
  render(initial.params.cards, initial.unknown);
}

async function load(): Promise<CardsData | null> {
  try {
    const response = await fetch(DATA_URL);
    if (response.ok) return (await response.json()) as CardsData;
    console.error(`compare tool: ${DATA_URL} answered ${response.status}`);
    return null;
  } catch (error) {
    console.error(`compare tool: loading ${DATA_URL} failed`, error);
    return null;
  }
}

const data = await load();
if (!data) {
  const messages = document.querySelector<HTMLElement>("[data-compare-messages]");
  if (messages) showMessages(messages, ["The card data didn't load. Check your connection and reload, or use the card pages."]);
} else {
  try {
    start(data);
  } catch (error) {
    console.error("compare tool: starting failed", error);
    const messages = document.querySelector<HTMLElement>("[data-compare-messages]");
    if (messages) showMessages(messages, ["Something went wrong starting this tool. Reload, or use the card pages."]);
  }
}
