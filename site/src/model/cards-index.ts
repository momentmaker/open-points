import type { Dataset } from "../../../src/dataset.js";
import { cardView } from "./card.js";
import { displayName } from "./names.js";
import { entityPath } from "./paths.js";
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

const order = (a: string, b: string) => a.localeCompare(b, "en-US");

export function cardsIndex(dataset: Dataset, today: string): CardsIndexRow[] {
  const rows: CardsIndexRow[] = [];
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "card") continue;
    const v = cardView(dataset, entity.id, today, null);
    if (!v) continue;
    rows.push({
      id: v.id,
      path: entityPath(v.id),
      name: displayName(v.issuerName, v.name),
      issuerId: v.issuerId,
      issuerName: v.issuerName,
      programId: v.programId,
      network: v.network,
      feeCents: v.fee.cents,
      feeFirstYearWaived: v.fee.firstYearWaived,
      offerPoints: v.offer?.points ?? null,
      upTo: v.offer !== null && (v.offer.upTo || v.offer.tiers.length > 1),
      extras: v.offer?.extras ?? [],
      offerEnded: v.offerEnded,
      standing: v.standing,
      status: v.status,
    });
  }
  return rows.sort((a, b) => order(a.issuerName, b.issuerName) || order(a.name, b.name));
}
