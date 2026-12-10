import { countText, groupResults, metaKind, parseQuery, type AliasIndex, type Group, type Hit } from "../lib/palette";

interface PagefindData {
  url: string;
  excerpt: string;
  meta: Record<string, string | undefined>;
}

interface Pagefind {
  init(): Promise<void>;
  debouncedSearch(term: string, options?: object, debounceMs?: number): Promise<{ results: { data(): Promise<PagefindData> }[] } | null>;
}

const PAGEFIND_URL = "/pagefind/pagefind.js";
const ALIASES_URL = "/search/aliases.json";
const MAX_HITS = 20;
const DEBOUNCE_MS = 120;
const FAILED = "Search didn't load. Check your connection, or use the search page.";

async function loadPagefind(): Promise<Pagefind> {
  const pagefind = (await import(/* @vite-ignore */ PAGEFIND_URL)) as Pagefind;
  await pagefind.init();
  return pagefind;
}

async function loadAliases(): Promise<AliasIndex | null> {
  const response = await fetch(ALIASES_URL);
  return response.ok ? ((await response.json()) as AliasIndex) : null;
}

function excerptNode(html: string): HTMLElement {
  const template = document.createElement("template");
  template.innerHTML = html;
  const out = document.createElement("span");
  out.className = "option-excerpt";
  for (const node of template.content.childNodes) {
    if (node.nodeName === "MARK") {
      const mark = document.createElement("mark");
      mark.textContent = node.textContent;
      out.append(mark);
    } else {
      out.append(node.textContent ?? "");
    }
  }
  return out;
}

function span(className: string, text: string): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = className;
  el.textContent = text;
  return el;
}

export function start(dialog: HTMLDialogElement): void {
  const input = dialog.querySelector<HTMLInputElement>("[data-palette-input]")!;
  const list = dialog.querySelector<HTMLElement>("[data-palette-results]")!;
  const status = dialog.querySelector<HTMLElement>("[data-palette-status]")!;

  const pagefind = loadPagefind();
  let aliases: AliasIndex | null = null;
  let options: HTMLAnchorElement[] = [];
  let active = -1;
  let latest = 0;

  const setActive = (index: number) => {
    options[active]?.setAttribute("aria-selected", "false");
    active = index;
    const option = options[active];
    if (option) {
      option.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  };

  const option = (href: string, parts: Node[]) => {
    const el = document.createElement("a");
    const index = options.length;
    el.href = href;
    el.id = `palette-option-${index}`;
    el.className = "option";
    el.tabIndex = -1;
    el.setAttribute("role", "option");
    el.setAttribute("aria-selected", "false");
    el.append(...parts);
    el.addEventListener("pointermove", () => {
      if (active !== index) setActive(index);
    });
    options.push(el);
    return el;
  };

  const itemParts = (item: Group["items"][number]): Node[] =>
    "title" in item
      ? [span("option-title", item.title), ...(item.excerpt ? [excerptNode(item.excerpt)] : [])]
      : [span("option-title", item.name), span("option-kind label", item.kind)];

  const render = (groups: Group[], more: string | null) => {
    options = [];
    active = -1;
    const boxes = groups.map((group, g) => {
      const box = document.createElement("div");
      const heading = span("group label", group.label);
      heading.id = `palette-group-${g}`;
      heading.setAttribute("role", "presentation");
      box.setAttribute("role", "group");
      box.setAttribute("aria-labelledby", heading.id);
      box.append(heading, ...group.items.map((item) => option(item.path, itemParts(item))));
      return box;
    });
    if (more) {
      const box = document.createElement("div");
      box.setAttribute("role", "group");
      box.setAttribute("aria-label", "More");
      box.append(option(`/search/?q=${encodeURIComponent(more)}`, [span("option-title", `See every result for “${more}”`)]));
      boxes.push(box);
    }
    list.replaceChildren(...boxes);
    input.setAttribute("aria-expanded", String(options.length > 0));
    setActive(options.length > 0 ? 0 : -1);
  };

  const run = async () => {
    const query = ++latest;
    const { text, jumps } = parseQuery(input.value, aliases);
    if (!text) {
      render([], null);
      status.textContent = "";
      return;
    }
    render(groupResults(jumps, []), null);
    let hits: Hit[];
    let total: number;
    try {
      const search = await (await pagefind).debouncedSearch(text, {}, DEBOUNCE_MS);
      if (!search || query !== latest) return;
      const data = await Promise.all(search.results.slice(0, MAX_HITS).map((result) => result.data()));
      if (query !== latest) return;
      hits = data.map((d) => ({ path: d.url, title: d.meta.title ?? d.url, kind: metaKind(d.meta.kind), excerpt: d.excerpt }));
      total = search.results.length;
    } catch {
      if (query === latest) status.textContent = FAILED;
      return;
    }
    const groups = groupResults(jumps, hits);
    render(groups, total > MAX_HITS ? text : null);
    status.textContent = countText(groups.reduce((n, g) => n + g.items.length, 0), text);
  };

  input.addEventListener("input", run);
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (options.length === 0) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((active + step + options.length) % options.length);
    } else if (event.key === "Enter" && !event.isComposing && options[active]) {
      event.preventDefault();
      const href = options[active]!.href;
      if (event.metaKey || event.ctrlKey) open(href, "_blank", "noopener");
      else location.assign(href);
    }
  });

  // Without the alias index, exact names don't jump, but search still works.
  loadAliases()
    .then((index) => {
      aliases = index;
    })
    .catch(() => {})
    .finally(() => {
      if (input.value.trim()) run();
    });
  pagefind.catch(() => {
    status.textContent = FAILED;
  });
}
