import type { Timeline } from "../../src/replay.js";

const DAY_MS = 86_400_000;
const WIDE_DAYS = 7;
const GAP_DAYS = 365;

const money = (minor: number): string => `$${(minor / 100).toLocaleString("en-US")}`;

const FIELD_NAMES: Record<string, string> = {
  "/annual_fee": "annual fee",
  "/offers/public": "public welcome offer",
  "/fx_fee_bps": "foreign transaction fee",
};

export function fieldName(path: string): string {
  if (path.startsWith("/earn/")) {
    const key = path.slice("/earn/".length);
    return key.endsWith("-portal") ? `earn rate on ${key.slice(0, -"-portal".length)} booked through the issuer's travel site` : `earn rate on ${key}`;
  }
  return FIELD_NAMES[path] ?? path;
}

type OfferTier = { spend: { amount: number }; months: number; up_to?: boolean; rewards: OfferReward[] };
type OfferReward = { type: string; points?: number; label?: string; amount?: { amount: number } };

function describeReward(reward: OfferReward): string {
  if (reward.type === "points" && reward.points !== undefined) return `${reward.points.toLocaleString("en-US")} points`;
  if (reward.type === "statement-credit" && reward.amount) return `${money(reward.amount.amount)} statement credit`;
  return reward.label ?? reward.type;
}

export function describeValue(path: string, value: unknown): string {
  if (value === undefined || value === null) return "nothing";
  if (path === "/annual_fee") return money((value as { amount: number }).amount);
  if (path === "/offers/public") {
    const tiers = (value as { tiers: OfferTier[] }).tiers;
    return tiers
      .map((tier) => `${tier.up_to ? "up to " : ""}${tier.rewards.map(describeReward).join(" + ")} after ${money(tier.spend.amount)} in ${tier.months} months`)
      .join(", then ");
  }
  if (path === "/fx_fee_bps") return value === 0 ? "no foreign transaction fee" : `${(value as number) / 100}%`;
  return `${(value as { points: number }).points}x`;
}

const start = (e: Timeline["events"][number]["effective"]): string => (typeof e === "string" ? e : e.not_before);
const end = (e: Timeline["events"][number]["effective"]): string => (typeof e === "string" ? e : e.not_after);
const days = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

export function questionsFor(timeline: Timeline, cardName: string, today: string): string[] {
  const questions: string[] = [];
  for (const event of timeline.events.filter((e) => e.audience !== "existing")) {
    const change = event.changes[0];
    const from = "from" in change ? change.from : undefined;
    const to = "to" in change ? change.to : undefined;
    const field = fieldName(change.path);
    if (typeof event.effective !== "string" && days(event.effective.not_before, event.effective.not_after) > WIDE_DAYS) {
      questions.push(
        `The ${cardName}'s ${field} changed from ${describeValue(change.path, from)} to ${describeValue(change.path, to)} between ${event.effective.not_before} and ${event.effective.not_after}. On what date did this take effect for new applicants, and on what date for existing cardholders?`,
      );
    }
    if (change.path === "/annual_fee" && to !== undefined) {
      questions.push(`When did existing cardholders of ${cardName} start paying ${describeValue(change.path, to)}?`);
    }
  }
  const marks = [timeline.initial.effective, ...timeline.events.map((e) => start(e.effective)), today]
    .map((d) => (typeof d === "string" ? d : start(d)))
    .sort();
  const ends = new Map(timeline.events.map((e) => [start(e.effective), end(e.effective)]));
  for (let i = 1; i < marks.length; i += 1) {
    const from = ends.get(marks[i - 1]) ?? marks[i - 1];
    if (days(from, marks[i]) > GAP_DAYS) {
      const span = i === marks.length - 1 ? `since ${from}` : `between ${from} and ${marks[i]}`;
      questions.push(`What changes did the ${cardName}'s annual fee, public welcome offer and earn rates have ${span}? Give each change's effective date and a source.`);
    }
  }
  return questions;
}
