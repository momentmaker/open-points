import { date, listText, plural, points } from "../lib/format.js";
import { channelText, onlyCardsLead, seriesPoints, seriesWhen, VARIES } from "../lib/labels.js";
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

function offerAnswer(v: CardView): string {
  const [first] = v.offerSeries;
  if (!first) return "We haven't recorded a public welcome offer for this card.";
  const historical = v.offer === null || v.offer.points === null;
  if (v.offerSeries.length === 1) {
    const amount = `${seriesPoints(first)}${first.upTo ? ` ${VARIES}` : ""}`;
    if (!historical) return `We've recorded one public welcome offer: ${amount}, ${lowerFirst(seriesWhen(first, true).text)}.`;
    return `We recorded one public welcome offer for this card: ${amount}, ${lowerFirst(seriesWhen(first, false).text)}. It isn't current.`;
  }
  if (historical) return `We recorded ${v.offerSeries.length} public welcome offers for this card, the first ${lowerFirst(seriesWhen(first, false).text)}. None of them is current.`;
  return `We've recorded ${v.offerSeries.length} public welcome offers since ${date(inEffectBy(first))}; the last is today's.`;
}

function feeAnswer(v: CardView): string | null {
  const [first] = v.feeSeries;
  if (v.feeSeries.length < 2 || !first) return null;
  return `We've recorded ${v.feeSeries.length} annual fees for new applicants since ${date(inEffectBy(first))}.`;
}

function earnAnswer(v: CardView, categories: Record<string, string>): string | null {
  if (v.earn.length === 0) return null;
  const groups = new Map<number, CardView["earn"]>();
  for (const rate of v.earn) groups.set(rate.points, [...(groups.get(rate.points) ?? []), rate]);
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
  return `It earns ${parts.join("; ")}.`;
}

function cardTransfersAnswer(v: CardView): string {
  if (v.transfers.length === 0) return `Its points are ${v.programName}. We haven't recorded any transfer partners for this card.`;
  return `Its points are ${v.programName}, which transfer to ${plural(v.transfers.length, "program")} from this card.`;
}

export function cardFaq(v: CardView, categories: Record<string, string> = {}): Faq[] {
  const fee = feeAnswer(v);
  const earn = earnAnswer(v, categories);
  const faqs: (Faq | null)[] = [
    { id: "offer-history", question: "How has the welcome offer changed?", answer: offerAnswer(v) },
    fee === null ? null : { id: "fee-history", question: "How has the annual fee changed?", answer: fee },
    earn === null ? null : { id: "earn", question: "What does it earn?", answer: earn },
    { id: "transfers", question: "Where can the points go?", answer: cardTransfersAnswer(v) },
  ];
  return faqs.filter((faq): faq is Faq => faq !== null);
}

const gated = (lines: TransferLine[]) => lines.some((l) => l.requiresAnyCard !== null || !l.cardRuleRecorded);

function earnedAnswer(v: ProgramView): string {
  const total = v.earnedBy.length + v.earnedByClosed.length;
  if (total === 0) return `No card we track earns ${v.name}.`;
  const closed = v.earnedByClosed.length;
  const closedPart = closed === 0 ? "" : `; ${closed} ${closed === 1 ? "is" : "are"} closed to new applicants`;
  return `Of the cards we track, ${total} earn${total === 1 ? "s" : ""} ${v.name}${closedPart}.`;
}

function inAnswer(v: ProgramView): string {
  if (v.transfersIn.length === 0) return `We haven't recorded any program that transfers to ${v.name}.`;
  return `${plural(v.transfersIn.length, "program")} ${v.transfersIn.length === 1 ? "transfers" : "transfer"} to ${v.name}. The ratio is points sent to points received.`;
}

export const outGate = (v: ProgramView) => (v.type === "bank" ? sharedGate(v.transfersOut) : null);

export function outLead(v: ProgramView): string {
  if (v.transfersOut.length === 0) return `We haven't recorded any transfer partners for ${v.name}.`;
  const ratio = `${v.name} transfers to ${plural(v.transfersOut.length, "program")}. The ratio is points sent to points received.`;
  if (outGate(v) || !gated(v.transfersOut)) return ratio;
  return `${ratio} The table shows which cards can use each transfer, where recorded.`;
}

function outAnswer(v: ProgramView): string {
  const gate = outGate(v);
  const lead = outLead(v);
  return gate ? `${lead} ${gateLead()}${gate.map((card) => card.name).join(", ")}.` : lead;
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
