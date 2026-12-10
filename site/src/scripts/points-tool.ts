import { readParams, writeParams } from "../lib/url-state";
import type { PointsIndex } from "../model/points-tool";
import { resolveInputs, resultsView, type Line, type RowView } from "../model/points-view";

const DATA_URL = "/tools/data/points.json";
const KNOWN = ["from", "alliance", "carrier"] as const;

type Child = Node | string | null;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  for (const child of children) if (child !== null) node.append(child);
  return node;
}

function lineNodes(line: Line): Child[] {
  return line.map((part) => (typeof part === "string" ? part : h("a", { href: part.href }, part.text)));
}

function airlinesCell(row: RowView): HTMLElement {
  const box = h("div", { class: "airlines" });
  for (const group of row.airlines) {
    const items = group.items.flatMap((item, i): Child[] => [i > 0 ? ", " : null, item.path === "" ? item.name : h("a", { href: item.path }, item.name), item.until ? ` (until ${item.until})` : null]);
    box.append(h("p", {}, h("span", { class: "group-label" }, `${group.label}: `), ...(group.missing ? [group.missing] : items)));
  }
  return box;
}

function rowNodes(row: RowView): HTMLElement[] {
  const main = h("tr", {},
    h("th", { scope: "row", class: "program" }, h("a", { href: row.program.path }, row.program.name)),
    h("td", { class: "ratio" }, ...row.ratio.map((line, i) => h("span", { class: i === 0 ? "num" : "note" }, ...lineNodes(line)))),
    h("td", { class: "nowrap" }, row.time),
    h("td", { class: "num" }, row.minimum),
    h("td", { class: "fee" }, row.fee),
  );
  if (row.airlines.length === 0) return [main];
  const detail = h("tr", { class: "detail" }, h("td", { colspan: "5" }, airlinesCell(row)));
  return [main, detail];
}

function table(rows: RowView[]): HTMLElement {
  const head = h("tr", {}, ...["Program", "Ratio", "Time", "Minimum", "Fee"].map((name) => h("th", { scope: "col", ...(name === "Ratio" || name === "Minimum" ? { class: "num" } : {}) }, name)));
  return h("div", { class: "panel table-wrap" }, h("table", {},
    h("caption", { class: "visually-hidden" }, "Programs these points can reach"),
    h("thead", {}, head),
    h("tbody", {}, ...rows.flatMap(rowNodes)),
  ));
}

function showMessages(box: HTMLElement, messages: string[]): void {
  box.replaceChildren(...messages.map((message) => h("p", {}, message)));
}

function fillOptions(index: PointsIndex, datalist: HTMLElement): void {
  const names = Object.values(index.carriers).map((c) => c.name).sort((a, b) => a.localeCompare(b, "en-US"));
  datalist.replaceChildren(...names.map((name) => h("option", { value: name })));
}

function start(index: PointsIndex): void {
  const form = document.querySelector<HTMLFormElement>("[data-points-form]")!;
  const output = document.querySelector<HTMLElement>("[data-points-output]")!;
  const messages = document.querySelector<HTMLElement>("[data-points-messages]")!;
  const announce = document.querySelector<HTMLElement>("[data-points-announce]")!;
  const control = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
  fillOptions(index, document.getElementById("points-carriers")!);

  function render(raw: { from?: string; alliance?: string; carrier?: string }, unknown: string[]): void {
    const inputs = resolveInputs(index, raw, unknown);
    for (const name of KNOWN) control(name).value = inputs.url[name] ?? "";
    history.replaceState(null, "", `${location.pathname}${writeParams(inputs.url)}${location.hash}`);
    showMessages(messages, inputs.messages);
    if (!inputs.from) {
      announce.textContent = "";
      output.replaceChildren(h("p", { class: "muted" }, "Choose where your points are now to see where they can go."));
      return;
    }
    const view = resultsView(index, inputs.from, inputs.filter);
    announce.textContent = view.announce;
    output.replaceChildren(
      ...view.intro.map((line) => h("p", {}, ...lineNodes(line))),
      ...(view.empty ? [h("p", {}, view.empty)] : [table(view.rows)]),
      ...(view.undetermined ? [h("p", { class: "muted" }, ...lineNodes(view.undetermined))] : []),
      ...(view.unrecorded ? [h("p", { class: "muted" }, ...lineNodes(view.unrecorded))] : []),
    );
  }

  const fromControls = () => ({ from: control("from").value, alliance: control("alliance").value, carrier: control("carrier").value });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    render(fromControls(), []);
  });
  form.addEventListener("change", () => render(fromControls(), []));
  const initial = readParams(location.search, KNOWN);
  render(initial.params, initial.unknown);
}

async function load(): Promise<PointsIndex | null> {
  try {
    const response = await fetch(DATA_URL);
    return response.ok ? ((await response.json()) as PointsIndex) : null;
  } catch {
    return null;
  }
}

const index = await load();
if (index) start(index);
else {
  const messages = document.querySelector<HTMLElement>("[data-points-messages]");
  if (messages) showMessages(messages, ["The transfer data didn't load. Check your connection and reload, or use the program pages."]);
}
