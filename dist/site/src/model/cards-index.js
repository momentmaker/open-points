import { cardView } from "./card.js";
import { displayName } from "./names.js";
import { entityPath } from "./paths.js";
const order = (a, b) => a.localeCompare(b, "en-US");
export function cardsIndex(dataset, today) {
    const rows = [];
    for (const entity of dataset.entities.values()) {
        if (entity.kind !== "card")
            continue;
        const v = cardView(dataset, entity.id, today, null);
        if (!v)
            continue;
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
