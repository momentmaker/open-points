import type { TimelineEntry } from "./entity.js";
import type { OfferPoint, SeriesPoint, Standing } from "./standing.js";
export type CardStatus = "active" | "closed-to-new" | "product-change-only" | "discontinued";
export interface CardOffer {
    points: number | null;
    extras: string[];
    spendCents: number | null;
    months: number | null;
    upTo: boolean;
    ends: string | null;
    tiers: {
        points: number | null;
        spendCents: number;
        months: number;
    }[];
}
export interface CardView {
    id: string;
    issuer: string;
    slug: string;
    name: string;
    issuerId: string;
    issuerName: string;
    network: string | null;
    programId: string;
    programName: string;
    status: CardStatus;
    fee: {
        cents: number | null;
        firstYearWaived: boolean;
    };
    fxBps: number | null;
    offer: CardOffer | null;
    offerEnded: string | null;
    standing: Standing;
    offerSeries: OfferPoint[];
    feeSeries: (SeriesPoint & {
        cents: number;
    })[];
    earn: {
        category: string;
        label: string;
        points: number;
        channel: string;
    }[];
    transfers: {
        programId: string;
        programName: string;
        ratio: string | null;
    }[];
    rules: {
        id: string;
        summary: string;
    }[];
    timeline: TimelineEntry[];
    verified: string | null;
    summary: string;
    lastChanged: string;
}
