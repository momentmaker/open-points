import { date, listText, money, points } from "../lib/format.js";
import { channelText, offerReading, onlyCardsLead, seriesPoints, seriesWhen, statusText, VARIES } from "../lib/labels.js";
import type { ProgramView } from "./program.js";
import { inEffectBy } from "./standing.js";
import { sharedGate, type TransferLine } from "./transfers.js";
import type { CardView } from "./view.js";

export interface Faq {
  id: string;
  question: string;
  answer: string;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export function gateLead(): string {
  return `${onlyCardsLead()}these can transfer: `;
}

const isHistorical = (v: CardView) => v.offer === null || (v.offer.points === null && v.offer.extras.length === 0);

const knownOffers = (v: CardView) => v.offerSeries.filter((o) => !o.unknown);

export function offerHistoryLead(v: CardView): string {
  const series = knownOffers(v);
  const [first] = series;
  if (!first) return "We haven't recorded a public welcome offer for this card.";
  const historical = isHistorical(v);
  if (series.length === 1) {
    const amount = `${seriesPoints(first)}${first.upTo ? ` ${VARIES}` : ""}`;
    if (!historical) return `We've recorded one public welcome offer: ${amount}, ${lowerFirst(seriesWhen(first, true).text)}.`;
    return `We recorded one public welcome offer for this card: ${amount}, ${lowerFirst(seriesWhen(first, false).text)}. It isn't current.`;
  }
  if (historical) return `We recorded ${series.length} public welcome offers for this card, the first ${lowerFirst(seriesWhen(first, false).text)}. None of them is current.`;
  return `We've recorded ${series.length} public welcome offers since ${date(inEffectBy(first))}; the last is today's.`;
}

function currentOfferAnswer(v: CardView): string {
  const { offer } = v;
  if (statusText(v.status)) return "The card isn't open to new applicants, so it has no current welcome offer.";
  if (v.offerEnded) return `Its last recorded welcome offer ended ${date(v.offerEnded)}, and we haven't rechecked since.`;
  if (!offer) return "We haven't recorded a public welcome offer for this card.";
  const { value, sub } = offerReading(v);
  if (offer.points === null) return value === "Not recorded" ? "We haven't recorded the terms of its welcome offer." : `The current welcome offer is ${value}.`;
  return `The current welcome offer is ${lowerFirst(value)} ${sub}.`;
}

function offerAmount(p: { points: number | null; upTo: boolean; extras: string[] }): string {
  return `${seriesPoints(p)}${p.upTo ? ` ${VARIES}` : ""}`;
}

type SeriesStamp = Parameters<typeof seriesWhen>[0];

const backAt = (amount: string, last: SeriesStamp, first: SeriesStamp) =>
  `It's back at ${amount}, ${lowerFirst(seriesWhen(last, true).text)}, the same as it was ${lowerFirst(seriesWhen(first, false).text)}.`;

function changedFrom(firstAmount: string, first: SeriesStamp, lastAmount: string, last: SeriesStamp, historical: boolean): string {
  const was = `It was ${firstAmount}, ${lowerFirst(seriesWhen(first, false).text)}`;
  const now = historical
    ? `the last one we recorded was ${lastAmount}, ${lowerFirst(seriesWhen(last, false).text)}. None of them is current.`
    : `it's ${lastAmount} now, ${lowerFirst(seriesWhen(last, true).text)}.`;
  return `${was}; ${now}`;
}

function offerChangeAnswer(v: CardView): string | null {
  const series = knownOffers(v);
  const [first] = series;
  const last = series.at(-1);
  if (series.length < 2 || !first || !last) return null;
  const historical = isHistorical(v);
  const sentence = !historical && offerAmount(first) === offerAmount(last)
    ? backAt(offerAmount(last), last, first)
    : changedFrom(offerAmount(first), first, offerAmount(last), last, historical);
  const between = inBetween(series);
  return between === null ? sentence : `${sentence} ${between}`;
}

function inBetween(series: CardView["offerSeries"]): string | null {
  const [first] = series;
  const last = series.at(-1);
  if (!first || !last || series.some((o) => o.upTo || o.points === null || o.extras.length > 0)) return null;
  const amounts = series.map((o) => o.points as number);
  const interior = amounts.slice(1, -1);
  if (interior.length === 0) return null;
  const [low, high] = [Math.min(...interior), Math.max(...interior)];
  const [ends1, ends2] = [amounts[0], amounts[amounts.length - 1]];
  if (low >= Math.min(ends1, ends2) && high <= Math.max(ends1, ends2)) return null;
  return low === high ? `Between them, it was ${points(low)} points.` : `In between, offers ranged from ${points(low)} to ${points(high)} points.`;
}

function feeChangeAnswer(v: CardView): string | null {
  const [first] = v.feeSeries;
  const last = v.feeSeries.at(-1);
  if (v.feeSeries.length < 2 || !first || !last) return null;
  if (first.cents === last.cents) return backAt(money(last.cents), last, first);
  return changedFrom(money(first.cents), first, money(last.cents), last, false);
}

export function feeHistoryLead(v: CardView): string | null {
  const [first] = v.feeSeries;
  if (v.feeSeries.length < 2 || !first) return null;
  return `We've recorded ${v.feeSeries.length} annual fees for new applicants since ${date(inEffectBy(first))}.`;
}

function earnAnswer(v: CardView, categories: Record<string, string>): string | null {
  const perCategory = new Map<string, number>();
  for (const rate of v.earn) perCategory.set(rate.category, (perCategory.get(rate.category) ?? 0) + 1);
  const named = v.earn.filter((r) => perCategory.get(r.category) === 1);
  if (named.length === 0) return null;
  const groups = new Map<number, CardView["earn"]>();
  for (const rate of named) groups.set(rate.points, [...(groups.get(rate.points) ?? []), rate]);
  const parts = [...groups].map(([rate, rates], i) => {
    const channelShown = rates.some((r) => r.channel !== "any");
    const names = rates.map((r) => {
      const name = categories[r.category] ?? r.label;
      const quoted = name.includes(",") ? `\u201c${name}\u201d` : name;
      return channelShown ? `${quoted} (${lowerFirst(channelText(r.channel))})` : quoted;
    });
    const unit = i === 0 ? ` ${rate === 1 ? "point" : "points"} per $1` : "";
    return `${points(rate)}${unit} on ${listText(names)}`;
  });
  if (named.length < v.earn.length) parts.push("and other rates in the table below");
  return `It earns ${parts.join("; ")}.`;
}

export interface CardTransferParts {
  before: string;
  programName: string;
  after: string;
}

export function cardTransferParts(v: CardView): CardTransferParts {
  const after = v.transfers.length === 0
    ? ". We haven't recorded any transfer partners for this card."
    : `, which transfer to ${listText(v.transfers.map((t) => t.programName))} from this card.`;
  return { before: "Its points are ", programName: v.programName, after };
}

export function cardFaq(v: CardView, categories: Record<string, string> = {}): Faq[] {
  const change = offerChangeAnswer(v);
  const fee = feeChangeAnswer(v);
  const earn = earnAnswer(v, categories);
  const parts = cardTransferParts(v);
  const faqs: (Faq | null)[] = [
    { id: "offer", question: "What's the welcome offer?", answer: currentOfferAnswer(v) },
    change === null ? null : { id: "offer-history", question: "How has the welcome offer changed?", answer: change },
    fee === null ? null : { id: "fee-history", question: "How has the annual fee changed?", answer: fee },
    earn === null ? null : { id: "earn", question: "What does it earn?", answer: earn },
    { id: "transfers", question: "Where can the points go?", answer: `${parts.before}${parts.programName}${parts.after}` },
  ];
  return faqs.filter((faq): faq is Faq => faq !== null);
}

const gated = (lines: TransferLine[]) => lines.some((l) => l.requiresAnyCard !== null || !l.cardRuleRecorded);

function earnedAnswer(v: ProgramView): string {
  const open = v.earnedBy.map((c) => c.name);
  const closed = v.earnedByClosed.map((c) => c.name);
  if (open.length + closed.length === 0) return `No card we track earns ${v.name}.`;
  const verb = (names: string[]) => (names.length === 1 ? "earns" : "earn");
  if (open.length === 0) return `Of the cards we track, ${listText(closed)} ${verb(closed)} ${v.name}, and ${closed.length === 1 ? "it is" : "they are"} closed to new applicants.`;
  const head = `Of the cards we track, ${listText(open)} ${verb(open)} ${v.name}`;
  return closed.length === 0 ? `${head}.` : `${head}. Closed to new applicants: ${listText(closed)}.`;
}

function inAnswer(v: ProgramView): string {
  if (v.transfersIn.length === 0) return `We haven't recorded any program that transfers to ${v.name}.`;
  const one = v.transfersIn.length === 1;
  const names = listText(v.transfersIn.map((l) => l.from.name));
  const gate = v.transfersIn.some((l) => l.requiresAnyCard !== null) ? (one ? "; only from certain cards (of the cards we track)" : "; some only from certain cards (of the cards we track)") : "";
  const unrecorded = v.transfersIn.some((l) => !l.cardRuleRecorded) ? (one ? "; which cards can transfer isn't recorded" : "; for some, which cards can transfer isn't recorded") : "";
  return `${names} ${one ? "transfers" : "transfer"} to ${v.name}${gate}${unrecorded}. The ratio is points sent to points received.`;
}

export const outGate = (v: ProgramView) => (v.type === "bank" ? sharedGate(v.transfersOut) : null);

export function outLead(v: ProgramView): string {
  if (v.transfersOut.length === 0) return `We haven't recorded any transfer partners for ${v.name}.`;
  const ratio = `${v.name} transfers to ${listText(v.transfersOut.map((l) => l.to.name))}. The ratio is points sent to points received.`;
  if (outGate(v) || !gated(v.transfersOut)) return ratio;
  return `${ratio} The table shows which cards can use each transfer, where recorded.`;
}

function outAnswer(v: ProgramView): string {
  const gate = outGate(v);
  const lead = outLead(v);
  return gate ? `${lead} ${gateLead()}${listText(gate.map((card) => card.name))}.` : lead;
}

export function chartQuestion(v: ProgramView): string {
  return v.type === "hotel" ? `Does ${v.name} have a hotel chart?` : `Does ${v.name} have an award chart?`;
}

function chartAnswer(v: ProgramView): string | null {
  const kind = v.type === "hotel" ? "a hotel chart" : "an award chart";
  if (v.chart === null) return `We haven't recorded ${kind} for ${v.name}.`;
  if (v.chart.pricing === "dynamic") return `No. ${v.name} prices awards dynamically, with no published chart.`;
  if (v.chart.pricing === "unknown") return `We haven't recorded how ${v.name} prices awards.`;
  if (v.chart.pricing !== "chart") return null;
  const dynamic = v.chart.dynamicCarriers;
  const except = dynamic.length > 0 ? `, except on ${listText(dynamic.map((c) => c.name))}, which ${dynamic.length === 1 ? "is" : "are"} priced dynamically` : "";
  return `Yes. ${v.name} prices awards by a published chart${except}.`;
}

export function programFaq(v: ProgramView): Faq[] {
  const earning = v.earnedBy.length + v.earnedByClosed.length;
  const faqs: Faq[] = [];
  if (v.type === "bank" || earning > 0) faqs.push({ id: "earned", question: `Which cards earn ${v.name}?`, answer: earnedAnswer(v) });
  if (v.type !== "bank") faqs.push({ id: "in", question: `Where do ${v.name} points come from?`, answer: inAnswer(v) });
  if (v.type === "bank" || v.transfersOut.length > 0) faqs.push({ id: "out", question: `Where can ${v.name} points go?`, answer: outAnswer(v) });
  const chart = v.type === "airline" || v.type === "hotel" ? chartAnswer(v) : null;
  if (chart !== null) faqs.push({ id: "chart", question: chartQuestion(v), answer: chart });
  return faqs;
}

export function faqJsonLd(faqs: Pick<Faq, "question" | "answer">[]): object | null {
  if (faqs.length === 0) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({ "@type": "Question", name: faq.question, acceptedAnswer: { "@type": "Answer", text: faq.answer } })),
  };
}
