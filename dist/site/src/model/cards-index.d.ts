import type { Dataset } from "../../../src/state.js";
import type { Standing } from "./standing.js";
import type { CardStatus } from "./view.js";
export interface CardsIndexRow {
    id: string;
    path: string;
    name: string;
    issuerId: string;
    issuerName: string;
    programId: string;
    network: string | null;
    feeCents: number | null;
    feeFirstYearWaived: boolean;
    offerPoints: number | null;
    upTo: boolean;
    extras: string[];
    offerEnded: string | null;
    standing: Standing;
    status: CardStatus;
}
export declare function cardsIndex(dataset: Dataset, today: string): CardsIndexRow[];
