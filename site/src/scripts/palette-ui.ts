import { countResults, countText, groupResults, itemText, metaKind, parseQuery, type AliasIndex, type Group, type Hit } from "../lib/palette";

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

function excerptNode(html: string, id: string): HTMLElement {
  const template = document.createElement("template");
  template.innerHTML = html;
  const out = document.createElement("span");
  out.className = "option-excerpt";
  out.id = id;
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

export interface SearchOptions {
  preload: boolean;
  maxHits: number;
  moreLink?: boolean;
  onQuery?: (text: string) => void;
}

export function start(box: HTMLElement, { preload, maxHits, moreLink = true, onQuery }: SearchOptions): void {
  const prefix = box.dataset.searchId ?? "search";
  const input = box.querySelector<HTMLInputElement>("[data-search-input]")!;
  const list = box.querySelector<HTMLElement>("[data-search-results]")!;
  const status = box.querySelector<HTMLElement>("[data-search-status]")!;

  let pagefind: Promise<Pagefind> | null = null;
  const loadedPagefind = () => {
    pagefind ??= loadPagefind();
    pagefind.catch(() => {
      status.textContent = FAILED;
    });
    return pagefind;
  };
  let aliases: AliasIndex | null = null;
  let options: HTMLAnchorElement[] = [];
  let active = -1;
  let latest = 0;

  const setActive = (index: number, scroll = true) => {
    options[active]?.setAttribute("aria-selected", "false");
    active = index;
    const option = options[active];
    if (option) {
      option.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", option.id);
      if (scroll) option.scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  };

  const option = (href: string, title: string, kind: string | null, excerpt: string | null, showKind: boolean) => {
    const index = options.length;
    const id = `${prefix}-option-${index}`;
    const el = document.createElement("a");
    el.href = href;
    el.id = id;
    el.className = "option";
    el.tabIndex = -1;
    el.setAttribute("role", "option");
    el.setAttribute("aria-selected", "false");
    const titleEl = span("option-title", title);
    titleEl.id = `${id}-title`;
    el.append(titleEl);
    const labelledBy = [titleEl.id];
    if (kind) {
      const kindEl = span(showKind ? "option-kind label" : "visually-hidden", kind);
      kindEl.id = `${id}-kind`;
      el.append(kindEl);
      labelledBy.push(kindEl.id);
    }
    el.setAttribute("aria-labelledby", labelledBy.join(" "));
    if (excerpt) {
      el.append(excerptNode(excerpt, `${id}-excerpt`));
      el.setAttribute("aria-describedby", `${id}-excerpt`);
    }
    el.addEventListener("pointermove", () => {
      if (active !== index) setActive(index, false);
    });
    options.push(el);
    return el;
  };

  const render = (groups: Group[], more: string | null) => {
    options = [];
    active = -1;
    const boxes = groups.map((group, g) => {
      const section = document.createElement("div");
      const heading = span("group label", group.label);
      heading.id = `${prefix}-group-${g}`;
      heading.setAttribute("role", "presentation");
      section.setAttribute("role", "group");
      section.setAttribute("aria-labelledby", heading.id);
      const jumps = g === 0 && group.label === "Go to";
      section.append(heading, ...group.items.map((item) => {
        const { title, kind, excerpt } = itemText(item);
        return option(item.path, title, kind, excerpt, jumps);
      }));
      return section;
    });
    if (more) {
      const section = document.createElement("div");
      section.setAttribute("role", "group");
      section.setAttribute("aria-label", "More");
      section.append(option(`/search/?q=${encodeURIComponent(more)}`, `See every result for “${more}”`, null, null, false));
      boxes.push(section);
    }
    list.replaceChildren(...boxes);
    input.setAttribute("aria-expanded", String(options.length > 0));
    setActive(options.length > 0 ? 0 : -1, false);
  };

  const run = async () => {
    const query = ++latest;
    const { text, jumps } = parseQuery(input.value, aliases);
    onQuery?.(text);
    if (!text) {
      render([], null);
      status.textContent = "";
      return;
    }
    render(groupResults(jumps, []), null);
    let hits: Hit[];
    let total: number;
    try {
      const search = await (await loadedPagefind()).debouncedSearch(text, {}, DEBOUNCE_MS);
      if (!search || query !== latest) return;
      const data = await Promise.all(search.results.slice(0, maxHits).map((result) => result.data()));
      if (query !== latest) return;
      hits = data.map((d) => ({ path: d.url, title: d.meta.title ?? d.url, kind: metaKind(d.meta.kind), excerpt: d.excerpt }));
      total = search.results.length;
    } catch {
      if (query === latest) status.textContent = FAILED;
      return;
    }
    const { shown, total: all } = countResults(jumps, hits, total);
    render(groupResults(jumps, hits), moreLink && total > maxHits ? text : null);
    status.textContent = countText(shown, text, all);
  };

  input.addEventListener("focus", () => void loadedPagefind(), { once: true });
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

  if (preload) void loadedPagefind();
  // Without the alias index, exact names don't jump, but search still works.
  loadAliases()
    .then((index) => {
      aliases = index;
    })
    .catch(() => {})
    .finally(() => {
      if (input.value.trim()) run();
    });
}
