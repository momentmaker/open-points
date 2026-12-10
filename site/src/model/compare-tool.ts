import type { CardStatus } from "./view.js";

export interface CompareCard {
  id: string;
  key: string;
  name: string;
  path: string;
  issuer: string;
  status: CardStatus;
  feeText: string;
  feeKnown: boolean;
  offerText: string | null;
  offerKnown: boolean;
  offerEnds: string | null;
  standingText: string | null;
  fxText: string;
  fxKnown: boolean;
  earn: { category: string; label: string; text: string }[];
  credits: { label: string; text: string }[] | null;
  transfers: { program: string; name: string; path: string; ratio: string | null }[];
  programName: string;
}

export interface CompareRow {
  label: string;
  cells: string[];
  same: boolean;
}

const MIN_CARDS = 2;
const MAX_CARDS = 3;
export const NOT_RECORDED = "Not recorded";
const NO_RATIO = "ratio not recorded";

export function rawKeys(value: string | undefined): string[] {
  return (value ?? "").split(",").map((key) => key.trim()).filter((key) => key !== "");
}

export function parseCards(all: CompareCard[], value: string | undefined): { cards: CompareCard[] } | { error: string } {
  const keys = rawKeys(value);
  if (keys.length === 0) return { error: "Choose two or three cards to compare." };
  const found = keys.map((key) => all.find((card) => card.key === key));
  const unknown = found.filter((card) => card === undefined).length;
  if (unknown === 1) return { error: "One of the cards in this link isn't one of the cards we track." };
  if (unknown > 1) return { error: `${unknown} of the cards in this link aren't among the cards we track.` };
  const cards = found as CompareCard[];
  const repeated = cards.find((card, i) => cards.indexOf(card) !== i);
  if (repeated) return { error: `${repeated.name} is chosen twice. Choose different cards.` };
  if (cards.length < MIN_CARDS) return { error: "Choose at least two cards to compare." };
  if (cards.length > MAX_CARDS) return { error: `Choose at most three cards; this link has ${cards.length}.` };
  return { cards };
}

function row(label: string, cells: string[], known: boolean[] = cells.map(() => true)): CompareRow {
  return { label, cells, same: known.every(Boolean) && cells.every((cell) => cell === cells[0]) };
}

function offerCell(card: CompareCard): string {
  return [card.offerText ?? "None recorded", card.standingText, card.offerEnds].filter((line) => line !== null).join("\n");
}

function creditsCell(card: CompareCard): string {
  if (card.credits === null) return NOT_RECORDED;
  if (card.credits.length === 0) return "None";
  return card.credits.map((credit) => `${credit.label}: ${credit.text}`).join("\n");
}

const OTHER = "other";

function earnCell(card: CompareCard, category: string): { text: string; known: boolean } {
  const own = card.earn.filter((rate) => rate.category === category).map((rate) => rate.text);
  if (own.length > 0) return { text: own.join("; "), known: true };
  if (card.earn.length === 0) return { text: NOT_RECORDED, known: false };
  const fallback = card.earn.filter((rate) => rate.category === OTHER).map((rate) => rate.text);
  if (fallback.length === 0) return { text: "No separate rate recorded", known: false };
  return { text: `No separate rate; everything else earns ${fallback.join("; ")}`, known: true };
}

function earnRows(cards: CompareCard[]): CompareRow[] {
  const labels = new Map<string, string>();
  for (const card of cards) for (const rate of card.earn) if (!labels.has(rate.category)) labels.set(rate.category, rate.label);
  if (labels.size === 0) return [row("Earn", cards.map(() => NOT_RECORDED), cards.map(() => false))];
  const categories = [...labels].sort(([a], [b]) => Number(a === OTHER) - Number(b === OTHER));
  return categories.map(([category, label]) => {
    const cells = cards.map((card) => earnCell(card, category));
    return row(`Earn: ${label}`, cells.map((c) => c.text), cells.map((c) => c.known));
  });
}

function partnerLine(name: string, owners: { card: CompareCard; ratio: string | null }[]): string {
  const ratios = new Set(owners.map((owner) => owner.ratio));
  if (ratios.size === 1) return `${name} (${owners[0]!.ratio ?? NO_RATIO})`;
  return `${name} (${owners.map((owner) => `${owner.card.name} ${owner.ratio ?? NO_RATIO}`).join("; ")})`;
}

function partners(cards: CompareCard[]): { sharedPartners: string[]; onlyIn: Record<string, string[]> } {
  const owners = (program: string) => cards.flatMap((card) => {
    const transfer = card.transfers.find((t) => t.program === program);
    return transfer ? [{ card, ratio: transfer.ratio }] : [];
  });
  const sharedIds = cards[0]!.transfers.map((t) => t.program).filter((program) => owners(program).length === cards.length);
  const sharedPartners = sharedIds.map((program) => partnerLine(cards[0]!.transfers.find((t) => t.program === program)!.name, owners(program)));
  const onlyIn = Object.fromEntries(cards.map((card) => [
    card.key,
    card.transfers.filter((t) => !sharedIds.includes(t.program)).map((t) => partnerLine(t.name, [{ card, ratio: t.ratio }])),
  ]));
  return { sharedPartners, onlyIn };
}

export function compareRows(cards: CompareCard[]): { rows: CompareRow[]; sharedPartners: string[]; onlyIn: Record<string, string[]> } {
  const rows = [
    row("Annual fee", cards.map((card) => card.feeText), cards.map((card) => card.feeKnown)),
    row("Welcome offer", cards.map(offerCell), cards.map((card) => card.offerKnown)),
    row("Foreign transaction fee", cards.map((card) => card.fxText), cards.map((card) => card.fxKnown)),
    ...earnRows(cards),
    row("Credits", cards.map(creditsCell), cards.map((card) => card.credits !== null)),
    row("Currency", cards.map((card) => card.programName)),
  ];
  return { rows, ...partners(cards) };
}
