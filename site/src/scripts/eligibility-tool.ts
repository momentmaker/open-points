import type { Dataset } from "../../../src/state.js";
import { date } from "../lib/format";
import { fromRaw, toolToday, type RawEntity } from "../lib/tool-data";
import { readParams } from "../lib/url-state";
import {
  bankWarnings,
  cardVerdicts,
  heldLabels,
  heldSummary,
  joinDate,
  NO_BLOCK,
  readStored,
  resolveFocus,
  RESULT_LABEL,
  resultGroups,
  resultSummary,
  splitDate,
  STORAGE_KEY,
  validateHeld,
  writeStored,
  type CardResult,
  type HeldCard,
  type ToolVerdict,
  type VerdictLine,
} from "../model/eligibility-tool";

const DATA_URL = "/tools/data/rules.json";
const KNOWN = ["card"] as const;
const NOT_KEPT = "This browser isn't keeping your cards, so they'll be gone when you leave the page.";
const KEPT = "Your cards are kept in this browser only and never sent anywhere.";
const STATUS_TEXT: Record<ToolVerdict["status"], string> = { likely: "No block found", blocked: "Blocked", uncertain: "Uncertain" };
const STATUS_TONE: Record<ToolVerdict["status"], string> = { likely: "good", blocked: "signal", uncertain: "neutral" };
type DateField = "opened" | "closed" | "bonus";
const PAINT_DELAY_MS = 20;
const DAY_FIELDS: readonly DateField[] = ["opened", "closed", "bonus"];
const DAY_NAME: Record<DateField, string> = { opened: "The day opened", closed: "The day closed", bonus: "The day you got the bonus" };

interface RulesData {
  dataDate: string;
  entities: RawEntity[];
}

type Child = Node | string | null;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  for (const child of children) if (child !== null) node.append(child);
  return node;
}

const one = <T extends Element>(selector: string): T => document.querySelector<T>(selector)!;

function showMessages(box: HTMLElement, messages: string[]): void {
  box.replaceChildren(...messages.map((message) => h("p", {}, message)));
}

function readSaved(): { cards: HeldCard[]; problem: string | null; kept: boolean } {
  try {
    const { cards, problem } = readStored(localStorage.getItem(STORAGE_KEY));
    if (problem) console.error(`eligibility tool: ${problem}`);
    return { cards, problem, kept: true };
  } catch (error) {
    console.error("eligibility tool: reading saved cards failed", error);
    return { cards: [], problem: null, kept: false };
  }
}

function save(cards: HeldCard[]): boolean {
  try {
    if (cards.length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, writeStored(cards));
    return true;
  } catch (error) {
    console.error("eligibility tool: saving your cards failed", error);
    return false;
  }
}

function lineNode(line: VerdictLine): HTMLElement {
  return h("li", {}, line.text, " ", h("span", { class: "rule-source" }, h("a", { href: line.ruleUrl }, "Rule data"), line.verified ? null : " · secondary sources only"));
}

function verdictNode(name: string, verdict: ToolVerdict): HTMLElement {
  const head = h("p", {}, h("span", { class: "verdict-name" }, name), " ", h("span", { class: `badge badge--${STATUS_TONE[verdict.status]}` }, STATUS_TEXT[verdict.status]));
  const body = verdict.lines.length > 0 ? h("ul", {}, ...verdict.lines.map(lineNode)) : verdict.status === "likely" ? h("p", {}, NO_BLOCK) : null;
  return h("div", { class: "verdict" }, head, body, ...verdict.notes.map((note) => h("p", {}, note)));
}

function resultBody(result: CardResult): HTMLElement {
  return h("div", { class: "verdicts" }, verdictNode("Approval", result.approval), verdictNode("Welcome bonus", result.bonus));
}

function resultNode(result: CardResult): HTMLElement {
  return h("li", { class: "panel result" }, h("h3", {}, h("a", { href: result.path }, result.name)), resultBody(result));
}

function resultNodes(results: CardResult[], focus: string | null): HTMLElement[] {
  const nodes: HTMLElement[] = [
    h("p", { class: "result-summary" }, resultSummary(results)),
    h("p", { class: "result-label" }, RESULT_LABEL),
  ];
  const focused = results.find((result) => result.card === focus);
  if (focused) nodes.push(h("section", { class: "focus panel result" }, h("h2", {}, h("a", { href: focused.path }, focused.name)), resultBody(focused)));
  for (const group of resultGroups(results)) {
    nodes.push(h("section", { class: "issuer-group" }, h("h2", {}, group.issuerName), h("ul", { class: "results-list" }, ...group.cards.map(resultNode))));
  }
  return nodes;
}

function start(dataset: Dataset, today: string): void {
  const form = one<HTMLFormElement>("[data-elig-form]");
  const formTitle = one<HTMLElement>("[data-elig-form-title]");
  const cardSelect = one<HTMLSelectElement>("[data-elig-card]");
  const other = one<HTMLFieldSetElement>("[data-elig-other]");
  const bank = one<HTMLSelectElement>("[data-elig-bank]");
  const bankNameField = one<HTMLElement>("[data-elig-bank-name-field]");
  const bankName = one<HTMLInputElement>("[data-elig-bank-name]");
  const segment = one<HTMLSelectElement>("[data-elig-segment]");
  const closedCheck = one<HTMLInputElement>("[data-elig-closed-check]");
  const closedGroup = one<HTMLFieldSetElement>("[data-elig-closed]");
  const authorized = one<HTMLInputElement>("[data-elig-au]");
  const bonus = one<HTMLSelectElement>("[data-elig-bonus]");
  const bonusGroup = one<HTMLFieldSetElement>("[data-elig-bonus-date]");
  const submit = one<HTMLButtonElement>("[data-elig-submit]");
  const cancel = one<HTMLButtonElement>("[data-elig-cancel]");
  const messages = one<HTMLElement>("[data-elig-messages]");
  const heldTitle = one<HTMLElement>("[data-elig-held-title]");
  const storageNote = one<HTMLElement>("[data-elig-storage]");
  const heldList = one<HTMLUListElement>("[data-elig-held]");
  const clearArea = one<HTMLElement>("[data-elig-clear-area]");
  const output = one<HTMLElement>("[data-elig-output]");
  const announce = one<HTMLElement>("[data-elig-announce]");
  const month = (field: DateField) => one<HTMLInputElement>(`[data-elig-month="${field}"]`);
  const day = (field: DateField) => one<HTMLInputElement>(`[data-elig-day="${field}"]`);

  document.getElementById("tool-as-of")!.textContent = date(today);
  for (const field of ["opened", "closed", "bonus"] as const) month(field).max = today.slice(0, 7);

  const saved = readSaved();
  let cards = saved.cards;
  let kept = saved.kept;
  let editing: number | null = null;
  let editorMessages: string[] = [];
  let checkEmpty = false;
  let confirmingClear = false;
  let pending = 0;

  const { params, unknown } = readParams(location.search, KNOWN);
  const notes: string[] = [];
  let savedProblem = saved.problem;
  if (unknown.length > 0) notes.push(`Ignoring unknown parameters: ${unknown.join(", ")}.`);
  const focusResult = resolveFocus(dataset, params.card, today);
  const focused = focusResult && "card" in focusResult ? focusResult : null;
  const focus = focused?.card ?? null;
  if (focusResult && "message" in focusResult) notes.push(focusResult.message);

  function syncEditor(): void {
    other.hidden = cardSelect.value !== "other";
    bankNameField.hidden = bank.value !== "another";
    closedGroup.hidden = !closedCheck.checked;
    bonusGroup.hidden = bonus.value !== "yes";
  }

  function setDate(field: DateField, value: string | null): void {
    const parts = splitDate(value ?? "");
    month(field).value = parts.month;
    day(field).value = parts.day;
  }

  function resetEditor(): void {
    form.reset();
    editing = null;
    formTitle.textContent = "Add a card you have or had";
    submit.textContent = "Add card";
    cancel.hidden = true;
    syncEditor();
  }

  function fillEditor(held: HeldCard): void {
    form.reset();
    editorMessages = [];
    if (typeof held.card === "string") {
      cardSelect.value = held.card;
      if (cardSelect.value !== held.card) {
        cardSelect.value = "";
        editorMessages = ["This card isn't one of the cards we track. Choose it again, or choose A card from another bank."];
      }
    } else {
      cardSelect.value = "other";
      bank.value = held.card.issuer;
      if (bank.value !== held.card.issuer) {
        bank.value = "another";
        bankName.value = held.card.issuer;
      }
      segment.value = held.card.segment;
    }
    setDate("opened", held.opened);
    closedCheck.checked = held.closed !== null;
    setDate("closed", held.closed);
    bonus.value = held.bonus;
    setDate("bonus", held.bonusDate);
    authorized.checked = held.authorizedUser;
    syncEditor();
  }

  function readEditor(): HeldCard | string {
    const choice = cardSelect.value;
    if (choice === "") return "Choose a card, or choose A card from another bank.";
    const shown = (field: DateField) => field === "opened" || (field === "closed" ? closedCheck.checked : bonus.value === "yes");
    const unreadDay = DAY_FIELDS.filter(shown).find((field) => day(field).validity.badInput);
    if (unreadDay) return `${DAY_NAME[unreadDay]} isn't a number. Enter the day as a number, or leave it empty.`;
    const card: HeldCard["card"] = choice === "other"
      ? { issuer: bank.value === "another" ? bankName.value : bank.value, segment: segment.value === "business" ? "business" : "personal" }
      : choice;
    const dateOf = (field: DateField) => joinDate(month(field).value, day(field).value);
    const bonusAnswer = bonus.value === "yes" || bonus.value === "no" ? bonus.value : "unknown";
    const bonusDate = bonusAnswer === "yes" && dateOf("bonus") !== "" ? dateOf("bonus") : null;
    return { card, opened: dateOf("opened"), closed: closedCheck.checked ? dateOf("closed") : null, bonus: bonusAnswer, bonusDate, authorizedUser: authorized.checked };
  }

  function store(next: HeldCard[]): void {
    cards = next;
    kept = save(cards) && kept;
    if (kept) savedProblem = null;
  }

  function heldNodes(): HTMLElement[] {
    const labels = heldLabels(dataset, cards, today);
    return cards.map((held, i) => {
      const edit = h("button", { type: "button", class: "quiet", "aria-label": `Edit ${labels[i]}` }, "Edit");
      const remove = h("button", { type: "button", class: "quiet", "aria-label": `Remove ${labels[i]}` }, "Remove");
      edit.addEventListener("click", () => {
        fillEditor(held);
        editing = i;
        formTitle.textContent = "Edit this card";
        submit.textContent = "Save changes";
        cancel.hidden = false;
        renderMessages();
        form.scrollIntoView({ block: "start" });
        cardSelect.focus();
      });
      remove.addEventListener("click", () => {
        store(cards.filter((_, j) => j !== i));
        if (editing !== null) resetEditor();
        render();
        heldTitle.focus();
      });
      const name = labels[i]!.charAt(0).toUpperCase() + labels[i]!.slice(1);
      return h("li", {}, h("span", { class: "held-text" }, h("span", { class: "held-name" }, name), h("span", { class: "held-when" }, heldSummary(held))), h("span", { class: "held-actions" }, edit, remove));
    });
  }

  function clearNodes(): HTMLElement[] {
    if (cards.length === 0) return [];
    if (!confirmingClear) {
      const clear = h("button", { type: "button", class: "quiet" }, "Clear my cards");
      clear.addEventListener("click", () => {
        confirmingClear = true;
        renderHeld();
        clearArea.querySelector<HTMLButtonElement>("[data-keep]")?.focus();
      });
      return [clear];
    }
    const yes = h("button", { type: "button" }, "Clear");
    const keep = h("button", { type: "button", class: "quiet", "data-keep": "" }, "Keep");
    yes.addEventListener("click", () => {
      confirmingClear = false;
      checkEmpty = false;
      store([]);
      resetEditor();
      render();
      heldTitle.focus();
    });
    keep.addEventListener("click", () => {
      confirmingClear = false;
      renderHeld();
      clearArea.querySelector("button")?.focus();
    });
    return [h("p", {}, cards.length === 1 ? "Remove your card from this browser?" : `Remove all ${cards.length} cards from this browser?`), yes, keep];
  }

  function renderHeld(): void {
    storageNote.textContent = kept ? KEPT : NOT_KEPT;
    heldList.replaceChildren(...heldNodes());
    clearArea.replaceChildren(...clearNodes());
  }

  function listProblems(): string[] {
    return validateHeld(dataset, cards, today);
  }

  function renderMessages(): void {
    showMessages(messages, [...editorMessages, ...listProblems(), ...bankWarnings(dataset, cards, today), ...(savedProblem ? [savedProblem] : []), ...notes]);
  }

  function renderResults(): void {
    const ticket = ++pending;
    if (listProblems().length > 0) {
      announce.textContent = "Fix your cards above to see results.";
      output.replaceChildren(h("p", { class: "muted" }, announce.textContent));
      return;
    }
    if (cards.length === 0 && !checkEmpty) {
      announce.textContent = "";
      const none = h("button", { type: "button", class: "quiet" }, "I haven't opened any cards");
      none.addEventListener("click", () => {
        checkEmpty = true;
        renderResults();
      });
      output.replaceChildren(
        h("p", {}, `Add every card you've opened in the past few years, including closed and business cards, to see ${focused ? `whether you can get ${focused.name}` : "which cards you can get"}. Issuers' rules count cards from other banks too.`),
        none,
      );
      return;
    }
    output.replaceChildren(h("p", { class: "muted" }, "Checking your cards against the rules…"));
    setTimeout(() => {
      if (ticket !== pending) return;
      try {
        const results = cardVerdicts(dataset, cards, today);
        output.replaceChildren(...resultNodes(results, focus));
        announce.textContent = resultSummary(results);
      } catch (error) {
        console.error("eligibility tool: checking these cards failed", error);
        announce.textContent = "Something went wrong checking these cards.";
        output.replaceChildren(h("p", {}, "Something went wrong checking these cards. Try editing them, or use the card pages."));
      }
    }, PAINT_DELAY_MS);
  }

  function render(): void {
    renderHeld();
    renderMessages();
    renderResults();
  }

  form.addEventListener("change", syncEditor);
  cancel.addEventListener("click", () => {
    editorMessages = [];
    resetEditor();
    renderMessages();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const held = readEditor();
    editorMessages = typeof held === "string" ? [held] : validateHeld(dataset, [held], today);
    if (typeof held === "string" || editorMessages.length > 0) {
      renderMessages();
      return;
    }
    store(editing === null ? [...cards, held] : cards.map((c, i) => (i === editing ? held : c)));
    resetEditor();
    render();
  });

  resetEditor();
  render();
}

async function load(): Promise<RulesData | null> {
  try {
    const response = await fetch(DATA_URL);
    if (response.ok) return (await response.json()) as RulesData;
    console.error(`eligibility tool: ${DATA_URL} answered ${response.status}`);
    return null;
  } catch (error) {
    console.error(`eligibility tool: loading ${DATA_URL} failed`, error);
    return null;
  }
}

function fail(message: string): void {
  const box = document.querySelector<HTMLElement>("[data-elig-messages]");
  if (box) showMessages(box, [message]);
  document.querySelector<HTMLElement>("[data-elig-output]")?.replaceChildren();
}

const data = await load();
if (!data) {
  fail("The issuer rules didn't load. Check your connection and reload, or use the card pages.");
} else {
  try {
    start(fromRaw(data.entities), toolToday(data.dataDate, new Date()));
  } catch (error) {
    console.error("eligibility tool: starting failed", error);
    fail("Something went wrong setting up this tool. Reload to try again, or use the card pages.");
  }
}
