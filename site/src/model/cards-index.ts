import type { Dataset } from "../../../src/dataset.js";
import { cardView } from "./card.js";
import { displayName } from "./names.js";
import type { Standing } from "./standing.js";
import type { CardStatus } from "./view.js";

export interface CardsIndexRow {
  id: string;
  path: string;
  name: string;
  issuerName: string;
  network: string | null;
  feeCents: number | null;
  offerPoints: number | null;
  standing: Standing;
  status: CardStatus;
}

const order = (a: string, b: string) => a.localeCompare(b, "en-US");

export function cardsIndex(dataset: Dataset, today: string): CardsIndexRow[] {
  const rows: CardsIndexRow[] = [];
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "card") continue;
    const v = cardView(dataset, entity.id, today, null);
    rows.push({
      id: v.id,
      path: `/cards/${v.issuer}/${v.slug}/`,
      name: displayName(v.issuerName, v.name),
      issuerName: v.issuerName,
      network: v.network,
      feeCents: v.fee.cents,
      offerPoints: v.offer?.points ?? null,
      standing: v.standing,
      status: v.status,
    });
  }
  return rows.sort((a, b) => order(a.issuerName, b.issuerName) || order(a.name, b.name));
}
