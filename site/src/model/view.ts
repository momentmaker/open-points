import type { Source } from "../../../src/replay.js";
import type { EventKind } from "./events.js";
import type { SeriesPoint, Standing } from "./standing.js";

export type CardStatus = "active" | "closed-to-new" | "product-change-only" | "discontinued";

export interface CardOffer {
  points: number | null;
  extras: string[];
  spendCents: number | null;
  months: number | null;
  upTo: boolean;
  ends: string | null;
  tiers: { points: number | null; spendCents: number; months: number }[];
}

export interface CardView {
  id: string;
  issuer: string;
  slug: string;
  name: string;
  issuerName: string;
  network: string | null;
  programId: string;
  programName: string;
  status: CardStatus;
  fee: { cents: number | null; firstYearWaived: boolean };
  fxBps: number | null;
  offer: CardOffer | null;
  offerEnded: string | null;
  standing: Standing;
  offerSeries: (SeriesPoint & { points: number })[];
  feeSeries: (SeriesPoint & { cents: number })[];
  earn: { category: string; label: string; points: number; channel: string }[];
  transfers: { programId: string; programName: string; ratio: string | null }[];
  rules: { id: string; summary: string }[];
  timeline: { start: string; end: string; exact: boolean; pending: boolean; audience: string; kind: EventKind; text: string; sources: Source[] }[];
  verified: string | null;
  summary: string;
  lastChanged: string;
}
