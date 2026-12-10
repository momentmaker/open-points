import type { Dataset } from "../../../src/dataset.js";
import { asOf, type Timeline } from "../../../src/replay.js";
import { date, money, points } from "../lib/format.js";
import { channelText, fxText, offerAmount, offerUnit, standingBadge } from "../lib/labels.js";
import { spendText } from "../lib/seo.js";
import { cardView, displayName, type CardView } from "./card.js";
import { NOT_RECORDED, type CompareCard } from "./compare-tool.js";
import { entityOf } from "./entity.js";
import { categoryNames } from "./names.js";
import { entityPath } from "./paths.js";

export type { CompareCard } from "./compare-tool.js";

type State = Record<string, any>;

function feeText(fee: CardView["fee"]): string {
  return fee.firstYearWaived ? `${money(fee.cents)} (waived the first year)` : money(fee.cents);
}

function offerTexts(v: CardView): Pick<CompareCard, "offerText" | "offerKnown" | "offerEnds" | "standingText"> {
  const none = { offerEnds: null, standingText: null };
  if (v.status !== "active") return { offerText: "None", offerKnown: true, ...none };
  if (v.offerEnded) return { offerText: `Ended ${date(v.offerEnded)}`, offerKnown: false, ...none };
  const offer = v.offer;
  if (!offer) return { offerText: "None recorded", offerKnown: false, ...none };

  const tiered = offer.tiers.length > 1;
  const amount = offerAmount({ points: offer.points, upTo: offer.upTo || tiered, extras: offer.extras });
  const head = offer.points === null ? amount : `${amount} ${offerUnit(offer)}`;
  const tierList = offer.tiers.map((tier) => `${tier.points === null ? NOT_RECORDED : points(tier.points)} after ${spendText(tier.spendCents, tier.months) ?? NOT_RECORDED}`);
  const spend = spendText(offer.spendCents, offer.months);
  const detail = tiered ? `: ${tierList.join("; ")}` : spend ? ` after ${spend}` : ", spend not recorded";
  const showsStanding = !offer.upTo && !tiered && offer.points !== null;
  return {
    offerText: `${head}${detail}`,
    offerKnown: offer.points !== null || offer.extras.length > 0,
    offerEnds: offer.ends ? `Ends ${date(offer.ends)}` : null,
    standingText: showsStanding ? (standingBadge(v.standing)?.text ?? null) : null,
  };
}

function earnTexts(v: CardView, categories: Record<string, string>): CompareCard["earn"] {
  return v.earn.map((rate) => ({
    category: rate.category,
    label: categories[rate.category] ?? rate.label,
    text: `${points(rate.points)} ${rate.points === 1 ? "point" : "points"} per $1${rate.channel === "any" ? "" : ` (${channelText(rate.channel)})`}`,
  }));
}

const FREQUENCIES: Record<string, string> = {
  monthly: "a month",
  quarterly: "a quarter",
  semiannual: "every 6 months",
  annual: "a year",
};

function frequencyText(credit: State): string | null {
  if (credit.frequency === "every-n-years") return Number.isInteger(credit.every_years) && credit.every_years >= 2 ? `every ${credit.every_years} years` : null;
  return Object.hasOwn(FREQUENCIES, credit.frequency) ? FREQUENCIES[credit.frequency]! : null;
}

function amountText(amount: State | undefined): string | null {
  if (typeof amount?.amount !== "number" || typeof amount.currency !== "string") return null;
  return amount.currency === "USD" ? money(amount.amount) : `${money(amount.amount).slice(1)} ${amount.currency}`;
}

function creditsOf(dataset: Dataset, id: string, today: string): CompareCard["credits"] {
  const state = asOf(entityOf(dataset, id, id).json as Timeline, today, "new").state as State | null;
  const credits = state?.credits as Record<string, State> | null | undefined;
  if (credits === null || credits === undefined) return null;
  return Object.values(credits)
    .map((credit) => {
      const amount = amountText(credit.amount) ?? "Amount not recorded";
      const frequency = frequencyText(credit);
      const enrollment = credit.enrollment_required === true ? ", enrollment required" : "";
      const label = typeof credit.label === "string" && credit.label.trim() !== "" ? credit.label : "Credit name not recorded";
      return { label, text: `${amount}${frequency ? ` ${frequency}` : ", frequency not recorded"}${enrollment}` };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "en-US"));
}

export function compareCards(dataset: Dataset, today: string, verified: Record<string, string> | null): CompareCard[] {
  const categories = categoryNames(dataset);
  const cards: CompareCard[] = [];
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "card") continue;
    const v = cardView(dataset, entity.id, today, verified);
    if (!v) continue;
    cards.push({
      id: v.id,
      key: `${v.issuer}/${v.slug}`,
      name: displayName(v.issuerName, v.name),
      path: entityPath(v.id),
      issuer: v.issuerName,
      status: v.status,
      feeText: feeText(v.fee),
      feeKnown: v.fee.cents !== null,
      ...offerTexts(v),
      fxText: fxText(v.fxBps),
      fxKnown: v.fxBps !== null,
      earn: earnTexts(v, categories),
      credits: creditsOf(dataset, v.id, today),
      transfers: v.transfers.map((t) => ({ program: t.programId, name: t.programName, path: entityPath(t.programId), ratio: t.ratio })),
      programName: v.programName,
    });
  }
  const order = (a: string, b: string) => a.localeCompare(b, "en-US");
  return cards.sort((a, b) => order(a.issuer, b.issuer) || order(a.name, b.name));
}
